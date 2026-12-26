/** QUIT-KEEPS: what is typed in Add survives an end of the app that asks nobody. */
import { clearMocks } from "@tauri-apps/api/mocks";
import type { Editor } from "@tiptap/core";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type AddDraft, commands, type Notetype } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { FREE } from "../../ipc/invoke";
import { nextCollection } from "../../ipc/collection-epoch";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { AddWindow } from "./AddWindow";
import type { AddApi } from "./api";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => {
  installMockIpc("?dataset=typical");
  win = fakeWindow();
});
afterEach(clearMocks);

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });

/** The draft files of the profiles, by the opening that is theirs, as the shell keeps them. */
interface Files {
  opening: number;
  drafts: Map<number, AddDraft>;
  calls: string[];
  api: Pick<AddApi, "notesDraftLoad" | "notesDraftSave" | "notesDraftClear">;
}
function files(): Files {
  const f: Files = {
    opening: 1,
    drafts: new Map(),
    calls: [],
    api: {
      notesDraftLoad: () => {
        f.calls.push("load");
        const draft = f.drafts.get(f.opening) ?? null;
        if (draft) f.drafts.set(f.opening, { ...draft, restoring: true });
        return ok({ opening: f.opening, draft });
      },
      notesDraftSave: (n, draft) => {
        f.calls.push("save");
        f.drafts.set(n, draft);
        return ok(null);
      },
      notesDraftClear: (n) => {
        f.calls.push("clear");
        f.drafts.delete(n);
        return ok(null);
      },
    },
  };
  return f;
}

const openAdd = (f: Files, over: Partial<AddApi> = {}) =>
  renderThemed(<AddWindow api={{ ...commands, ...f.api, ...over }} />);
const field = (name: string) =>
  screen.findByRole<HTMLElement & { editor?: Editor }>("textbox", { name }, { timeout: 10_000 });
async function type(name: string, text: string) {
  const { editor } = await field(name);
  await act(async () => {
    editor?.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
}
const saved = (f: Files, text: string) =>
  waitFor(
    () => {
      expect(f.drafts.get(f.opening)?.fields).toContain(text);
      expect(f.drafts.get(f.opening)?.restoring).toBe(false);
    },
    { timeout: 5_000 },
  );
const pick = async (box: string, name: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: box }));
  await userEvent.click(await screen.findByRole("option", { name }));
};
const add = async () => {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
};
const basic = async (): Promise<Notetype> => {
  const names = await commands.notetypesNames();
  const id = names.status === "ok" ? names.data.find((n) => n.name === "Basic")?.id : undefined;
  const nt = await commands.notetypesGet(id ?? 0);
  if (nt.status !== "ok" || !nt.data) throw new Error("no Basic");
  return nt.data;
};
const draftOf = (nt: Notetype, over: Partial<AddDraft> = {}): AddDraft => ({
  notetypeId: nt.id,
  notetypeName: nt.name,
  fieldNames: ["Front", "Back"],
  fields: ["la casa", "the house"],
  tags: ["verbs"],
  deckId: 1,
  restoring: false,
  ...over,
});
const suspectQuestion = () => screen.findByRole("alertdialog", { name: "Open your unsaved note?" });

describe("an Add that ended without asking", { timeout: 30_000 }, () => {
  it("comes back with its fields, tags, deck and note type", async () => {
    const f = files();
    const first = openAdd(f);
    await field("Front");
    const deck = (await commands.decksGetAll().then((r) => (r.status === "ok" ? r.data : []))).find(
      (d) => d.id !== 1 && "normal" in d.kind,
    );
    await pick("Deck", deck?.name ?? "");
    await userEvent.type(screen.getByRole("combobox", { name: "Tags" }), "verbs{Enter}");
    await type("Front", "la casa");
    await type("Back", "the house");
    await saved(f, "the house");
    first.unmount();

    openAdd(f);
    expect(await field("Front")).toHaveTextContent("la casa");
    expect(await field("Back")).toHaveTextContent("the house");
    expect(document.querySelector('[data-token="verbs"]')).not.toBeNull();
    expect(screen.getByRole("combobox", { name: "Deck" })).toHaveValue(deck?.name);
    // On screen and saved again: the next Add needn't ask.
    await saved(f, "the house");
  });

  it("an Add for another profile neither shows nor touches it", async () => {
    const f = files();
    const first = openAdd(f);
    await type("Front", "la casa");
    await saved(f, "la casa");
    first.unmount();
    f.opening = 2;
    openAdd(f);
    expect(await field("Front")).toHaveTextContent("");
    await type("Front", "el perro");
    await saved(f, "el perro");
    expect(f.drafts.get(1)?.fields).toEqual(["la casa", ""]);
  });

  it("a page left from the profile before sends its draft to that one", async () => {
    const f = files();
    openAdd(f);
    await field("Front");
    f.opening = 2;
    await type("Front", "late");
    await waitFor(() => {
      expect(f.drafts.get(1)?.fields).toEqual(["late", ""]);
    });
    expect(f.drafts.has(2)).toBe(false);
  });

  it("the note is added first, then its draft goes", async () => {
    const f = files();
    openAdd(f, {
      notesAdd: (...args) => {
        f.calls.push("add");
        return commands.notesAdd(...args);
      },
    });
    await type("Front", "un gato");
    await saved(f, "un gato");
    await add();
    await waitFor(() => {
      expect(f.drafts.size).toBe(0);
    });
    expect(f.calls.indexOf("add")).toBeLessThan(f.calls.lastIndexOf("clear"));
    expect(f.calls.lastIndexOf("save")).toBeLessThan(f.calls.lastIndexOf("clear"));
  });

  it.each([true, false])(
    "keeps only what was typed during the add (the next note loads: %s)",
    async (loads) => {
      const f = files();
      const saves: string[][] = [];
      let finish = (): void => undefined;
      const gate = new Promise<void>((resolve) => (finish = resolve));
      let blank = commands.notesNew;
      openAdd(f, {
        notesNew: (...args) => blank(...args),
        notesAdd: async (...args) => {
          await gate;
          return commands.notesAdd(...args);
        },
        notesDraftSave: (n, draft) => {
          saves.push(draft.fields);
          return f.api.notesDraftSave(n, draft);
        },
      });
      await type("Front", "un gato");
      await saved(f, "un gato");
      if (!loads)
        blank = () => Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } });
      await add();
      await type("Back", "a dog");
      saves.length = 0;
      act(finish);
      await waitFor(() => {
        expect(f.calls).toContain("clear");
      });
      await saved(f, "a dog");
      expect(saves[0]).toEqual(["", "a dog"]);
    },
  );

  it("the draft of an added note goes also when the next note can't be read", async () => {
    const f = files();
    let blank = commands.notesNew;
    openAdd(f, { notesNew: (...args) => blank(...args) });
    await type("Front", "un gato");
    await saved(f, "un gato");
    blank = () => Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } });
    await add();
    await screen.findByText("The Add window couldn’t load your note types and decks.");
    expect(f.drafts.size).toBe(0);
  });

  it("sends nothing more once the window is on another collection", async () => {
    const f = files();
    openAdd(f);
    await type("Front", "late");
    act(nextCollection);
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(f.calls).toEqual(["load"]);
  });

  it.each([
    ["an error", { kind: "Db", message: "x" }],
    ["changed fields", { kind: "Conflict", message: "x" }],
    [
      "another collection",
      { kind: "Conflict", message: "x", details: { reason: "anotherCollection" } },
    ],
  ] as const)("a note that could not be added keeps its draft: %s", async (_, error) => {
    const f = files();
    openAdd(f, { notesAdd: () => Promise.resolve({ status: "error", error }) });
    await type("Front", "un gato");
    await saved(f, "un gato");
    await add();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    expect(f.drafts.get(1)?.fields).toEqual(["un gato", ""]);
    expect(f.calls).not.toContain("clear");
  });

  it("goes when everything typed is deleted", async () => {
    const f = files();
    openAdd(f);
    await type("Front", "un gato");
    await saved(f, "un gato");
    const { editor } = await field("Front");
    act(() => {
      editor?.commands.clearContent(true);
    });
    await waitFor(() => {
      expect(f.drafts.size).toBe(0);
    });
  });

  it("Keep Editing keeps it; Discard Changes removes it before the window closes", async () => {
    const f = files();
    let removed = (): void => undefined;
    const gate = new Promise<void>((resolve) => (removed = resolve));
    openAdd(f, {
      notesDraftClear: async (n) => {
        await gate;
        return f.api.notesDraftClear(n);
      },
    });
    await type("Front", "un gato");
    await saved(f, "un gato");
    const answer = async (name: string) => {
      act(() => {
        win.requestClose();
      });
      const question = await screen.findByRole("alertdialog", { name: "Discard your changes?" });
      await userEvent.click(within(question).getByRole("button", { name }));
    };
    await answer("Keep Editing");
    expect(f.drafts.size).toBe(1);
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    await answer("Discard Changes");
    expect(win.closed).toBe(false);
    act(removed);
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(f.drafts.size).toBe(0);
  });

  it("text whose note type changed or is gone is shown, all of it", async () => {
    const nt = await basic();
    for (const over of [
      { fieldNames: ["Word", "Meaning", "Example"], fields: ["la casa", "the house", "mi casa"] },
      { notetypeId: 999, notetypeName: "Gone", fieldNames: ["Word", "Meaning"] },
      { notetypeName: "Another one now", fieldNames: ["Word", "Meaning"] },
    ]) {
      const f = files();
      const draft = draftOf(nt, over);
      f.drafts.set(1, draft);
      const page = openAdd(f);
      await screen.findByText("la casa", {}, { timeout: 10_000 });
      const shown = screen.getAllByRole("textbox").map((b) => b.textContent);
      for (const text of draft.fields) expect(shown.join("|")).toContain(text);
      page.unmount();
    }
  });

  it("opens empty when the draft can't be read", async () => {
    const f = files();
    openAdd(f, { notesDraftLoad: () => Promise.reject(new Error("x")) });
    expect(await field("Front")).toHaveTextContent("");
    await type("Front", "un gato");
    expect(screen.getByText("un gato")).toBeInTheDocument();
  });

  it.each(["Open Note", "Discard Note"])(
    "asks about a draft whose restore never ended: %s",
    async (answer) => {
      const f = files();
      f.drafts.set(1, draftOf(await basic(), { restoring: true }));
      openAdd(f);
      const question = await suspectQuestion();
      expect(screen.queryByText("la casa")).toBeNull();
      // Not answered: the file stays, and still says so.
      await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
      expect(f.drafts.get(1)?.restoring).toBe(true);
      expect(f.calls).toEqual(["load"]);
      await userEvent.click(within(question).getByRole("button", { name: answer }));
      if (answer === "Open Note") {
        await screen.findByText("la casa");
        await saved(f, "la casa");
        expect(f.calls).not.toContain("clear");
      } else {
        await waitFor(() => {
          expect(f.drafts.size).toBe(0);
        });
        expect(await field("Front")).toHaveTextContent("");
      }
    },
  );

  it("its commands are never sent for a collection that is gone", () => {
    for (const name of ["load", "save", "clear"])
      expect(FREE.has(`notes_draft_${name}`)).toBe(false);
  });
});
