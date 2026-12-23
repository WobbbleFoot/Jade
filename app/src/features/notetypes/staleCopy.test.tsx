/** NOTETYPE-SAFE: the open note type follows Undo and other windows, so a save can't use an old copy. */
import { QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type Notetype } from "../../ipc/bindings";
import { changes, type MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { applyChanges, createQueryClient } from "../../ipc/queries";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";

const user = userEvent.setup();
const CHANGED = /changed after you opened it/;
let store: MockStore;
let client: ReturnType<typeof createQueryClient>;

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  client = createQueryClient();
});
afterEach(() => {
  clearMocks();
});

const front = () => screen.findByRole("textbox", { name: /^Field name: Front/ });

async function open(over: Partial<NotetypesApi> = {}) {
  renderThemed(
    <QueryClientProvider client={client}>
      <NotetypesManager api={{ ...commands, ...over }} />
    </QueryClientProvider>,
  );
  await front();
  // The change signal's first read is its baseline.
  await waitFor(() => {
    expect(client.isFetching()).toBe(0);
  });
}

/** What Undo (or another window) does: the stored type changes, then the queries go stale. */
async function changeStored(edit: (nt: Notetype) => Notetype) {
  const [first, ...rest] = store.notetypes;
  if (!first) throw new Error("no note type in the mock");
  store.notetypes = [{ ...edit(structuredClone(first)), mtime: first.mtime + 1 }, ...rest];
  await act(() => applyChanges(client, changes("notetypes", "notes", "cards")));
}
/** The stored type gets its third field back. */
const addExtra = (nt: Notetype): Notetype => {
  const [field] = nt.fields;
  if (!field) throw new Error("no field");
  return { ...nt, fields: [...nt.fields, { ...field, ord: 2, name: "Extra" }] };
};
const extra = () => screen.queryByRole("textbox", { name: /^Field name: Extra/ });

it("shows the stored note type after an undo, and saves on top of that one", async () => {
  const update = vi.fn(commands.notetypesUpdate);
  await open({ notetypesUpdate: update });
  expect(extra()).toBeNull();
  await changeStored(addExtra);
  await waitFor(() => {
    expect(extra()).toBeInTheDocument();
  });
  expect(screen.queryByText("Unsaved changes")).toBeNull();

  await user.type(await front(), "2");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(update).toHaveBeenCalledOnce();
  });
  const sent = update.mock.calls[0]?.[0];
  expect(sent?.fields.map((f) => f.name)).toEqual(["Front2", "Back", "Extra"]);
  expect(sent?.mtime).toBe(store.notetypes[0]?.mtime);
});

it("keeps unsaved edits, says the type changed and doesn't save them; Discard loads it", async () => {
  await open();
  await user.type(await front(), "2");
  await changeStored(addExtra);
  expect(await screen.findByText(CHANGED)).toBeInTheDocument();
  expect(await front()).toHaveValue("Front2");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

  await user.click(screen.getByRole("button", { name: "Discard Changes" }));
  await waitFor(() => {
    expect(extra()).toBeInTheDocument();
  });
  expect(await front()).toHaveValue("Front");
  expect(screen.queryByText(CHANGED)).toBeNull();
});

it("leaves the draft alone when the change was to another note type", async () => {
  await open();
  await user.type(await front(), "2");
  const [first, second, ...rest] = store.notetypes;
  if (!first || !second) throw new Error("two note types expected");
  store.notetypes = [first, { ...second, name: "Renamed" }, ...rest];
  await act(() => applyChanges(client, changes("notetypes")));
  // The list follows as well.
  const list = screen.getByRole("list", { name: "Note types" });
  expect(await within(list).findByRole("button", { name: "Actions for Renamed" })).toBeVisible();
  expect(await front()).toHaveValue("Front2");
  expect(screen.queryByText(CHANGED)).toBeNull();
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("a save core refuses as out of date says so and loads the stored type", async () => {
  await open({
    notetypesUpdate: () =>
      Promise.resolve({
        status: "error",
        error: { kind: "Conflict", message: "RAW", details: { code: "notetypeChanged" } },
      }),
  });
  await user.type(await front(), "2");
  // A change nobody told this window about.
  const [first, ...rest] = store.notetypes;
  if (!first) throw new Error("no note type in the mock");
  store.notetypes = [{ ...addExtra(first), mtime: first.mtime + 1 }, ...rest];
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(CHANGED)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Discard Changes" }));
  await waitFor(() => {
    expect(extra()).toBeInTheDocument();
  });
});
