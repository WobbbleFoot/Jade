/** ASK-BEFORE-LOSING #64: an unsaved note type is not thrown away without asking. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { wouldLose } from "../../platform/leave";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";

const user = userEvent.setup();
const TITLE = "Discard your changes?";
const withApi = (over: Partial<NotetypesApi>): NotetypesApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

const front = () => screen.findByRole("textbox", { name: /^Field name: Front/ });
/** Opens the manager on Basic and renames its first field, unsaved. */
async function edited(api: Partial<NotetypesApi> = {}) {
  renderThemed(<NotetypesManager api={withApi(api)} />);
  await user.type(await front(), "2");
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
}
const pick = async (name: string) => {
  const list = screen.getByRole("list", { name: "Note types" });
  const row = within(list)
    .getByRole("button", { name: `Actions for ${name}` })
    .closest("li");
  const button = row?.querySelector<HTMLElement>("button");
  if (!button) throw new Error(`no row ${name}`);
  await user.click(button);
};
const menu = async (name: string, item: string) => {
  await user.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
};
const question = () => screen.findByRole("alertdialog", { name: TITLE });
const answer = async (name: string) => {
  await user.click(within(await question()).getByRole("button", { name }));
  await waitFor(() => {
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
};
const draftIsHere = async () => {
  expect(screen.getByRole("heading", { name: "Basic" })).toBeInTheDocument();
  expect(await front()).toHaveValue("Front2");
};

it("picking another note type asks; Keep Editing keeps the draft, Discard switches", async () => {
  await edited();
  await pick("Cloze");
  await answer("Keep Editing");
  await draftIsHere();
  await pick("Cloze");
  await answer("Discard Changes");
  expect(await screen.findByRole("heading", { name: "Cloze" })).toBeInTheDocument();
  await waitFor(() => {
    expect(wouldLose()).toBe(false);
  });
  await pick("Basic");
  expect(await front()).toHaveValue("Front");
});

it("picking the one on screen, or anything with no unsaved changes, doesn't ask", async () => {
  await edited();
  await pick("Basic");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await draftIsHere();
  await user.click(screen.getByRole("button", { name: "Discard Changes" }));
  await pick("Cloze");
  expect(await screen.findByRole("heading", { name: "Cloze" })).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it.each([
  ["Add Note Type", () => user.click(screen.getByRole("button", { name: "Add Note Type" }))],
  ["Duplicate", () => menu("Cloze", "Duplicate…")],
  ["Rename of the open one", () => menu("Basic", "Rename…")],
])("%s asks before its dialog opens", async (_, act) => {
  await edited();
  await act();
  await answer("Keep Editing");
  expect(screen.queryByRole("dialog")).toBeNull();
  await draftIsHere();
  await act();
  await answer("Discard Changes");
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
});

it("renaming another note type doesn't ask and keeps the draft, which still saves", async () => {
  const update = vi.fn(commands.notetypesUpdate);
  await edited({ notetypesUpdate: update });
  await menu("Cloze", "Rename…");
  const dialog = await screen.findByRole("dialog");
  // A name that sorts first: the open note type stays open even though the list moves.
  const name = within(dialog).getByRole("textbox", { name: "Note type name" });
  await user.clear(name);
  await user.type(name, "AAA");
  await user.click(within(dialog).getByRole("button", { name: "Rename" }));
  await screen.findByRole("button", { name: "Actions for AAA" });
  await draftIsHere();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(update).toHaveBeenCalledTimes(2);
  });
  const saved = update.mock.calls[1]?.[0];
  expect(saved?.name).toBe("Basic");
  expect(saved?.fields.map((f) => f.name)).toEqual(["Front2", "Back"]);
});

it("deleting another note type keeps the draft; deleting the open one asks only its own question", async () => {
  await edited();
  await menu("Cloze", "Delete…");
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
  );
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Actions for Cloze" })).toBeNull();
  });
  await draftIsHere();
  await menu("Basic", "Delete…");
  const alert = await screen.findByRole("alertdialog");
  expect(alert).not.toHaveAccessibleName(TITLE);
  await user.click(within(alert).getByRole("button", { name: "Delete" }));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Actions for Basic" })).toBeNull();
  });
  expect(screen.queryByRole("alertdialog", { name: TITLE })).toBeNull();
});

it("a save that failed still counts as unsaved; one that worked doesn't", async () => {
  let fail = true;
  await edited({
    notetypesUpdate: (nt) =>
      fail
        ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
        : commands.notetypesUpdate(nt),
  });
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Couldn’t save the note type")).toBeInTheDocument();
  await pick("Cloze");
  await answer("Keep Editing");
  fail = false;
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(wouldLose()).toBe(false);
  });
  await pick("Cloze");
  expect(await screen.findByRole("heading", { name: "Cloze" })).toBeInTheDocument();
});
