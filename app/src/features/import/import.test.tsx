import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderThemed } from "../../design/testing";
import { APP_NAME } from "../../config/brand";
import { type AppError, commands, type ExportScope, type OpenFailure } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { FileBridge, TransferApi } from "./api";
import { ExportFlow, ExportSheet } from "./ExportSheet";
import { IMPORT_SECTIONS } from "./gallery";
import { ImportFlow, ImportSheet } from "./ImportSheet";
import { STRINGS } from "./strings";

function fakeFiles(pick: string | null = "/in/Spanish.apkg", save: string | null = "/out/x.apkg") {
  return {
    pickImport: vi.fn(() => Promise.resolve(pick)),
    pickSave: vi.fn(() => Promise.resolve(save)),
    reveal: vi.fn(() => Promise.resolve()),
  } satisfies FileBridge;
}

const withApi = (over: Partial<TransferApi>): TransferApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("Import", () => {
  it("starts empty and detects the picked file's type", async () => {
    const files = fakeFiles();
    renderThemed(<ImportFlow files={files} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose File…" }));
    expect(await screen.findByText("Deck package")).toBeInTheDocument();
    expect(screen.getByText("Spanish.apkg")).toBeInTheDocument();
    expect(
      screen.getByText(/backed up automatically before importing.*Switch Profile… › Backups/),
    ).toBeInTheDocument();
  });

  it("rejects unsupported files with a clear message", () => {
    renderThemed(<ImportFlow initialPath="/x/photo.png" files={fakeFiles()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("“photo.png” isn’t a file type");
  });

  it("flags legacy packages", async () => {
    renderThemed(<ImportFlow initialPath="/x/legacy.apkg" files={fakeFiles()} />);
    expect(await screen.findByText(/older app version/)).toBeInTheDocument();
  });

  it("imports an .apkg with the chosen options and shows grouped results, backup and Browse", async () => {
    const importApkg = vi.fn(commands.importApkg);
    const onBrowse = vi.fn();
    const files = fakeFiles();
    renderThemed(
      <ImportFlow
        initialPath="/x/Spanish.apkg"
        api={withApi({ importApkg })}
        files={files}
        onBrowse={onBrowse}
      />,
    );
    await userEvent.click(screen.getByRole("switch", { name: "Include learning progress" }));
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    expect(importApkg).toHaveBeenCalledWith(
      "/x/Spanish.apkg",
      expect.objectContaining({ withScheduling: false, updateNotes: "ifNewer" }),
      expect.any(Number),
    );
    for (const g of ["Added", "Updated", "Duplicates", "Skipped"]) {
      expect(screen.getAllByText(g).length).toBeGreaterThan(0);
    }
    expect(await screen.findByText(/Backup made/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show in Folder" }));
    expect(files.reveal).toHaveBeenCalledWith("/backups/backup-2026-11-18.colpkg");
    await userEvent.click(screen.getByRole("button", { name: "Browse Imported" }));
    // Exactly the notes the log lists as added or updated, as a search Browse can run.
    const first = importApkg.mock.results[0];
    const log = first?.type === "return" ? await first.value : undefined;
    if (log?.status !== "ok") throw new Error("mock");
    const { new: added, updated } = log.data.output;
    expect(added.length + updated.length).toBeGreaterThan(0);
    expect(onBrowse).toHaveBeenCalledExactlyOnceWith(
      `nid:${[...added, ...updated].map((n) => n.id).join(",")}`,
    );
  });

  it("shows live progress and cancels through jobsCancel", async () => {
    let finish: () => void = () => undefined;
    const jobsCancel = vi.fn(() => {
      finish();
      return Promise.resolve({ status: "ok" as const, data: null });
    });
    const importApkg: TransferApi["importApkg"] = () =>
      new Promise((resolve) => {
        finish = () => {
          resolve({ status: "error", error: { kind: "Interrupted", message: "x" } });
        };
      });
    renderThemed(
      <ImportFlow
        initialPath="/x/a.apkg"
        api={withApi({ importApkg, jobsCancel })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("progressbar", { name: "Importing…" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(jobsCancel).toHaveBeenCalledWith(expect.any(Number));
    expect(await screen.findByText("Nothing was imported.")).toBeInTheDocument();
  });

  it("imports under the id the core issued; a failed id request is an error, never id 0", async () => {
    const importApkg = vi.fn(commands.importApkg);
    const jobsNewId = vi
      .fn<TransferApi["jobsNewId"]>()
      .mockResolvedValueOnce({ status: "ok", data: 1_048_700 })
      .mockResolvedValueOnce({ status: "error", error: { kind: "Internal", message: "x" } });
    const { unmount } = renderThemed(
      <ImportFlow
        initialPath="/x/a.apkg"
        api={withApi({ importApkg, jobsNewId })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    expect(importApkg).toHaveBeenCalledWith("/x/a.apkg", expect.anything(), 1_048_700);
    unmount();

    renderThemed(
      <ImportFlow
        initialPath="/x/a.apkg"
        api={withApi({ importApkg, jobsNewId })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-error-kind", "Internal");
    expect(importApkg).toHaveBeenCalledTimes(1);
  });

  it("resolves core progress keys to sentences", async () => {
    renderThemed(<ImportFlow initialPath="/x/a.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Import complete");
    expect(document.body.textContent).not.toContain("progress.");
  });

  it("shows an error state for a damaged file and lets the user go back", async () => {
    renderThemed(<ImportFlow initialPath="/x/broken.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-error-kind", "ImportFailed");
    expect(alert).not.toHaveTextContent("not a zip");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Import" })).toBeInTheDocument();
  });

  it("reports fixed values and dropped add-on data (A-P08.02, A-P08.04)", async () => {
    renderThemed(<ImportFlow initialPath="/x/a.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText(/3 invalid values were corrected/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("larger than 64 KB");
  });

  it("names the backup made for this import, never another one (IMPORT-SAFETY)", async () => {
    // Core's list, with a backup newer than this import's.
    const mine = { path: "/backups/mine.colpkg", created: 1_700_000_000, sizeBytes: 1 };
    const newer = { path: "/backups/newer.colpkg", created: 1_700_009_999, sizeBytes: 1 };
    const show = (backupPath: string | null) => {
      const files = fakeFiles();
      const importApkg: TransferApi["importApkg"] = async (...args) => {
        const r = await commands.importApkg(...args);
        if (r.status === "error") return r;
        return { ...r, data: { ...r.data, output: { ...r.data.output, backupPath } } };
      };
      const exportListBackups = vi.fn<TransferApi["exportListBackups"]>(() =>
        Promise.resolve({ status: "ok", data: [newer, mine] }),
      );
      const api = withApi({ importApkg, exportListBackups });
      const view = renderThemed(<ImportFlow initialPath="/x/a.apkg" api={api} files={files} />);
      return { files, exportListBackups, unmount: view.unmount };
    };
    const first = show(mine.path);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await userEvent.click(await screen.findByRole("button", { name: "Show in Folder" }));
    expect(first.files.reveal).toHaveBeenCalledWith(mine.path);
    first.unmount();

    const second = show(null);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Import complete");
    await waitFor(() => {
      expect(second.exportListBackups).toHaveBeenCalled();
    });
    await act(() => Promise.resolve());
    expect(screen.queryByText(/Backup made/)).not.toBeInTheDocument();
  });

  it.each([
    ["update", "Updated", "Existing notes changed to match the file."],
    ["duplicate", "Added", "New notes in your collection."],
    ["preserve", "Duplicates", "Skipped because they already exist; left as they were."],
  ] as const)("a text row matched by its first field, %s: %s (G25)", async (how, group, hint) => {
    const importCsvMetadata: TransferApi["importCsvMetadata"] = async (...args) => {
      const r = await commands.importCsvMetadata(...args);
      return r.status === "ok" ? { ...r, data: { ...r.data, dupeResolution: how } } : r;
    };
    const importCsv: TransferApi["importCsv"] = async (...args) => {
      const r = await commands.importCsv(...args);
      if (r.status === "error") return r;
      const output = {
        ...r.data.output,
        new: [],
        updated: [],
        duplicate: [],
        conflicting: [],
        firstFieldMatch: [{ id: 42, preview: "el gato" }],
      };
      return { ...r, data: { ...r.data, output } };
    };
    const onBrowse = vi.fn();
    renderThemed(
      <ImportFlow
        initialPath="/x/words.csv"
        api={withApi({ importCsv, importCsvMetadata })}
        files={fakeFiles()}
        onBrowse={onBrowse}
      />,
    );
    await screen.findByRole("table", { name: "Preview" });
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await userEvent.click(await screen.findByRole("button", { name: new RegExp(group) }));
    expect(await screen.findByText(hint)).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: group })).toHaveTextContent("el gato");
    if (how === "preserve") {
      expect(screen.queryByRole("button", { name: "Browse Imported" })).not.toBeInTheDocument();
      return;
    }
    await userEvent.click(screen.getByRole("button", { name: "Browse Imported" }));
    expect(onBrowse).toHaveBeenCalledExactlyOnceWith("nid:42");
  });

  it("lists rows skipped for a missing deck under Skipped (IMPORT-MISSING-DECK-LABEL)", async () => {
    // The mock's result, with a log of only missing-deck rows.
    const importApkg: TransferApi["importApkg"] = async (...args) => {
      const r = await commands.importApkg(...args);
      if (r.status === "error") return r;
      const output = {
        new: [],
        updated: [],
        duplicate: [],
        conflicting: [],
        firstFieldMatch: [],
        missingNotetype: [],
        missingDeck: [
          { id: 1, preview: "row in deck 12345" },
          { id: 2, preview: "row in deck 67890" },
        ],
        emptyFirstField: [],
        foundNotes: 2,
        fixedValues: 0,
        droppedOther: 0,
        backupPath: null,
      };
      return { ...r, data: { ...r.data, output } };
    };
    renderThemed(
      <ImportFlow initialPath="/x/a.apkg" api={withApi({ importApkg })} files={fakeFiles()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await userEvent.click(await screen.findByRole("button", { name: /Skipped/ }));
    const list = await screen.findByRole("list", { name: "Skipped" });
    expect(within(list).getByText("row in deck 12345")).toBeInTheDocument();
    expect(within(list).getByText("row in deck 67890")).toBeInTheDocument();
    expect(screen.getByText(/note type or deck is missing/)).toBeInTheDocument();
  });

  it("names the object when an id is out of range (A-Q6)", async () => {
    renderThemed(<ImportFlow initialPath="/x/bigid.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "contains a note with an id too large",
    );
  });

  it("explains a cloze/normal note type merge conflict (MERGE-NOTETYPES)", async () => {
    const importApkg: TransferApi["importApkg"] = () =>
      Promise.resolve({
        status: "error",
        error: {
          kind: "ImportFailed",
          message: "x",
          details: { reason: "notetypeKindMergeConflict" },
        },
      });
    renderThemed(
      <ImportFlow initialPath="/x/a.apkg" api={withApi({ importApkg })} files={fakeFiles()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-error-kind", "ImportFailed");
    expect(alert).toHaveTextContent("can’t be merged");
    expect(alert).toHaveTextContent("Turn off “Merge note types”");
  });

  it("blames the backup, not the file, when the backup failed (IMPORT-SAFETY)", async () => {
    const error = { kind: "Io" as const, message: "x", details: { reason: "backupFailed" } };
    const importApkg: TransferApi["importApkg"] = () => Promise.resolve({ status: "error", error });
    const api = withApi({ importApkg });
    renderThemed(<ImportFlow initialPath="/x/a.apkg" api={api} files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      `${APP_NAME} couldn’t back up your collection, so nothing was imported. Run Check Database, or check that the disk isn’t full.`,
    );
    expect(alert).not.toHaveTextContent("damaged");
  });

  /** Once the sheet knows which profile it asks about. */
  const replaceButton = async () => {
    await screen.findByText("Replace your whole collection?");
    return screen.getByRole("button", { name: "Replace Collection" });
  };

  it("warns before replacing a profile's collection with a .colpkg, and names the profile", async () => {
    const importColpkg = vi.fn(commands.importColpkg);
    renderThemed(
      <ImportFlow
        initialPath="/x/all.colpkg"
        api={withApi({ importColpkg })}
        files={fakeFiles()}
      />,
    );
    const button = await replaceButton();
    expect(screen.getByRole("alert")).toHaveTextContent("in the profile “User 1”");
    expect(screen.getByRole("alert")).toHaveTextContent("A backup of your current collection is");
    expect(screen.getByText(/backed up automatically/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Pictures and sounds with the same names are replaced too, and the backup doesn’t include them.",
    );
    await userEvent.click(button);
    expect(await screen.findByText("Collection replaced")).toBeInTheDocument();
    expect(screen.getByText(/in “User 1” now come from this file/)).toBeInTheDocument();
    expect(importColpkg).toHaveBeenCalledWith("/x/all.colpkg", "User 1", expect.any(Number));
  });

  // The core puts the media in place before the collection, so those may be new already.
  const STOPPED =
    "Your decks, notes and reviews are unchanged. Some pictures and sounds may already have been replaced.";

  it("doesn't call the media unchanged after a .colpkg import that stopped", async () => {
    const error: AppError = { kind: "ImportFailed", message: "x" };
    const importColpkg = vi.fn<TransferApi["importColpkg"]>(() =>
      Promise.resolve({ status: "error", error }),
    );
    renderThemed(
      <ImportFlow
        initialPath="/x/all.colpkg"
        api={withApi({ importColpkg })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(await replaceButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(`unsupported version. ${STOPPED}`);
    // Cancelled: the same, without blaming the file.
    importColpkg.mockResolvedValue({
      status: "error",
      error: { kind: "Interrupted", message: "x" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(await replaceButton());
    expect(await screen.findByText(STOPPED)).toBeInTheDocument();
    expect(screen.queryByText("Nothing was imported.")).toBeNull();
  });

  it("says that nothing was imported when a .colpkg was cancelled before it was sent", async () => {
    const importColpkg = vi.fn(commands.importColpkg);
    const jobsNewId = () =>
      Promise.resolve({
        status: "error" as const,
        error: { kind: "Interrupted" as const, message: "x" },
      });
    renderThemed(
      <ImportFlow
        initialPath="/x/all.colpkg"
        api={withApi({ importColpkg, jobsNewId })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(await replaceButton());
    expect(await screen.findByText("Nothing was imported.")).toBeInTheDocument();
    expect(importColpkg).not.toHaveBeenCalled();
  });

  const none = () => Promise.resolve({ status: "ok" as const, data: null });
  const failedToOpen = (reason: OpenFailure) => () =>
    Promise.resolve({
      status: "ok" as const,
      data: {
        openProblem: { profile: "Bio", reason, folder: "/p/Bio", backups: [] },
        switchProblem: null,
        backupTrouble: null,
      },
    });

  // It promises only what is done: there is no backup of a collection that didn't open.
  it.each([
    [
      "damaged",
      "contents. A copy of the damaged file is kept first. Pictures and sounds with the same names are replaced too, and the copy doesn’t include them.",
    ],
    ["missing", "contents. Pictures and sounds with the same names are replaced too."],
  ] as const)("names and replaces the profile that didn't open (%s)", async (reason, rest) => {
    const importColpkg = vi.fn(commands.importColpkg);
    const api = withApi({
      importColpkg,
      profilesCurrent: none,
      profilesHealth: failedToOpen(reason),
    });
    renderThemed(<ImportFlow initialPath="/x/all.colpkg" api={api} files={fakeFiles()} />);
    const button = await replaceButton();
    expect(screen.getByRole("alert")).toHaveTextContent(
      `in the profile “Bio” with the file’s ${rest}`,
    );
    expect(document.body).not.toHaveTextContent(/backup of your|backed up automatically/);
    await userEvent.click(button);
    await waitFor(() => {
      expect(importColpkg).toHaveBeenCalledWith("/x/all.colpkg", "Bio", expect.any(Number));
    });
  });

  it("says so when that profile opened after all", async () => {
    const error: AppError = { kind: "Conflict", message: "x", details: { reason: "opensAgain" } };
    const importColpkg = () => Promise.resolve({ status: "error" as const, error });
    const api = withApi({
      importColpkg,
      profilesCurrent: none,
      profilesHealth: failedToOpen("missing"),
    });
    renderThemed(<ImportFlow initialPath="/x/all.colpkg" api={api} files={fakeFiles()} />);
    await userEvent.click(await replaceButton());
    expect(
      await screen.findByText("“Bio” can be opened again, so nothing was replaced."),
    ).toBeInTheDocument();
  });

  // The collection may be fine, or there is none; and a failed read is something else again.
  const failed = () =>
    Promise.resolve({
      status: "error" as const,
      error: { kind: "Internal" as const, message: "x" },
    });
  it.each([
    ["in use", none, failedToOpen("inUse"), "No profile is open, so there is nothing to replace."],
    [
      "nothing tried yet",
      none,
      () =>
        Promise.resolve({
          status: "ok" as const,
          data: { openProblem: null, switchProblem: null, backupTrouble: null },
        }),
      "No profile is open, so there is nothing to replace.",
    ],
    [
      "unknown",
      failed,
      failedToOpen("damaged"),
      "The open profile couldn’t be read, so nothing was replaced. Try again in a moment.",
    ],
  ])("replaces nothing without a profile to name: %s", async (_, current, health, text) => {
    const api = withApi({ profilesCurrent: current, profilesHealth: health });
    renderThemed(<ImportFlow initialPath="/x/all.colpkg" api={api} files={fakeFiles()} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace Collection" })).toBeDisabled();
  });

  it("blames the program that changed the collection meanwhile, not the file", async () => {
    const error: AppError = {
      kind: "Conflict",
      message: "x",
      details: { reason: "changedMeanwhile" },
    };
    const importColpkg = () => Promise.resolve({ status: "error" as const, error });
    const api = withApi({ importColpkg });
    renderThemed(<ImportFlow initialPath="/x/all.colpkg" api={api} files={fakeFiles()} />);
    await userEvent.click(await replaceButton());
    expect(
      await screen.findByText(
        "Another program changed “User 1” in the meantime, so its collection wasn’t replaced. Some pictures and sounds may already have been replaced.",
      ),
    ).toBeInTheDocument();
  });

  it("blames the program that holds the collection, not the file", async () => {
    const error: AppError = { kind: "Db", message: "busy", details: { reason: "inUse" } };
    const importColpkg = () => Promise.resolve({ status: "error" as const, error });
    const api = withApi({ importColpkg });
    renderThemed(<ImportFlow initialPath="/x/all.colpkg" api={api} files={fakeFiles()} />);
    await userEvent.click(await replaceButton());
    const alert = await screen.findByText(/another program is using “User 1”/);
    expect(alert).not.toHaveTextContent(/damaged/);
  });

  // The old collection is gone then: "nothing was imported" would be false.
  it("says so when the replaced collection doesn't open, and where the copy is", async () => {
    const rawCopyPath = "/backups/unrepaired-2026-11-18.db";
    const error: AppError = {
      kind: "Io",
      message: "x",
      details: { reason: "replacedNotOpened", rawCopyPath, fixedValues: 1, droppedOther: 0 },
    };
    const importColpkg = () => Promise.resolve({ status: "error" as const, error });
    const files = fakeFiles();
    renderThemed(
      <ImportFlow initialPath="/x/all.colpkg" api={withApi({ importColpkg })} files={files} />,
    );
    await userEvent.click(await replaceButton());
    expect(
      await screen.findByText("“User 1” now uses this file, but it couldn’t be opened."),
    ).toBeInTheDocument();
    expect(screen.getByText(/^1 invalid value was corrected/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show in Folder" }));
    expect(files.reveal).toHaveBeenCalledWith(rawCopyPath);
  });

  it("says that nothing was replaced when another profile is open by now", async () => {
    const error: AppError = { kind: "Conflict", message: "x", details: { reason: "otherProfile" } };
    const importColpkg = () => Promise.resolve({ status: "error" as const, error });
    renderThemed(
      <ImportFlow
        initialPath="/x/all.colpkg"
        api={withApi({ importColpkg })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(await replaceButton());
    expect(await screen.findByText(/^Another profile is open now/)).toBeInTheDocument();
  });

  it("says what was corrected and dropped in a collection package, as for a deck package", async () => {
    const data = { mediaFiles: 0, rawCopyPath: null, fixedValues: 3, droppedOther: 1 };
    const importColpkg = () => Promise.resolve({ status: "ok" as const, data });
    renderThemed(
      <ImportFlow
        initialPath="/x/all.colpkg"
        api={withApi({ importColpkg })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(await replaceButton());
    expect(await screen.findByText("Collection replaced")).toBeInTheDocument();
    expect(
      screen.getByText("3 invalid values were corrected while reading the file."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Extra settings on 1 item were larger than 64 KB/),
    ).toBeInTheDocument();
  });

  // DAMAGED-WAY-OUT: the newest backup is then not of the collection that was replaced.
  it("shows the copy kept of a collection that could not be backed up, not a backup", async () => {
    const rawCopyPath = "/backups/unrepaired-2026-11-18.db";
    const importColpkg = () =>
      Promise.resolve({
        status: "ok" as const,
        data: { mediaFiles: 0, rawCopyPath, fixedValues: 0, droppedOther: 0 },
      });
    const files = fakeFiles();
    renderThemed(
      <ImportFlow initialPath="/x/all.colpkg" api={withApi({ importColpkg })} files={files} />,
    );
    await userEvent.click(await replaceButton());
    expect(
      await screen.findByText(/a copy of the old collection file was kept/),
    ).toBeInTheDocument();
    // The only one: no older backup beside it.
    await userEvent.click(screen.getByRole("button", { name: "Show in Folder" }));
    expect(files.reveal).toHaveBeenCalledWith(rawCopyPath);
  });

  it("blames the missing copy, not the file, when nothing could be replaced", async () => {
    const error: AppError = { kind: "Io", message: "x", details: { reason: "noCopy" } };
    const importColpkg = () => Promise.resolve({ status: "error" as const, error });
    renderThemed(
      <ImportFlow
        initialPath="/x/all.colpkg"
        api={withApi({ importColpkg })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(await replaceButton());
    const alert = await screen.findByText(/couldn’t back up your collection/);
    expect(alert).toBeInTheDocument();
  });

  describe("CSV", () => {
    it("shows the mapping and preview, and sends edited metadata", async () => {
      const importCsv = vi.fn(commands.importCsv);
      renderThemed(
        <ImportFlow initialPath="/x/words.csv" api={withApi({ importCsv })} files={fakeFiles()} />,
      );
      const preview = await screen.findByRole("table", { name: "Preview" });
      expect(within(preview).getByText("el gato")).toBeInTheDocument();
      expect(screen.getByText("Field mapping")).toBeInTheDocument();
      await userEvent.type(screen.getByRole("textbox", { name: "Tags for all notes" }), "vocab ");
      await userEvent.click(screen.getByRole("button", { name: "Import" }));
      await screen.findByText("Import complete");
      expect(importCsv).toHaveBeenCalledWith(
        "/x/words.csv",
        expect.objectContaining({ globalTags: ["vocab"], fieldColumns: [1, 2], tagsColumn: 3 }),
        expect.any(Number),
      );
    });

    const pick = async (select: HTMLElement, option: string) => {
      await userEvent.click(select);
      await userEvent.click(await screen.findByRole("option", { name: option }));
    };

    it("imports a file whose rows name their note type, and drops that column for a picked one", async () => {
      // What core answers for a `#notetype column:4` header, without and with a note type.
      const importCsvMetadata: TransferApi["importCsvMetadata"] = async (...args) => {
        const r = await commands.importCsvMetadata(...args);
        if (r.status === "error") return r;
        const picked = args[2];
        const mapping =
          picked === null
            ? { notetypeColumn: 4, fieldColumns: [] }
            : { notetypeColumn: null, fieldColumns: [1, 2] };
        return { ...r, data: { ...r.data, notetypeId: picked, ...mapping } };
      };
      const importCsv = vi.fn(commands.importCsv);
      renderThemed(
        <ImportFlow
          initialPath="/x/words.csv"
          api={withApi({ importCsv, importCsvMetadata })}
          files={fakeFiles()}
        />,
      );
      await screen.findByRole("table", { name: "Preview" });
      expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
      expect(screen.queryByText(/Map a column to the first field/)).not.toBeInTheDocument();
      // Core ignores the field mapping while a column names the note type: no rows for it.
      expect(screen.queryByRole("combobox", { name: "Front" })).not.toBeInTheDocument();

      const [notetype = document.body] = screen.getAllByRole("combobox", { name: "Note type" });
      await pick(notetype, "Basic");
      expect(await screen.findByRole("combobox", { name: "Front" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Import" }));
      await screen.findByText("Import complete");
      expect(importCsv).toHaveBeenCalledWith(
        "/x/words.csv",
        expect.objectContaining({ notetypeId: 1_700_000_000_001, notetypeColumn: null }),
        expect.any(Number),
      );
    });

    it.each([
      // [the file's columns, the Tags column, Front's and Back's columns]
      { file: "front, tags, back", tags: 2, fields: [1, 3] },
      { file: "tags, front, back", tags: 1, fields: [2, 3] },
    ])("maps another note type around the kept Tags column: $file", async ({ tags, fields }) => {
      // Core's answer for a file without a header: the fields take the columns no role has.
      const importCsvMetadata: TransferApi["importCsvMetadata"] = async (...args) => {
        const r = await commands.importCsvMetadata(...args);
        if (r.status === "error") return r;
        const [, , picked, columns] = args;
        const roles = columns ?? { tagsColumn: null };
        const free = [1, 2, 3].filter((c) => c !== roles.tagsColumn);
        const answer = {
          columnLabels: ["", "", ""],
          notetypeId: picked ?? r.data.notetypeId,
          ...roles,
          fieldColumns: free.slice(0, 2),
        };
        return { ...r, data: { ...r.data, ...answer } };
      };
      const importCsv = vi.fn(commands.importCsv);
      const api = withApi({ importCsv, importCsvMetadata });
      renderThemed(<ImportFlow initialPath="/x/words.csv" api={api} files={fakeFiles()} />);
      await screen.findByRole("table", { name: "Preview" });
      await pick(screen.getByRole("combobox", { name: "Tags" }), `Column ${tags}`);
      const [notetype = document.body] = screen.getAllByRole("combobox", { name: "Note type" });
      await pick(notetype, "Basic (and reversed card)");
      await screen.findByRole("table", { name: "Preview" });
      await userEvent.click(screen.getByRole("button", { name: "Import" }));
      await screen.findByText("Import complete");
      expect(importCsv).toHaveBeenCalledWith(
        "/x/words.csv",
        expect.objectContaining({ tagsColumn: tags, fieldColumns: fields }),
        expect.any(Number),
      );
    });

    it.each([
      // The two ways to take the file's deck column away.
      { how: "set to nothing", select: "Deck", option: "(Nothing)", fields: [1, 2] },
      { how: "given to a field", select: "Back", option: "3: Place", fields: [1, 3] },
    ])("shows the current deck once the deck column is $how", async (way) => {
      // Core's answer for `#deck column:3`: no deck, until it is asked without that column.
      const importCsvMetadata = vi.fn<TransferApi["importCsvMetadata"]>(async (...args) => {
        const r = await commands.importCsvMetadata(...args);
        if (r.status === "error") return r;
        const header = { tagsColumn: null, deckColumn: 3, notetypeColumn: null, guidColumn: null };
        const roles = args[3] ?? header;
        const deckId = roles.deckColumn === null ? 1 : null;
        const columnLabels = ["Front", "Back", "Place"];
        return { ...r, data: { ...r.data, columnLabels, fieldColumns: [1, 2], ...roles, deckId } };
      });
      const importCsv = vi.fn(commands.importCsv);
      const api = withApi({ importCsv, importCsvMetadata });
      renderThemed(<ImportFlow initialPath="/x/words.csv" api={api} files={fakeFiles()} />);
      await screen.findByRole("table", { name: "Preview" });
      const [deck = document.body, column = document.body] = screen.getAllByRole("combobox", {
        name: "Deck",
      });
      expect(column).toHaveTextContent("3: Place");
      expect(deck).not.toHaveTextContent("Default");

      const field =
        way.select === "Deck" ? column : await screen.findByRole("combobox", { name: way.select });
      await pick(field, way.option);
      await waitFor(() => {
        expect(deck).toHaveTextContent("Default");
      });
      await userEvent.click(screen.getByRole("button", { name: "Import" }));
      await screen.findByText("Import complete");
      expect(importCsv).toHaveBeenCalledWith(
        "/x/words.csv",
        expect.objectContaining({ deckId: 1, deckColumn: null, fieldColumns: way.fields }),
        expect.any(Number),
      );
    });

    it("doesn't import when the current deck can't be read, and Retry keeps the mapping", async () => {
      let broken = true;
      const importCsvMetadata = vi.fn<TransferApi["importCsvMetadata"]>(async (...args) => {
        const r = await commands.importCsvMetadata(...args);
        if (r.status === "error") return r;
        const withoutColumn = args[3]?.deckColumn === null;
        if (withoutColumn && broken) {
          return { status: "error", error: { kind: "Internal", message: "locked" } };
        }
        const columnLabels = ["Front", "Back", "Place"];
        return {
          ...r,
          data: {
            ...r.data,
            columnLabels,
            fieldColumns: [1, 2],
            deckColumn: withoutColumn ? null : 3,
            deckId: withoutColumn ? 1 : null,
          },
        };
      });
      const api = withApi({ importCsvMetadata });
      renderThemed(<ImportFlow initialPath="/x/words.csv" api={api} files={fakeFiles()} />);
      await screen.findByRole("table", { name: "Preview" });
      const [, column = document.body] = screen.getAllByRole("combobox", { name: "Deck" });
      await pick(column, "(Nothing)");
      expect(await screen.findByRole("alert")).toHaveAttribute("data-error-kind", "Internal");
      expect(screen.queryByRole("button", { name: "Import" })?.hasAttribute("disabled")).not.toBe(
        false,
      );

      broken = false;
      await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
      await screen.findByRole("table", { name: "Preview" });
      const [deck, again] = screen.getAllByRole("combobox", { name: "Deck" });
      expect(deck).toHaveTextContent("Default");
      expect(again).toHaveTextContent("(Nothing)");
      expect(screen.getByRole("button", { name: "Import" })).toBeEnabled();
    });

    it("keeps the other choices when the delimiter changes, and forgets them for another file", async () => {
      const importCsvMetadata = vi.fn(commands.importCsvMetadata);
      renderThemed(
        <ImportFlow
          initialPath="/x/words.csv"
          api={withApi({ importCsvMetadata })}
          files={fakeFiles("/x/other.csv")}
        />,
      );
      await userEvent.type(
        await screen.findByRole("textbox", { name: "Tags for all notes" }),
        "vocab",
      );
      await userEvent.click(screen.getByRole("switch", { name: STRINGS.csv.isHtml }));
      await pick(screen.getByRole("combobox", { name: STRINGS.csv.delimiter }), "Semicolon");
      expect(await screen.findByRole("textbox", { name: "Tags for all notes" })).toHaveValue(
        "vocab",
      );
      expect(screen.getByRole("switch", { name: STRINGS.csv.isHtml })).toBeChecked();
      expect(importCsvMetadata).toHaveBeenLastCalledWith("/x/words.csv", "semicolon", null, null);

      await userEvent.click(screen.getByRole("button", { name: STRINGS.import.chooseOther }));
      await waitFor(() => {
        expect(importCsvMetadata).toHaveBeenLastCalledWith("/x/other.csv", null, null, null);
      });
      expect(await screen.findByRole("textbox", { name: "Tags for all notes" })).toHaveValue("");
    });

    it("blocks the import until the first field is mapped", async () => {
      const importCsvMetadata: TransferApi["importCsvMetadata"] = async (...args) => {
        const r = await commands.importCsvMetadata(...args);
        return r.status === "ok" ? { ...r, data: { ...r.data, fieldColumns: [null, 1] } } : r;
      };
      renderThemed(
        <ImportFlow
          initialPath="/x/words.csv"
          api={withApi({ importCsvMetadata })}
          files={fakeFiles()}
        />,
      );
      expect(await screen.findByText(/Map a column to the first field/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    });

    it("says so when a package is over the size limit, not that it is damaged", async () => {
      const failing = (limit: number): Partial<TransferApi> => ({
        importApkg: () =>
          Promise.resolve({
            status: "error",
            error: { kind: "ImportFailed", message: "x", details: { reason: "tooLarge", limit } },
          }),
      });
      const show = async (limit: number) => {
        const { unmount } = renderThemed(
          <ImportFlow
            initialPath="/x/deck.apkg"
            api={withApi(failing(limit))}
            files={fakeFiles()}
          />,
        );
        await userEvent.click(await screen.findByRole("button", { name: "Import" }));
        const text = (await screen.findByRole("alert")).textContent;
        unmount();
        return text;
      };
      const large = await show(4 * 1024 ** 3);
      expect(large).toContain("This file is too large.");
      expect(large).toContain("up to 4 GB");
      expect(large).not.toContain("damaged");
      // The limit on one file inside the package is another one: this sentence would be wrong.
      expect(await show(1024 ** 3)).not.toContain("too large");
    });

    it("says so when the file is not UTF-8, and Try Again reads it again", async () => {
      let calls = 0;
      const importCsvMetadata: TransferApi["importCsvMetadata"] = (...args) => {
        calls++;
        return calls === 1
          ? Promise.resolve({
              status: "error",
              error: { kind: "ImportFailed", message: "x", details: { reason: "notUtf8" } },
            })
          : commands.importCsvMetadata(...args);
      };
      renderThemed(
        <ImportFlow
          initialPath="/x/words.csv"
          api={withApi({ importCsvMetadata })}
          files={fakeFiles()}
        />,
      );
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("isn’t saved as UTF-8");
      expect(alert).not.toHaveTextContent("damaged");
      await userEvent.click(screen.getByRole("button", { name: "Try Again" }));
      expect(await screen.findByRole("table", { name: "Preview" })).toBeInTheDocument();
    });

    it("shows a retryable error when the file can't be read", async () => {
      let calls = 0;
      const importCsvMetadata: TransferApi["importCsvMetadata"] = (...args) => {
        calls++;
        return calls === 1
          ? Promise.resolve({ status: "error", error: { kind: "Io", message: "x" } })
          : commands.importCsvMetadata(...args);
      };
      renderThemed(
        <ImportFlow
          initialPath="/x/words.csv"
          api={withApi({ importCsvMetadata })}
          files={fakeFiles()}
        />,
      );
      await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
      expect(await screen.findByRole("table", { name: "Preview" })).toBeInTheDocument();
    });
  });
});

describe("Export", () => {
  it("exports selected notes from the Browser as .apkg and reveals the file", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    const files = fakeFiles(null, "/out/Selected 3 notes.apkg");
    renderThemed(
      <ExportFlow
        target={{ kind: "notes", noteIds: [1, 2, 3] }}
        api={withApi({ exportApkg })}
        files={files}
      />,
    );
    expect(screen.getByRole("radio", { name: "Selected 3 notes" })).toBeChecked();
    // A collection package can't hold a subset.
    expect(screen.queryByRole("radio", { name: /Collection package/ })).not.toBeInTheDocument();
    expect(screen.getByText(/opens in Anki versions before 2\.1\.50/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Support older versions" }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(files.pickSave).toHaveBeenCalledWith("Export to", "Selected 3 notes.apkg", "apkg");
    expect(await screen.findByText("Export complete")).toBeInTheDocument();
    const scope: ExportScope = { notes: [1, 2, 3] };
    expect(exportApkg).toHaveBeenCalledWith(
      "/out/Selected 3 notes.apkg",
      expect.objectContaining({ scope, legacy: true }),
      expect.any(Number),
    );
    await userEvent.click(screen.getByRole("button", { name: "Show in Folder" }));
    expect(files.reveal).toHaveBeenCalledWith("/out/Selected 3 notes.apkg");
  });

  it("offers .colpkg for the whole collection, and text export with its own options", async () => {
    const exportNoteCsv = vi.fn(commands.exportNoteCsv);
    const files = fakeFiles(null, "/out/Spanish.txt");
    renderThemed(
      <ExportFlow
        target={{ kind: "deck", deckId: 5, name: "Spanish::Verbs" }}
        api={withApi({ exportNoteCsv })}
        files={files}
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: "All decks" }));
    expect(screen.getByRole("radio", { name: /Collection package/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /Deck “Spanish::Verbs”/ }));
    await userEvent.click(screen.getByRole("radio", { name: /Notes in plain text/ }));
    await userEvent.click(screen.getByRole("switch", { name: "Include tags" }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(files.pickSave).toHaveBeenCalledWith("Export to", "Spanish - Verbs.txt", "txt");
    await screen.findByText("Export complete");
    // CCR-17: text export now carries a job id for progress and cancel.
    expect(exportNoteCsv).toHaveBeenCalledWith(
      "/out/Spanish.txt",
      expect.objectContaining({ scope: { deck: 5 }, withTags: false }),
      expect.any(Number),
    );
  });

  it("ExportSheet with deckId offers that deck, selected", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    const files = fakeFiles(null, "/out/Japanese.apkg");
    renderThemed(
      <ExportSheet
        open={true}
        onOpenChange={() => undefined}
        deckId={1001}
        api={withApi({ exportApkg })}
        files={files}
      />,
    );
    expect(await screen.findByRole("radio", { name: "Deck “Japanese”" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(files.pickSave).toHaveBeenCalledWith("Export to", "Japanese.apkg", "apkg");
    await screen.findByText("Export complete");
    expect(exportApkg).toHaveBeenCalledWith(
      "/out/Japanese.apkg",
      expect.objectContaining({ scope: { deck: 1001 } }),
      expect.any(Number),
    );
  });

  it("shows “Loading deck…” only when the deck read takes over 150 ms (r1)", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const decksGet = vi.fn<typeof commands.decksGet>(() => new Promise(() => undefined));
      renderThemed(
        <ExportSheet
          open={true}
          onOpenChange={() => undefined}
          deckId={1001}
          api={withApi({ decksGet })}
          files={fakeFiles()}
        />,
      );
      const bar = () => screen.queryByRole("progressbar", { name: "Loading deck…" });
      act(() => {
        vi.advanceTimersByTime(140);
      });
      expect(bar()).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(20);
      });
      expect(bar()).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("deckId whose read fails → collection scope, no crash", async () => {
    const decksGet = vi.fn<typeof commands.decksGet>(() =>
      Promise.resolve({ status: "error", error: { kind: "Db", message: "test" } }),
    );
    renderThemed(
      <ExportSheet
        open={true}
        onOpenChange={() => undefined}
        deckId={1001}
        api={withApi({ decksGet })}
        files={fakeFiles(null, null)}
      />,
    );
    expect(await screen.findByRole("button", { name: "Export…" })).toBeInTheDocument();
    expect(decksGet).toHaveBeenCalledWith(1001);
    expect(screen.queryByRole("radio", { name: /Deck “/ })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Collection package/ })).toBeInTheDocument();
  });

  it.each(["Collection package (.colpkg)", "Notes in plain text (.txt)"])(
    "the gallery's fake save dialog ends in an export as %s (P15.06)",
    async (format) => {
      renderThemed(<>{IMPORT_SECTIONS.find((s) => s.id === "export-collection")?.render()}</>);
      await userEvent.click(screen.getByRole("radio", { name: new RegExp(format.slice(0, 15)) }));
      await userEvent.click(screen.getByRole("button", { name: "Export…" }));
      expect(await screen.findByText("Export complete")).toBeInTheDocument();
    },
  );

  it("does nothing when the save dialog is cancelled", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    renderThemed(<ExportFlow api={withApi({ exportApkg })} files={fakeFiles(null, null)} />);
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => {
      expect(exportApkg).not.toHaveBeenCalled();
    });
    expect(screen.getByRole("button", { name: "Export…" })).toBeInTheDocument();
  });

  it("shows an error when writing fails", async () => {
    renderThemed(<ExportFlow files={fakeFiles(null, "/out/broken.apkg")} />);
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be written");
  });

  it("names the media files a full export left out", async () => {
    const exportColpkg: TransferApi["exportColpkg"] = () =>
      Promise.resolve({ status: "ok", data: ["_a:b.ttf", "what?.png"] });
    renderThemed(
      <ExportFlow api={withApi({ exportColpkg })} files={fakeFiles(null, "/out/all.colpkg")} />,
    );
    await userEvent.click(screen.getByRole("radio", { name: /Collection package/ }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(await screen.findByText("Exported without some files")).toBeInTheDocument();
    expect(screen.queryByText("Export complete")).not.toBeInTheDocument();
    expect(screen.getByText(/^2 media files were left out.*Run Check Media/)).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Files left out" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["_a:b.ttf", "what?.png"]);
  });

  // The save dialog asks about replacing the name the user typed, not the one with the extension.
  describe("a chosen name without the extension", () => {
    const missing: TransferApi["importInspectPackage"] = () =>
      Promise.resolve({ status: "error", error: { kind: "NotFound", message: "no such file" } });
    const run = async (
      picks: (string | null)[],
      importInspectPackage: TransferApi["importInspectPackage"],
    ) => {
      const exportApkg = vi.fn(commands.exportApkg);
      const inspect = vi.fn(importInspectPackage);
      const files = fakeFiles();
      const left = [...picks];
      files.pickSave.mockImplementation(() => Promise.resolve(left.shift() ?? null));
      renderThemed(
        <ExportFlow api={withApi({ exportApkg, importInspectPackage: inspect })} files={files} />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Export…" }));
      return { exportApkg, inspect, files };
    };

    it("gets it, and the file shown is the one written", async () => {
      const { exportApkg, inspect, files } = await run(["/out/my.deck"], missing);
      expect(await screen.findByTitle("/out/my.deck.apkg")).toBeInTheDocument();
      expect(inspect).toHaveBeenCalledWith("/out/my.deck.apkg");
      expect(files.pickSave).toHaveBeenCalledTimes(1);
      expect(exportApkg.mock.calls.map((c) => c[0])).toEqual(["/out/my.deck.apkg"]);
    });

    it.each<[string, TransferApi["importInspectPackage"]]>([
      ["exists", () => Promise.resolve({ status: "ok", data: "latest" })],
      [
        "exists and is no package",
        () => Promise.resolve({ status: "error", error: { kind: "ImportFailed", message: "x" } }),
      ],
      ["cannot be checked", () => Promise.reject(new Error("ipc"))],
    ])("asks again with the full name when that file %s", async (_, inspect) => {
      const { exportApkg, files } = await run(["/out/deck", null], inspect);
      await waitFor(() => {
        expect(files.pickSave).toHaveBeenCalledTimes(2);
      });
      expect(files.pickSave).toHaveBeenLastCalledWith("Export to", "/out/deck.apkg", "apkg");
      // Cancelled there: nothing is written.
      await act(() => Promise.resolve());
      expect(exportApkg).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Export…" })).toBeInTheDocument();
    });

    it("exports to a full name confirmed in the second dialog", async () => {
      const { exportApkg } = await run(["/out/deck", "/out/deck.apkg"], () =>
        Promise.resolve({ status: "ok", data: "latest" }),
      );
      expect(await screen.findByText("Export complete")).toBeInTheDocument();
      expect(exportApkg.mock.calls.map((c) => c[0])).toEqual(["/out/deck.apkg"]);
    });

    it("a name that already has it is not checked: the dialog asked about that name", async () => {
      const { exportApkg, inspect } = await run(["/out/Deck.APKG"], missing);
      expect(await screen.findByText("Export complete")).toBeInTheDocument();
      expect(inspect).not.toHaveBeenCalled();
      expect(exportApkg.mock.calls.map((c) => c[0])).toEqual(["/out/Deck.APKG"]);
    });
  });

  describe("while the save dialog or the file check is pending", () => {
    type Inspected = Awaited<ReturnType<TransferApi["importInspectPackage"]>>;
    const FREE: Inspected = { status: "error", error: { kind: "NotFound", message: "x" } };
    const TAKEN: Inspected = { status: "ok", data: "latest" };

    /** The sheet as an app hosts it, with the file check held until `answer`. */
    async function heldCheck() {
      let answer: (r: Inspected) => void = () => undefined;
      const inspect = vi.fn(
        () =>
          new Promise<Inspected>((resolve) => {
            answer = resolve;
          }),
      );
      const exportApkg = vi.fn(commands.exportApkg);
      const files = fakeFiles(null, "/out/deck");
      const api = withApi({ exportApkg, importInspectPackage: inspect });
      function Host() {
        const [open, setOpen] = useState(true);
        return <ExportSheet open={open} onOpenChange={setOpen} api={api} files={files} />;
      }
      const { unmount } = renderThemed(<Host />);
      await userEvent.click(await screen.findByRole("button", { name: "Export…" }));
      await waitFor(() => {
        expect(inspect).toHaveBeenCalledTimes(1);
      });
      const settle = (r: Inspected) =>
        act(async () => {
          answer(r);
          await new Promise((done) => setTimeout(done, 20));
        });
      return { exportApkg, files, unmount, settle };
    }
    const closed = () =>
      waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

    it("Export… is busy and a second press opens no second dialog", async () => {
      let pick: (path: string | null) => void = () => undefined;
      const files = fakeFiles();
      files.pickSave.mockImplementation(
        () =>
          new Promise((resolve) => {
            pick = resolve;
          }),
      );
      renderThemed(<ExportFlow api={withApi({})} files={files} />);
      const button = screen.getByRole("button", { name: "Export…" });
      // Both in one tick, before the busy state can render.
      act(() => {
        button.click();
        button.click();
      });
      expect(files.pickSave).toHaveBeenCalledTimes(1);
      expect(button).toHaveAttribute("aria-busy", "true");
      await userEvent.click(button);
      expect(files.pickSave).toHaveBeenCalledTimes(1);
      // Cancelled: the form is usable again.
      await act(() => {
        pick(null);
        return Promise.resolve();
      });
      expect(button).not.toHaveAttribute("aria-busy");
      await userEvent.click(button);
      expect(files.pickSave).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["Cancel", "free", FREE],
      ["Cancel", "taken", TAKEN],
      ["Escape", "free", FREE],
      ["Escape", "taken", TAKEN],
      ["unmount", "free", FREE],
      ["unmount", "taken", TAKEN],
    ] as const)("%s during the check drops a %s name", async (how, _, result) => {
      const { exportApkg, files, unmount, settle } = await heldCheck();
      if (how === "Cancel") await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      else if (how === "Escape") await userEvent.keyboard("{Escape}");
      else unmount();
      await closed();
      await settle(result);
      expect(exportApkg).not.toHaveBeenCalled();
      expect(files.pickSave).toHaveBeenCalledTimes(1);
    });

    it("a closed sheet that is still animating out drops the result too", async () => {
      // Base UI keeps the popup mounted until its animations finish; this one never does.
      const playing = { finished: new Promise(() => undefined) } as unknown as Animation;
      const own = Object.getOwnPropertyDescriptor(Element.prototype, "getAnimations");
      Object.defineProperty(Element.prototype, "getAnimations", {
        configurable: true,
        value: () => [playing],
      });
      try {
        const { exportApkg, files, settle } = await heldCheck();
        const cancel = screen.getByRole("button", { name: "Cancel" });
        await userEvent.click(cancel);
        expect(cancel).toBeInTheDocument();
        await settle(FREE);
        expect(exportApkg).not.toHaveBeenCalled();
        expect(files.pickSave).toHaveBeenCalledTimes(1);
      } finally {
        if (own) Object.defineProperty(Element.prototype, "getAnimations", own);
        else Reflect.deleteProperty(Element.prototype, "getAnimations");
      }
    });

    it("a full name picked after the sheet has gone is dropped", async () => {
      let pick: (path: string) => void = () => undefined;
      const files = fakeFiles();
      files.pickSave.mockImplementation(
        () =>
          new Promise((resolve) => {
            pick = resolve;
          }),
      );
      const exportApkg = vi.fn(commands.exportApkg);
      const { unmount } = renderThemed(<ExportFlow api={withApi({ exportApkg })} files={files} />);
      await userEvent.click(screen.getByRole("button", { name: "Export…" }));
      unmount();
      pick("/out/x.apkg");
      await new Promise((done) => setTimeout(done, 20));
      expect(exportApkg).not.toHaveBeenCalled();
    });

    it("left open, the held check still ends in an export", async () => {
      const { exportApkg, settle } = await heldCheck();
      await settle(FREE);
      expect(await screen.findByText("Export complete")).toBeInTheDocument();
      expect(exportApkg.mock.calls.map((c) => c[0])).toEqual(["/out/deck.apkg"]);
    });
  });

  // The next two moved from the removed ExportDeckDialog's tests (DEAD-EXPORT-DECK-DIALOG).
  it("every export runs under the id the core issued, in order (T7)", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    const jobsNewId = vi.fn(commands.jobsNewId);
    for (let i = 0; i < 2; i++) {
      const { unmount } = renderThemed(
        <ExportFlow api={withApi({ exportApkg, jobsNewId })} files={fakeFiles()} />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Export…" }));
      expect(await screen.findByText("Export complete")).toBeInTheDocument();
      unmount();
    }
    const issued = await Promise.all(
      jobsNewId.mock.results.map((r) => r.value as ReturnType<typeof commands.jobsNewId>),
    );
    const sent = exportApkg.mock.calls.map((c) => c[2]);
    expect(sent).toHaveLength(2);
    expect(sent).toEqual(issued.map((r) => (r.status === "ok" ? r.data : -1)));
    expect(sent[0]).toBeGreaterThanOrEqual(2 ** 20);
    expect(sent[1]).toBeGreaterThan(sent[0] ?? Infinity);
  });

  it("a failed id request is shown as an error and nothing is exported (T3)", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    const jobsNewId = () =>
      Promise.resolve({
        status: "error" as const,
        error: { kind: "Internal" as const, message: "x" },
      });
    renderThemed(<ExportFlow api={withApi({ exportApkg, jobsNewId })} files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-error-kind", "Internal");
    expect(exportApkg).not.toHaveBeenCalled();
  });
});

/** P15.06: the pressed button leaves with its step, so focus goes to the sheet (WCAG 2.4.3). */
describe("focus stays in the sheet when a step replaces the pressed button", () => {
  async function pressAndFail(name: string) {
    const button = screen.getByRole("button", { name });
    // The sheet takes focus when it opens: let that land first.
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    });
    button.focus();
    await userEvent.keyboard("{Enter}");
    const back = await screen.findByRole("button", { name: "Back" });
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    back.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  }

  it("Import", async () => {
    renderThemed(
      <ImportSheet open onOpenChange={vi.fn()} initialPath="/x/broken.apkg" files={fakeFiles()} />,
    );
    await pressAndFail("Import");
  });

  it("Export", async () => {
    const files = fakeFiles(null, "/out/broken.apkg");
    renderThemed(<ExportSheet open onOpenChange={vi.fn()} files={files} />);
    await pressAndFail("Export…");
  });

  /** The save dialog's answers and the file check, held until the test gives them. */
  async function pressBusyExport() {
    const picks: ((path: string | null) => void)[] = [];
    const files = fakeFiles();
    files.pickSave.mockImplementation(() => new Promise((resolve) => picks.push(resolve)));
    const inspect = () => Promise.resolve({ status: "ok" as const, data: "latest" as const });
    renderThemed(
      <ExportSheet
        open
        onOpenChange={vi.fn()}
        api={withApi({ importInspectPackage: inspect })}
        files={files}
      />,
    );
    const button = screen.getByRole("button", { name: "Export…" });
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    });
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveFocus();
    // The name without its extension is taken: the save dialog opens again.
    picks[0]?.("/out/deck");
    await waitFor(() => {
      expect(picks).toHaveLength(2);
    });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveFocus();
    return { button, answer: (path: string | null) => picks[1]?.(path) };
  }

  it("Export: while busy, through a reopened save dialog, to the result", async () => {
    const { answer } = await pressBusyExport();
    answer("/out/deck.apkg");
    expect(await screen.findByText("Export complete")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  });

  it("Export: a reopened save dialog that is cancelled leaves focus on Export…", async () => {
    const { button, answer } = await pressBusyExport();
    answer(null);
    await waitFor(() => {
      expect(button).not.toHaveAttribute("aria-busy");
    });
    expect(button).toHaveFocus();
  });
});

it("Escape during an export doesn't close the sheet; its result shows, and Escape closes that (P15.06)", async () => {
  let finish: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const exportApkg = vi.fn(async (...args: Parameters<typeof commands.exportApkg>) => {
    await held;
    return commands.exportApkg(...args);
  });
  const change = vi.fn();
  renderThemed(
    <ExportSheet open onOpenChange={change} api={withApi({ exportApkg })} files={fakeFiles()} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Export…" }));
  await waitFor(() => {
    expect(exportApkg).toHaveBeenCalled();
  });
  await userEvent.keyboard("{Escape}");
  expect(change).not.toHaveBeenCalled();
  finish();
  expect(await screen.findByText("Export complete")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  expect(change).toHaveBeenCalledWith(false);
});
