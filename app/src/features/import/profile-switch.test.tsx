/**
 * FRESH-SCREENS b, review: the Import sheet stays open when another collection opens, since a
 * restore runs in it. Only a running job and a restore's result may stay on show: a step read
 * decks, note types and a mapping from the closed collection, and a finished import's log names
 * its notes. Sent on, those ids would put the notes into the wrong profile, or into Default.
 */
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives/Toast";
import { renderThemed } from "../../design/testing";
import { commands, type CsvMetadata, type Deck } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { applyProfileSwitch, createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import { BackupsPanel } from "../profiles/BackupsPanel";
import type { FileBridge, TransferApi } from "./api";
import { ImportFlow } from "./ImportSheet";

const TAGS = "Tags for all notes";
const files: FileBridge = {
  pickImport: () => Promise.resolve(null),
  pickSave: () => Promise.resolve(null),
  reveal: () => Promise.resolve(),
};

const switchProfile = () => {
  act(() => {
    applyProfileSwitch(createQueryClient());
  });
};

/** Something the test lets finish when it wants. */
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    open: () =>
      act(async () => {
        open();
        await opened;
      }),
    opened,
  };
}

/** A backend whose open collection is `at.now`: its one deck is `at.now`, as the metadata says. */
async function twoCollections() {
  const at = { now: 11 };
  const [decks, meta] = await Promise.all([
    commands.decksGetAll(),
    commands.importCsvMetadata("/x/words.csv", null, null, null),
  ]);
  const deck = decks.status === "ok" ? decks.data.find((d) => "normal" in d.kind) : undefined;
  if (!deck || meta.status !== "ok") throw new Error("mock");
  const here = (): Deck => ({ ...deck, id: at.now, name: `Deck ${String(at.now)}` });
  const importCsv = vi.fn(commands.importCsv);
  const importCsvMetadata = vi.fn(() =>
    Promise.resolve({ status: "ok" as const, data: { ...meta.data, deckId: at.now } }),
  );
  const api: TransferApi = {
    ...commands,
    importCsv,
    importCsvMetadata,
    decksGetAll: () => Promise.resolve({ status: "ok", data: [here()] }),
  };
  const sent = (): CsvMetadata[] => importCsv.mock.calls.map(([, metadata]) => metadata);
  return { at, api, importCsv, importCsvMetadata, sent };
}

/** The step's Import button, once what it needs has loaded (the loaded step brings its own). */
const importButton = () =>
  waitFor(() => {
    const button = screen.getByRole("button", { name: "Import" });
    expect(button).toBeEnabled();
    return button;
  });

beforeEach(() => {
  mockWindows("main");
  installMockIpc("?dataset=typical");
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

describe("the Import sheet when another collection opens", { timeout: 20_000 }, () => {
  it("a CSV step waiting for Import is read again: the new collection's deck is sent", async () => {
    const c = await twoCollections();
    renderThemed(<ImportFlow initialPath="/x/words.csv" api={c.api} files={files} />);
    await userEvent.type(await screen.findByRole("textbox", { name: TAGS }), "old ");
    expect(await screen.findByText("Deck 11")).toBeInTheDocument();
    c.at.now = 22;
    switchProfile();
    expect(screen.queryByText("Deck 11")).toBeNull();
    expect(await screen.findByText("Deck 22")).toBeInTheDocument();
    // The file is still the user's; what was chosen for the closed collection is not.
    expect(screen.getByText("words.csv")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: TAGS })).toHaveValue("");
    await userEvent.click(await importButton());
    await screen.findByText("Import complete");
    expect(c.sent()).toEqual([expect.objectContaining({ deckId: 22, globalTags: [] })]);
  });

  it("a restore from Backups under a waiting CSV step reads it again too", async () => {
    const c = await twoCollections();
    const backups = [{ path: "/b/1.colpkg", created: 1_790_000_000, sizeBytes: 10 }];
    renderThemed(
      <IpcQueryProvider client={createQueryClient()}>
        <ImportFlow initialPath="/x/words.csv" api={c.api} files={files} />
        <BackupsPanel
          api={{
            ...commands,
            exportListBackups: () => Promise.resolve({ status: "ok", data: backups }),
            // Tells the windows, as the shell does.
            importColpkg: (...args) => {
              c.at.now = 22;
              return commands.importColpkg(...args);
            },
          }}
          reveal={() => Promise.resolve()}
        />
        <ToastViewport label="Notifications" closeLabel="Close" />
      </IpcQueryProvider>,
    );
    expect(await screen.findByText("Deck 11")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: /^Restore/ }));
    const alert = await screen.findByRole("alertdialog");
    const confirm = within(alert).getAllByRole("button").at(-1);
    if (!confirm) throw new Error("no confirm button");
    await userEvent.click(confirm);
    expect(await screen.findByText("Deck 22", undefined, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.click(await importButton());
    await screen.findByText("Import complete");
    expect(c.sent().map((m) => m.deckId)).toEqual([22]);
  });

  it("a running import goes on and shows its result, without Browse on the closed notes", async () => {
    const c = await twoCollections();
    const done = gate();
    c.importCsv.mockImplementation(async (...args) => {
      await done.opened;
      return commands.importCsv(...args);
    });
    renderThemed(
      <ImportFlow initialPath="/x/words.csv" api={c.api} files={files} onBrowse={vi.fn()} />,
    );
    await userEvent.click(await importButton());
    await waitFor(() => {
      expect(c.importCsv).toHaveBeenCalledTimes(1);
    });
    const bar = screen.getByRole("progressbar");
    switchProfile();
    expect(screen.getByRole("progressbar")).toBe(bar);
    await done.open();
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Browse Imported" })).toBeNull();
  });

  it("an import pressed but not sent yet is never sent to the new collection", async () => {
    const c = await twoCollections();
    const id = gate();
    const api: TransferApi = {
      ...c.api,
      jobsNewId: async () => {
        await id.opened;
        return commands.jobsNewId();
      },
    };
    renderThemed(<ImportFlow initialPath="/x/words.csv" api={api} files={files} />);
    await userEvent.click(await importButton());
    switchProfile();
    await id.open();
    expect(await screen.findByText("Nothing was imported.", { exact: false })).toBeInTheDocument();
    expect(c.importCsv).not.toHaveBeenCalled();
  });

  it("a restore's result stays, also when the restore is announced again", async () => {
    const importColpkg: TransferApi["importColpkg"] = (...args) => {
      // Core tells every window before it answers.
      applyProfileSwitch(createQueryClient());
      return commands.importColpkg(...args);
    };
    renderThemed(
      <ImportFlow initialPath="/x/all.colpkg" api={{ ...commands, importColpkg }} files={files} />,
    );
    await screen.findByText("Replace your whole collection?");
    await userEvent.click(screen.getByRole("button", { name: "Replace Collection" }));
    expect(await screen.findByText("Collection replaced")).toBeInTheDocument();
    switchProfile();
    expect(screen.getByText("Collection replaced")).toBeInTheDocument();
  });

  it("a finished import's log goes, and the sheet can take a file again", async () => {
    const onTaken = vi.fn();
    const pick = { ...files, pickImport: () => Promise.resolve("/x/Spanish.apkg") };
    renderThemed(<ImportFlow files={pick} onBrowse={vi.fn()} onTaken={onTaken} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose File…" }));
    await userEvent.click(await importButton());
    expect(await screen.findByRole("button", { name: "Browse Imported" })).toBeInTheDocument();
    expect(onTaken).toHaveBeenLastCalledWith(true);
    switchProfile();
    expect(screen.queryByText("Import complete")).toBeNull();
    expect(screen.getByRole("button", { name: "Choose File…" })).toBeInTheDocument();
    expect(onTaken).toHaveBeenLastCalledWith(false);
  });
});
