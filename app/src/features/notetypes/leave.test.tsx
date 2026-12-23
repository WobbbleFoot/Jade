/** ASK-BEFORE-LOSING #64: an unsaved note type is not thrown away without asking. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { wouldLose } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

const user = userEvent.setup();
const TITLE = "Discard your changes?";
const withApi = (over: Partial<NotetypesApi>): NotetypesApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
  win = fakeWindow();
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

/** Holds a call until `open`. */
function gate() {
  let open: () => void = () => undefined;
  const passed = new Promise<void>((resolve) => {
    open = resolve;
  });
  const release = () =>
    act(async () => {
      open();
      await Promise.resolve();
    });
  return { open: release, passed };
}
const closeWindow = () =>
  act(async () => {
    win.requestClose();
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
const save = async () => {
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(win.listeners).toBe(1);
  });
};

// Saving loads the editor anew, so what waited for the save must not go with the old one.
describe("asked for while a save is running", () => {
  const slowSave = async (ok: boolean) => {
    const g = gate();
    await edited({
      notetypesUpdate: async (nt) => {
        await g.passed;
        return ok
          ? commands.notetypesUpdate(nt)
          : { status: "error", error: { kind: "Db", message: "x" } };
      },
    });
    await save();
    return g;
  };

  it("a close (the close button or Quit) happens once the save worked", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    const g = await slowSave(true);
    await closeWindow();
    expect(win.closed).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await g.open();
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(cancelQuit).not.toHaveBeenCalled();
    cancelQuit.mockRestore();
  });

  it("a close asks once the save failed, and Keep Editing drops a quit", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    const g = await slowSave(false);
    await closeWindow();
    await g.open();
    await question();
    expect(win.closed).toBe(false);
    expect(cancelQuit).not.toHaveBeenCalled();
    await answer("Keep Editing");
    expect(cancelQuit).toHaveBeenCalledOnce();
    await draftIsHere();
    cancelQuit.mockRestore();
  });

  it("a pick happens once the save worked", async () => {
    const g = await slowSave(true);
    await pick("Cloze");
    expect(screen.getByRole("heading", { name: "Basic" })).toBeInTheDocument();
    await g.open();
    expect(await screen.findByRole("heading", { name: "Cloze" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("nothing can be typed until it ends, as that text would be in no save", async () => {
    const g = await slowSave(false);
    for (const tab of ["Fields", "Cards", "Options"]) {
      await user.click(screen.getByRole("tab", { name: tab }));
      const panel = await screen.findByRole("tabpanel", { name: tab });
      expect(panel.closest("[inert]"), tab).not.toBeNull();
    }
    await g.open();
    await screen.findByText("Couldn’t save the note type");
    expect(screen.getByRole("tabpanel", { name: "Options" }).closest("[inert]")).toBeNull();
  });

  it("a pick asks once the save failed", async () => {
    const g = await slowSave(false);
    await pick("Cloze");
    await g.open();
    await answer("Keep Editing");
    await draftIsHere();
  });

  it("a close waits for the save's own question, one question at a time", async () => {
    const g = gate();
    let slow = false;
    await edited({
      notetypesCheckDraft: async (a, b) => {
        // Renaming a field asks core too; only Save's check is slow.
        if (slow) await g.passed;
        const r = await commands.notetypesCheckDraft(a, b);
        return r.status === "ok" ? { ...r, data: { ...r.data, schemaChange: true } } : r;
      },
    });
    slow = true;
    await save();
    await closeWindow();
    await g.open();
    const own = await screen.findByRole("alertdialog");
    expect(own).not.toHaveAccessibleName(TITLE);
    await user.click(within(own).getByRole("button", { name: "Cancel" }));
    await question();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(win.closed).toBe(false);
  });
});

/** Confirms the open delete question. */
const confirmDelete = async () => {
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
  );
  await waitFor(() => {
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
};

describe("a slow change to the list", () => {
  it("a note type picked during a delete stays picked", async () => {
    const g = gate();
    const names = (await commands.notetypesNames()) as { data: { name: string }[] };
    const third = names.data.map((n) => n.name).find((n) => n !== "Basic" && n !== "Cloze");
    if (third === undefined) throw new Error("the fixture needs three note types");
    renderThemed(
      <NotetypesManager
        api={withApi({
          notetypesRemove: async (id) => {
            await g.passed;
            return commands.notetypesRemove(id);
          },
        })}
      />,
    );
    await front();
    await menu("Cloze", "Delete…");
    await confirmDelete();
    await pick(third);
    await screen.findByRole("heading", { name: third });
    await g.open();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Actions for Cloze" })).toBeNull();
    });
    expect(screen.getByRole("heading", { name: third })).toBeInTheDocument();
  });

  it("a delete of the open one that is refused keeps its draft", async () => {
    await edited({
      notetypesRemove: () =>
        Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
    });
    await menu("Basic", "Delete…");
    await confirmDelete();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    await draftIsHere();
  });

  it("an add that ends after its dialog was closed lists the type and keeps a draft", async () => {
    const g = gate();
    renderThemed(
      <NotetypesManager
        api={withApi({
          notetypesClone: async (id, name) => {
            await g.passed;
            return commands.notetypesClone(id, name);
          },
        })}
      />,
    );
    await front();
    await menu("Cloze", "Duplicate…");
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await user.clear(name);
    // Sorts first: the open one stays open although it was never picked.
    await user.type(name, "AAA");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await user.type(await front(), "2");
    await g.open();
    await screen.findByRole("button", { name: "Actions for AAA" });
    await draftIsHere();
  });

  it("a rename that ends after its dialog was closed keeps a draft, and Save keeps the new name", async () => {
    const g = gate();
    let calls = 0;
    const update = vi.fn<NotetypesApi["notetypesUpdate"]>(async (nt) => {
      if (++calls === 1) await g.passed;
      return commands.notetypesUpdate(nt);
    });
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await front();
    await menu("Basic", "Rename…");
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Note type name" });
    await user.clear(name);
    await user.type(name, "Plain");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await user.type(await front(), "2");
    await g.open();
    expect(await screen.findByRole("heading", { name: "Plain" })).toBeInTheDocument();
    expect(await front()).toHaveValue("Front2");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(2);
    });
    expect(update.mock.calls[1]?.[0].name).toBe("Plain");
  });
});
