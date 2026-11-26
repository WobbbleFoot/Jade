import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type AppError, commands, type Notetype } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";

const ERR: AppError = { kind: "Db", message: "boom" };
const withApi = (over: Partial<NotetypesApi>): NotetypesApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

/** The note type passed to the first `notetypesUpdate` call. */
function savedArg(fn: { mock: { calls: unknown[][] } }): Notetype {
  const arg = fn.mock.calls[0]?.[0];
  if (!arg) throw new Error("notetypesUpdate wasn't called");
  return arg as Notetype;
}

const list = () => screen.findByRole("list", { name: "Note types" });

describe("note types list", () => {
  it("lists note types with note counts and selects the first", async () => {
    renderThemed(<NotetypesManager />);
    const ul = await list();
    expect(
      within(ul).getByRole("button", { name: /^Basic \(and reversed card\)/ }),
    ).toBeInTheDocument();
    expect(within(ul).getAllByText(/notes?$/).length).toBeGreaterThan(0);
    expect(await screen.findByRole("heading", { name: "Basic" })).toBeInTheDocument();
  });

  it("shows the error state with retry", async () => {
    const api = withApi({ notetypesNames: () => Promise.resolve({ status: "error", error: ERR }) });
    renderThemed(<NotetypesManager api={api} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    const api = withApi({ notetypesNames: () => Promise.resolve({ status: "ok", data: [] }) });
    renderThemed(<NotetypesManager api={api} />);
    expect(await screen.findByText("No note types")).toBeInTheDocument();
  });

  it("adds a note type from a stock kind", async () => {
    const add = vi.fn(commands.notetypesAdd);
    renderThemed(<NotetypesManager api={withApi({ notetypesAdd: add })} />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Add Note Type" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Vocab");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(add).toHaveBeenCalledWith(expect.objectContaining({ name: "Vocab" }));
    });
  });

  it("refuses a duplicate name when adding", async () => {
    renderThemed(<NotetypesManager />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Add Note Type" }));
    const dialog = await screen.findByRole("dialog");
    // Default name for the Basic stock kind already exists.
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeDisabled();
    expect(within(dialog).getByText("That name is already used.")).toBeInTheDocument();
  });

  it("deletes with a note-count warning", async () => {
    const remove = vi.fn(commands.notetypesRemove);
    renderThemed(<NotetypesManager api={withApi({ notetypesRemove: remove })} />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Cloze" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const alert = await screen.findByRole("alertdialog");
    expect(within(alert).getByText(/No notes use this note type|This deletes/)).toBeInTheDocument();
    await userEvent.click(within(alert).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith(1_700_000_000_003);
    });
  });
});

describe("note type detail", () => {
  it("renames a field and saves without a full-sync warning", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    await userEvent.clear(field);
    await userEvent.type(field, "Question");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    const saved = savedArg(update);
    expect(saved.fields.map((f) => f.name)).toEqual(["Question", "Back"]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks for a full sync when fields are reordered, and lets the user cancel", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Move Back up" }));
    expect(screen.getByText("Requires a full sync")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alertdialog");
    expect(within(alert).getByText(/requires a full sync/)).toBeInTheDocument();
    await userEvent.click(within(alert).getByRole("button", { name: "Cancel" }));
    expect(update).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Save and Require Full Sync",
      }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Back", "Front"]);
  });

  it("warns how many cards a template deletion removes", async () => {
    const api = withApi({
      notetypesCardRemovals: () => Promise.resolve({ status: "ok", data: 12 }),
    });
    renderThemed(<NotetypesManager api={api} initialId={1_700_000_000_002} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete card type Card 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/12 cards will be deleted/)).toBeInTheDocument();
  });

  it("validates field names", async () => {
    renderThemed(<NotetypesManager />);
    const field = await screen.findByRole("textbox", { name: "Field name: Back" });
    await userEvent.clear(field);
    await userEvent.type(field, "front");
    expect(screen.getByText("That name is already used.")).toBeInTheDocument();
  });

  it("adds a field and changes the sort field", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add Field" }));
    expect(screen.getByRole("textbox", { name: "Field name: Field" })).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("switch", { name: "Sort by this field in the Browser" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Save and Require Full Sync",
      }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    const saved = savedArg(update);
    expect(saved.fields).toHaveLength(3);
    expect(saved.config.sortFieldIdx).toBe(2);
  });

  it("shows the card template editor, lint banner and sandboxed preview", async () => {
    renderThemed(<NotetypesManager />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    expect(
      await screen.findByRole("textbox", { name: "Front Template of Card 1" }, { timeout: 5000 }),
    ).toBeInTheDocument();
    const frame = await screen.findByTitle("Preview");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(screen.getByRole("radiogroup", { name: "Preview theme" })).toBeInTheDocument();
  });

  it("keeps the cloze note type to one card type", async () => {
    renderThemed(<NotetypesManager initialId={1_700_000_000_003} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    expect(
      await screen.findByText("Cloze note types have a single card type."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Card Type" })).not.toBeInTheDocument();
  });

  it("edits LaTeX options", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Options" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Footer" }), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).config.latexPost.endsWith("x")).toBe(true);
  });

  it("reports a failed save", async () => {
    const api = withApi({
      notetypesUpdate: () => Promise.resolve({ status: "error", error: ERR }),
    });
    renderThemed(<NotetypesManager api={api} />);
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    await userEvent.type(field, "2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Couldn’t save the note type")).toBeInTheDocument();
  });
});
