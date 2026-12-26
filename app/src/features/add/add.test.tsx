import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { askedMailLink, setMailLinksAllowed } from "../../card-frame/mail-link";
import { connectKeyPort, forgeWindowLink, recordOpenedLinks } from "../../card-frame/test-key-port";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { setLocale } from "../../i18n";
import { commands, type Note, type Notetype } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { untrustedFields } from "../editor/engine/__fixtures__/display-corpus";
import { AddWindow, previewOrdinals } from "./AddWindow";
import { type AddApi, STICKY_KEY, type StickyMemory, carryOver, pickDeck, plainLabel } from "./api";

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});

let store: MockStore;

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  // The queue is shared: a toast of one test must not show, or hold one back, in the next.
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const withApi = (over: Partial<AddApi>): AddApi => ({ ...commands, ...over });

function renderAdd(props: Parameters<typeof AddWindow>[0] = {}) {
  return renderThemed(
    <>
      <AddWindow {...props} />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>,
  );
}

/** How long the first load (note types, decks, the note's fields) may take under the parallel gate run. */
const FIRST_LOAD_MS = 10_000;
/** How long the self-focus after mount may take: one animation frame, which load can stretch. */
const SLOW_FRAME_MS = 5_000;
/** How long an add may take to start the next note (notetypes_get + notes_new, then a re-render). */
const NEXT_NOTE_MS = 10_000;

/** A field's editable box; the first load can be slow under the parallel gate run. */
function findField(name: string) {
  return screen.findByRole("textbox", { name }, { timeout: FIRST_LOAD_MS });
}

/**
 * Replaces a rich-text field's content as typing would (jsdom can't drive contenteditable input):
 * through the editor TipTap attaches to its DOM node, so onChange fires as for a user.
 */
async function typeInto(name: string, text: string) {
  const box = await findField(name);
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error(`no editor for ${name}`);
  await act(async () => {
    editor.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
  // TipTap moves DOM focus one animation frame later; a shortcut pressed before then is lost.
  await focusLanded(box);
}

/**
 * Waits until the browser focus is in `box`. Field editors focus themselves one animation frame
 * after mount or a `focus()` command (TipTap's delayed focus), and a key pressed before that goes
 * to <body>, outside the window's ⌘↩/⌘P handler (FLAKE-VITEST-LOAD).
 */
async function focusLanded(box: HTMLElement) {
  await waitFor(
    () => {
      expect(box).toHaveFocus();
    },
    { timeout: SLOW_FRAME_MS },
  );
}

describe("helpers", () => {
  it("picks the remembered deck only when add-to-current is off", () => {
    const decks = [{ id: 1 }, { id: 2 }, { id: 3 }] as never;
    const base = {
      notetypes: [],
      decks,
      tags: [],
      addToCurrent: true,
      curDeck: 2,
      curNotetype: null,
      lastDecks: { "7": 3 },
      stickyMemory: {},
    };
    expect(pickDeck(base, 7)).toBe(2);
    expect(pickDeck({ ...base, addToCurrent: false }, 7)).toBe(3);
    expect(pickDeck({ ...base, addToCurrent: false }, 8)).toBe(2);
    expect(pickDeck({ ...base, curDeck: 99 }, 8)).toBe(1);
    // A filtered or missing current deck: Default, wherever it is in the list, else none.
    const named = [
      { id: 5, name: "Anatomy" },
      { id: 1, name: "Default" },
    ] as never;
    expect(pickDeck({ ...base, decks: named, curDeck: 99 }, 8)).toBe(1);
    expect(pickDeck({ ...base, decks: [{ id: 5 }] as never, curDeck: 99 }, 8)).toBeNull();
  });

  it("labels history entries without HTML", () => {
    expect(plainLabel("<b>el&nbsp;perro</b><br>x")).toBe("el perro x");
    expect(plainLabel("a".repeat(80)).length).toBe(60);
  });

  it("counts preview cards per template or per cloze number", () => {
    const basic = { config: { kind: "normal" }, templates: [{}, {}] } as unknown as Notetype;
    const cloze = { config: { kind: "cloze" }, templates: [{}] } as unknown as Notetype;
    const note = (fields: string[]) => ({ fields }) as Note;
    expect(previewOrdinals(basic, note(["a"]))).toEqual([0, 1]);
    expect(previewOrdinals(cloze, note(["{{c2::a}} {{c1::b}} {{c2::c}}", ""]))).toEqual([0, 1]);
    expect(previewOrdinals(cloze, note(["none"]))).toEqual([]);
  });
});

describe("Add window", { timeout: 30_000 }, () => {
  it("loads note type, deck and the note type's fields", async () => {
    renderAdd();
    expect(await findField("Front")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Back" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  it("adds through notes_add, toasts with Edit, keeps sticky fields and records history", async () => {
    const notesAdd = vi.fn(commands.notesAdd);
    const onEdit = vi.fn();
    renderAdd({ api: withApi({ notesAdd }), onEdit });
    await findField("Front");
    await userEvent.click(screen.getByRole("button", { name: "Keep Back after adding" }));
    await typeInto("Front", "la casa");
    await typeInto("Back", "the house");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(notesAdd).toHaveBeenCalledWith(
        expect.objectContaining({ fields: ["la casa", "the house"] }),
        expect.any(Number),
        ["Front", "Back"],
      );
    });
    // Toast with Edit opens the new note. The toast shows only once the add has started the next
    // note (two more IPC round trips and a re-render of every field), which under a loaded gate run
    // can take longer than the default second.
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit" }, { timeout: NEXT_NOTE_MS }),
    );
    expect(onEdit).toHaveBeenCalledWith(expect.any(Number));
    // Sticky Back kept, Front cleared.
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Front" }).textContent).toBe("");
    });
    expect(screen.getByRole("textbox", { name: "Back" }).textContent).toBe("the house");
    // History lists the note.
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByRole("menuitem", { name: "la casa" })).toBeInTheDocument();
  });

  it("keeps pinned fields and their values across restarts (A-Q25)", async () => {
    const configSetJson = vi.fn(commands.configSetJson);
    const first = renderAdd({ api: withApi({ configSetJson }) });
    await findField("Front");
    await userEvent.click(screen.getByRole("button", { name: "Keep Back after adding" }));
    await waitFor(() => {
      expect(configSetJson).toHaveBeenCalledWith("athenaAddSticky", expect.anything(), false);
    });
    await typeInto("Front", "la casa");
    await typeInto("Back", "the house");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Front" }).textContent).toBe("");
    });
    first.unmount();
    renderAdd();
    await findField("Back");
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Back" }).textContent).toBe("the house");
    });
    expect(screen.getByRole("button", { name: "Keep Back after adding" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  describe("Undo of an add with a pinned field (UNDO-RIGHT)", () => {
    const pins = () => {
      const all = store.config.get(STICKY_KEY) as Record<string, StickyMemory> | undefined;
      return all?.["1700000000001"];
    };
    async function fillWithBackPinned() {
      await findField("Front");
      await userEvent.click(screen.getByRole("button", { name: "Keep Back after adding" }));
      await waitFor(() => {
        expect(pins()?.sticky).toEqual([false, true]);
      });
      await typeInto("Front", "la casa");
      await typeInto("Back", "the house");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
      });
    }

    it("removes the note and keeps the pins", async () => {
      renderAdd();
      await fillWithBackPinned();
      const before = store.notes.length;
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() => {
        expect(store.redo).toHaveLength(1);
      });
      expect(store.notes.slice(before).map((n) => n.fields)).toEqual([]);
      expect(pins()).toMatchObject({ sticky: [false, true], values: ["", "the house"] });
    });

    it.each(["error", "throw"])(
      "a failed add leaves the saved pins as they were (%s)",
      async (how) => {
        renderAdd({
          api: withApi({
            notesAdd: () =>
              how === "throw"
                ? Promise.reject(new Error("x"))
                : Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
          }),
        });
        await fillWithBackPinned();
        const before = structuredClone(pins());
        await commands.decksAdd("A");
        await commands.decksAdd("B");
        await commands.collectionUndo(null, null);
        await userEvent.click(screen.getByRole("button", { name: "Add" }));
        await screen.findAllByText(/couldn’t be added/);
        expect(pins()).toEqual(before);
        expect([store.undo, store.redo]).toEqual([["addDeck"], ["addDeck"]]);
      },
    );

    it("a pin changed while a failing add is on its way stays changed", async () => {
      let refuse = (): void => undefined;
      renderAdd({
        api: withApi({
          notesAdd: () =>
            new Promise((resolve) => {
              refuse = () => {
                resolve({ status: "error", error: { kind: "Db", message: "x" } });
              };
            }),
        }),
      });
      await fillWithBackPinned();
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      await userEvent.click(screen.getByRole("button", { name: "Keep Front after adding" }));
      await act(async () => {
        refuse();
        await Promise.resolve();
      });
      await screen.findAllByText(/couldn’t be added/);
      expect(pins()?.sticky).toEqual([true, true]);
    });

    it("the note is still added when the pins can't be saved", async () => {
      renderAdd({ api: withApi({ configSetJson: () => Promise.reject(new Error("x")) }) });
      await typeInto("Front", "la casa");
      const before = store.notes.length;
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
      });
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      expect((await screen.findAllByText("Added")).length).toBeGreaterThan(0);
      expect(store.notes).toHaveLength(before + 1);
    });
  });

  it("warns about duplicates with Show Duplicates", async () => {
    const onShowDuplicates = vi.fn();
    renderAdd({ onShowDuplicates });
    await typeInto("Front", "el perro");
    expect(
      await screen.findByText("A note with this first field already exists."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show Duplicates" }));
    expect(onShowDuplicates).toHaveBeenCalledWith(expect.stringMatching(/^"dupe:\d+,el perro"$/));
  });

  it("shows the preview with ⌘P, one card per template", async () => {
    renderAdd();
    await typeInto("Front", "hola");
    await userEvent.keyboard("{Control>}p{/Control}");
    const panel = await screen.findByRole("complementary", { name: "Preview" });
    expect(within(panel).getByText("This note will create 1 card")).toBeInTheDocument();
    expect(await within(panel).findByTitle("Preview of Card 1")).toBeInTheDocument();
  });

  it("names the cards of a cloze note from the messages (G36)", async () => {
    const shown = async (names: string[]) => {
      const view = renderAdd();
      await findField("Front");
      await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
      await userEvent.click(await screen.findByRole("option", { name: "Cloze" }));
      await typeInto("Text", "{{c1::uno}} {{c2::dos}}");
      await userEvent.keyboard("{Control>}p{/Control}");
      for (const name of names)
        expect(await screen.findByRole("radio", { name })).toBeInTheDocument();
      view.unmount();
    };
    await shown(["Cloze 1", "Cloze 2"]);
    setLocale("xx", { "add.previewCloze": "Gap {n}" });
    try {
      await shown(["Gap 1", "Gap 2"]);
    } finally {
      setLocale("en");
    }
  });

  // Core skips a card with an empty front ("Basic (optional reversed card)" without Add Reverse).
  it("counts and shows only the cards core will make (GAP-SCREENS G30)", async () => {
    // Card 2 needs Back, as core's `empty` says for a render without filled-in blanks.
    const renderNotePreview: AddApi["renderNotePreview"] = async (note, ord, options) => {
      const r = await commands.renderNotePreview(note, ord, options);
      const blank = ord === 1 && note.fields[1] === "" && !options.fillEmpty;
      return r.status === "ok" && blank ? { ...r, data: { ...r.data, empty: "emptyFront" } } : r;
    };
    renderAdd({ api: withApi({ renderNotePreview }) });
    await findField("Front");
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Basic (and reversed card)" }));
    await typeInto("Front", "hola");
    await userEvent.keyboard("{Control>}p{/Control}");
    const panel = await screen.findByRole("complementary", { name: "Preview" });
    expect(await within(panel).findByText("This note will create 1 card")).toBeInTheDocument();
    expect(within(panel).queryByRole("radio", { name: "Card 2" })).toBeNull();
    await typeInto("Back", "hello");
    expect(await within(panel).findByText("This note will create 2 cards")).toBeInTheDocument();
    expect(within(panel).getByRole("radio", { name: "Card 2" })).toBeInTheDocument();
  });

  // MATHJAX: a new frame loads the 2.3 MB MathJax file again when the note has a formula.
  it("keeps one preview frame while the note is typed, and renders each change in it", async () => {
    const render = vi.fn(commands.renderNotePreview);
    renderAdd({ api: withApi({ renderNotePreview: render }) });
    await typeInto("Front", "hola");
    await userEvent.keyboard("{Control>}p{/Control}");
    const panel = await screen.findByRole("complementary", { name: "Preview" });
    const frame = await within(panel).findByTitle("Preview of Card 1");
    for (const text of ["h", "he", "hel"]) {
      await typeInto("Back", text);
      expect(within(panel).getByTitle("Preview of Card 1")).toBe(frame);
    }
    await waitFor(() => {
      expect(render.mock.lastCall?.[0].fields).toEqual(["hola", "hel"]);
    });
    expect(within(panel).getByTitle("Preview of Card 1")).toBe(frame);
  });

  // G2: a template's script stays alive as long as its frame.
  it("another note type gets a new preview frame", async () => {
    renderAdd();
    await typeInto("Front", "hola");
    await userEvent.keyboard("{Control>}p{/Control}");
    const panel = await screen.findByRole("complementary", { name: "Preview" });
    const frame = await within(panel).findByTitle("Preview of Card 1");
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Basic (and reversed card)" }));
    await waitFor(() => {
      expect(frame).not.toBeInTheDocument();
    });
    expect(await within(panel).findByTitle("Preview of Card 1")).toBeInTheDocument();
  });

  it("a preview that fails after one that worked shows the error, not the old card", async () => {
    let fail = false;
    renderAdd({
      api: withApi({
        renderNotePreview: (...args) =>
          fail
            ? Promise.resolve({ status: "error", error: { kind: "Internal", message: "x" } })
            : commands.renderNotePreview(...args),
      }),
    });
    await typeInto("Front", "hola");
    await userEvent.keyboard("{Control>}p{/Control}");
    const panel = await screen.findByRole("complementary", { name: "Preview" });
    await within(panel).findByTitle("Preview of Card 1");
    fail = true;
    await typeInto("Back", "h");
    expect(await within(panel).findByRole("alert")).toBeInTheDocument();
    expect(within(panel).queryByTitle("Preview of Card 1")).toBeNull();
    fail = false;
    await typeInto("Back", "he");
    expect(await within(panel).findByTitle("Preview of Card 1")).toBeInTheDocument();
  });

  it("switching to Cloze explains a missing cloze", async () => {
    renderAdd();
    const front = await findField("Front");
    // The editor focuses itself on mount, which closes any popup opened before it lands. Opening
    // the list first made this flaky on slow runners (the popup closed straight after the click).
    await focusLanded(front);
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Cloze" }));
    await typeInto("Text", "no cloze here");
    expect(await screen.findByText(/needs at least one cloze deletion/)).toBeInTheDocument();
  });

  it("switching to Cloze keeps the typed text (ADD-SWITCH-KEEPS-TEXT)", async () => {
    renderAdd();
    await typeInto("Front", "la casa");
    await typeInto("Back", "the house");
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Cloze" }));
    expect((await findField("Text")).textContent).toBe("la casa");
    expect((await findField("Back Extra")).textContent).toBe("the house");
  });

  it("switching the note type keeps a half-typed tag (ADD-SWITCH-KEEPS-TEXT)", async () => {
    renderAdd();
    await focusLanded(await findField("Front"));
    await userEvent.type(screen.getByRole("combobox", { name: "Tags" }), "viaje");
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Cloze" }));
    await findField("Text");
    expect(screen.getByRole("button", { name: /\bviaje$/ })).toBeInTheDocument();
  });

  it("picking the note type that is already chosen changes nothing (ADD-SWITCH-KEEPS-TEXT)", async () => {
    const notesNew = vi.fn(commands.notesNew);
    renderAdd({ api: withApi({ notesNew }) });
    await typeInto("Front", "la casa");
    await typeInto("Back", "the house");
    const started = notesNew.mock.calls.length;
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Basic" }));
    // A restart would have asked for a blank note by now; let its answer land before looking.
    await act(async () => {
      await Promise.all(notesNew.mock.results.map((r) => r.value as Promise<unknown>));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect((await findField("Front")).textContent).toBe("la casa");
    expect((await findField("Back")).textContent).toBe("the house");
    expect(notesNew).toHaveBeenCalledTimes(started);
  });

  it("explains a failed add and keeps the fields", async () => {
    renderAdd({
      api: withApi({
        notesAdd: () =>
          Promise.resolve({
            status: "error" as const,
            error: { kind: "Db" as const, message: "x" },
          }),
      }),
    });
    await typeInto("Front", "keep me");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect((await screen.findAllByText(/couldn’t be added/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("textbox", { name: "Front" }).textContent).toBe("keep me");
  });

  it("shows an error with retry when note types can't load", async () => {
    let calls = 0;
    renderAdd({
      api: withApi({
        notetypesNames: () =>
          ++calls === 1
            ? Promise.resolve({
                status: "error" as const,
                error: { kind: "Db" as const, message: "x" },
              })
            : commands.notetypesNames(),
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    expect(await findField("Front")).toBeInTheDocument();
  });

  it("shows a pinned value's links and names inert, and adds it exactly as stored (SEC-S03)", async () => {
    const names = await commands.notetypesNames();
    if (names.status !== "ok") throw new Error("no note types");
    const [link, , named] = untrustedFields(["createElement"]);
    const pinned = `${link?.html ?? ""}${named?.html ?? ""}`;
    const memory = Object.fromEntries(
      names.data.map((nt) => [
        String(nt.id),
        { names: ["Front", "Back"], sticky: [false, true], values: ["", pinned] },
      ]),
    );
    const notesAdd = vi.fn(commands.notesAdd);
    const configGetJson = vi.fn((key: string) =>
      key === STICKY_KEY
        ? Promise.resolve({ status: "ok" as const, data: memory })
        : commands.configGetJson(key),
    );
    renderAdd({ api: withApi({ notesAdd, configGetJson }) });
    const back = await findField("Back");
    await waitFor(() => {
      expect(back.textContent).toContain("Open");
    });
    expect(back.querySelectorAll("[href], [target], [name], [id], [tabindex]")).toHaveLength(0);
    expect(typeof Reflect.get(document, "createElement")).toBe("function");
    await typeInto("Front", "la casa");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(notesAdd).toHaveBeenCalledWith(
        expect.objectContaining({ fields: ["la casa", pinned] }),
        expect.any(Number),
        ["Front", "Back"],
      );
    });
  });

  it("every accessible name contains the visible text of its control", async () => {
    renderAdd();
    await findField("Front");
    const containing = (t: string) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    for (const role of ["button", "combobox"] as const) {
      for (const el of screen.queryAllByRole(role)) {
        const visible = el.textContent.trim();
        if (visible !== "") expect(el).toHaveAccessibleName(containing(visible));
      }
    }
  });
});

describe("Add look (AW-WORK-c2, DESIGN_SYSTEM §5.4, §2.2, §2.3)", { timeout: 30_000 }, () => {
  const OLD_TYPE =
    /(^|\s)(text-(body|callout|footnote|headline|subheadline|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
  const classes = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);
  /** Every element, the field editor included (AW-WORK-c1 moved it to the new look too). */
  const ownElements = (root: ParentNode) => {
    // The field editor rendered, so the check covers it.
    expect(screen.getByRole("group", { name: "Fields" })).toBeInTheDocument();
    return [...root.querySelectorAll("[class]")];
  };

  it("uses no old type token, in the window, the warning and the preview", async () => {
    const { container } = renderAdd({ onShowDuplicates: vi.fn() });
    await typeInto("Front", "el perro");
    await screen.findByText("A note with this first field already exists.");
    await userEvent.keyboard("{Control>}p{/Control}");
    await screen.findByRole("complementary", { name: "Preview" });
    const old = ownElements(container)
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => OLD_TYPE.test(c));
    expect(old).toEqual([]);
  });

  it("has exactly one primary pill, Add", async () => {
    renderAdd();
    await findField("Front");
    const primary = document.querySelectorAll('[data-variant="primary"]');
    expect(primary).toHaveLength(1);
    expect(primary[0]).toHaveTextContent("Add");
  });

  it("draws no outlined box: hairlines mark bands and panes only", async () => {
    const { container } = renderAdd({ onShowDuplicates: vi.fn() });
    await typeInto("Front", "el perro");
    await screen.findByText("A note with this first field already exists.");
    await userEvent.keyboard("{Control>}p{/Control}");
    await screen.findByRole("complementary", { name: "Preview" });
    // A separator-coloured outline all round is a box; a text field's control-border outline stays (§2.3).
    const boxed = ownElements(container).filter((el) => {
      const c = classes(el);
      const outline = c.includes("border") || c.some((k) => /^ring(-\d+)?$/.test(k));
      return outline && (c.includes("border-separator") || c.includes("ring-separator"));
    });
    expect(boxed.map((el) => el.getAttribute("class"))).toEqual([]);
    expect(container.querySelector(".max-w-3xl")).toBeNull();
  });
});

type Rendered = Awaited<ReturnType<typeof commands.renderNotePreview>>;

describe("preview of blank fields (CARDSTAB-PREVIEW-FILL)", { timeout: 30_000 }, () => {
  it("asks core to fill blank fields, so a blank Front shows (Front), not a blank card", async () => {
    const render = vi.fn(commands.renderNotePreview);
    renderAdd({ api: withApi({ renderNotePreview: render }) });
    const front = await findField("Front");
    // Without this the ⌘P below could reach <body> and the preview never opened (failed in CI at
    // 1091 ms; a longer find timeout does not help, the key press is lost).
    await focusLanded(front);
    await userEvent.keyboard("{Control>}p{/Control}");
    const panel = await screen.findByRole("complementary", { name: "Preview" });
    expect(await within(panel).findByTitle("Preview of Card 1")).toBeInTheDocument();
    await waitFor(() => {
      expect(render).toHaveBeenCalled();
    });
    for (const [, , options] of render.mock.calls) expect(options.fillEmpty).toBe(true);
    const r = (await render.mock.results[0]?.value) as Rendered | undefined;
    expect(r?.status === "ok" && r.data.questionHtml).toContain("(Front)");
  });
});

// NOTE-ADD-LAYOUT-GUARD: the note type's fields can change (note type editor, sync) while a note
// is being typed. Core refuses the add; the window shows the new fields with the text carried over.
describe("carryOver", () => {
  interface Slot {
    name: string;
    id?: string;
    pin?: boolean;
    value?: string;
  }
  const slot = (f: Slot | string) => {
    const x = typeof f === "string" ? { name: f } : f;
    return { name: x.name, id: x.id ?? null, sticky: x.pin ?? false, value: x.value ?? "" };
  };
  const carry = (from: Slot[], to: (Slot | string)[], sameType = true) =>
    carryOver(from.map(slot), to.map(slot), sameType);
  const A = { name: "A", value: "a" };
  const B = { name: "B", value: "b" };
  const C = { name: "C", value: "c" };

  it("moves text and pins by field name", () => {
    expect(carry([A, { ...B, pin: true }], ["B", "A"])).toEqual({
      values: ["b", "a"],
      sticky: [true, false],
      source: [1, 0],
    });
  });

  it("two renames around an empty field: by position when there are no ids", () => {
    const from = [
      { name: "Front", value: "f" },
      { name: "Hint", pin: true },
      { name: "Back", value: "b" },
    ];
    expect(carry(from, ["Front", "Clue", "Answer"])).toEqual({
      values: ["f", "", "b"],
      sticky: [false, true, false],
      source: [0, 1, 2],
    });
  });

  it("a reorder and renames: by id, before names and positions", () => {
    const from = [
      { name: "Front", id: "1", value: "f" },
      { name: "Hint", id: "2" },
      { name: "Back", id: "3", value: "b" },
    ];
    const to = [
      { name: "Answer", id: "3" },
      { name: "Front", id: "2" },
      { name: "Question", id: "1" },
    ];
    expect(carry(from, to)).toMatchObject({ values: ["b", "", "f"], source: [2, 1, 0] });
  });

  it("a field id on one side only falls back to the name", () => {
    expect(carry([{ ...A, id: "1" }, B], ["B", "A"]).values).toEqual(["b", "a"]);
  });

  it("does not match by position when the field count changed", () => {
    expect(carry([{ name: "Hint" }, B], ["X", "Y", "Z"]).values).toEqual(["b", "", ""]);
  });

  it("between note types matches by name only, then fills in order", () => {
    const from = [{ name: "Hint", id: "1" }, { ...B, id: "2" }, C];
    expect(carry(from, ["X", { name: "C", id: "1" }, { name: "Z", id: "2" }], false)).toEqual({
      values: ["b", "c", ""],
      sticky: [false, false, false],
      source: [1, 2, undefined],
    });
  });

  it("does not put unmatched text in a matched field, even an empty one, while a new one is free", () => {
    expect(carry([A, { name: "Back" }], ["Back", "X"]).values).toEqual(["", "a"]);
  });

  it("appends what is left to the last field, once, on its own lines", () => {
    expect(carry([A, B, C], ["A"]).values).toEqual(["a<br>b<br>c"]);
    expect(carry([A, { name: "B" }, C], ["X", "B"]).values).toEqual(["a", "c"]);
  });

  it("appends what is left to the last unpinned field", () => {
    expect(carry([A, { ...B, pin: true }, C], ["A", "B"])).toMatchObject({
      values: ["a<br>c", "b"],
      sticky: [false, true],
    });
  });

  it("with every field pinned, appends to the last one and clears its pin", () => {
    const pinned = [A, B].map((f) => ({ ...f, pin: true }));
    expect(carry([...pinned, C], ["A", "B"])).toMatchObject({
      values: ["a", "b<br>c"],
      sticky: [true, false],
    });
  });

  it("keeps a new field's own pin setting when nothing moves into it", () => {
    expect(
      carry(
        [A],
        [
          { name: "A", pin: true },
          { name: "New", pin: true },
        ],
      ),
    ).toMatchObject({ values: ["a", ""], sticky: [false, true] });
  });
});

describe("a note type changed while adding (NOTE-ADD-LAYOUT-GUARD)", { timeout: 30_000 }, () => {
  const BASIC = 1_700_000_000_001;
  const LAYOUT_CHANGED =
    "This note type’s fields changed, so the note wasn’t added. Your text was kept. Check the fields, then add it again.";

  /** Saves the open note type with other fields, as the note type editor would. */
  async function changeFields(edit: (fields: Notetype["fields"]) => Notetype["fields"]) {
    const nt = store.notetypes.find((n) => n.id === BASIC);
    if (!nt) throw new Error("no Basic note type");
    await commands.notetypesUpdate({ ...nt, fields: edit(nt.fields) });
  }
  const renamed = (f: Notetype["fields"][number] | undefined, name: string) => {
    if (!f) throw new Error("no field");
    return { ...f, name };
  };

  async function typeBoth() {
    await typeInto("Front", "la casa");
    await typeInto("Back", "the house");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
  }
  const pressAdd = () => userEvent.click(screen.getByRole("button", { name: "Add" }));
  const shown = () =>
    within(screen.getByRole("group", { name: "Fields" }))
      .getAllByRole("textbox")
      .map((el) => (el instanceof HTMLTextAreaElement ? el.value : el.textContent));
  const lastFields = () => store.notes.at(-1)?.fields;

  /** The refused add: explained, and nothing was stored. */
  async function expectRefused(notesBefore: number) {
    // Either toast: a note stored against the old layout fails on the stored note, not a timeout.
    await screen.findAllByText((text) => text === "Added" || text === LAYOUT_CHANGED);
    expect(store.notes.slice(notesBefore).map((n) => n.fields)).toEqual([]);
    expect(screen.getAllByText(LAYOUT_CHANGED).length).toBeGreaterThan(0);
  }
  async function addAgain(notesBefore: number) {
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    await pressAdd();
    await waitFor(() => {
      expect(store.notes).toHaveLength(notesBefore + 1);
    });
  }

  it("after a reorder keeps text and pins under their own labels, and the next Add stores them", async () => {
    renderAdd();
    await findField("Front");
    await userEvent.click(screen.getByRole("button", { name: "Keep Back after adding" }));
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => [...f].reverse());
    await pressAdd();
    await expectRefused(before);
    expect((await findField("Front")).textContent).toBe("la casa");
    expect((await findField("Back")).textContent).toBe("the house");
    expect(shown()).toEqual(["the house", "la casa"]);
    expect(screen.getByRole("button", { name: "Keep Back after adding" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await addAgain(before);
    expect(lastFields()).toEqual(["the house", "la casa"]);
  });

  // The shell refused it: the note type it would read now is another collection's.
  it("keeps the draft as it is when another collection was opened", async () => {
    renderAdd();
    await typeBoth();
    await changeFields((f) => [...f].reverse());
    const error = { kind: "Conflict", message: "x", details: { reason: "anotherCollection" } };
    const add = vi
      .spyOn(commands, "notesAdd")
      .mockResolvedValue({ status: "error", error } as never);
    await pressAdd();
    expect(
      await screen.findByText("Your last changes in this window weren’t saved"),
    ).toBeInTheDocument();
    expect(add).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(LAYOUT_CHANGED)).toBeNull();
    expect(shown()).toEqual(["la casa", "the house"]);
    add.mockRestore();
  });

  it("after a rename keeps the text under the new name", async () => {
    renderAdd();
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => f.map((x, i) => (i === 1 ? renamed(x, "Answer") : x)));
    await pressAdd();
    await expectRefused(before);
    expect((await findField("Answer")).textContent).toBe("the house");
    expect(shown()).toEqual(["la casa", "the house"]);
  });

  it("after a field is removed and another added keeps all the text on screen", async () => {
    renderAdd();
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => [...f.slice(1), renamed(f[0], "Extra")]);
    await pressAdd();
    await expectRefused(before);
    expect((await findField("Extra")).textContent).toBe("la casa");
    expect((await findField("Back")).textContent).toBe("the house");
  });

  it.each([false, true])(
    "with fewer fields appends the rest to the last one, never losing or repeating it (plain text: %s)",
    async (plainText) => {
      renderAdd();
      await typeBoth();
      const before = store.notes.length;
      await changeFields((f) =>
        f.slice(0, 1).map((x) => ({ ...x, config: { ...x.config, plainText } })),
      );
      await pressAdd();
      await expectRefused(before);
      expect(shown()).toEqual([plainText ? "la casa<br>the house" : "la casathe house"]);
      await addAgain(before);
      expect(lastFields()).toEqual(["la casa<br>the house"]);
    },
  );

  it("disables Add when the new first field is empty", async () => {
    renderAdd();
    await typeInto("Front", "la casa");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
    const before = store.notes.length;
    await changeFields((f) => [...f].reverse());
    await pressAdd();
    await expectRefused(before);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    });
  });

  it("keeps text typed while the new fields are being read", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const notetypesGet = vi.fn<AddApi["notetypesGet"]>(async (id) => {
      if (notetypesGet.mock.calls.length > 1) await gate;
      return commands.notetypesGet(id);
    });
    renderAdd({ api: withApi({ notetypesGet }) });
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => [...f].reverse());
    await pressAdd();
    await waitFor(() => {
      expect(notetypesGet).toHaveBeenCalledTimes(2);
    });
    await typeInto("Back", "the big house");
    await act(async () => {
      release();
      await gate;
    });
    await expectRefused(before);
    expect(shown()).toEqual(["the big house", "la casa"]);
  });

  it.each(["error", "missing", "throw"] as const)(
    "keeps the draft when the new fields can't be read (%s)",
    async (how) => {
      const notetypesGet = vi.fn<AddApi["notetypesGet"]>((id) => {
        if (notetypesGet.mock.calls.length === 1) return commands.notetypesGet(id);
        if (how === "throw") return Promise.reject(new Error("x"));
        return Promise.resolve(
          how === "missing"
            ? { status: "ok", data: null }
            : { status: "error", error: { kind: "Db", message: "x" } },
        );
      });
      renderAdd({ api: withApi({ notetypesGet }) });
      await typeBoth();
      const before = store.notes.length;
      await changeFields((f) => [...f].reverse());
      await pressAdd();
      expect((await screen.findAllByText(/couldn’t be added/)).length).toBeGreaterThan(0);
      expect(store.notes).toHaveLength(before);
      expect(shown()).toEqual(["la casa", "the house"]);
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    },
  );

  /** Gives the open note type these fields before the window opens (`ids`: with stable ids). */
  function openWith(names: string[], ids = false) {
    store.notetypes = store.notetypes.map((nt) => {
      const [first] = nt.fields;
      if (nt.id !== BASIC || !first) return nt;
      const fields = names.map((name, ord) => ({
        ...first,
        ord,
        name,
        config: { ...first.config, id: ids ? String(ord + 1) : null },
      }));
      return { ...nt, fields };
    });
    renderAdd();
  }
  const pin = (name: string) =>
    userEvent.click(screen.getByRole("button", { name: `Keep ${name} after adding` }));
  const pinned = (name: string) =>
    screen.getByRole("button", { name: `Keep ${name} after adding` }).getAttribute("aria-pressed");
  const ctrlEnter = () => userEvent.keyboard("{Control>}{Enter}{/Control}");
  const addEnabled = () =>
    waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });

  it.each([true, false])(
    "two renames around an empty field keep each text in its own field (field ids: %s)",
    async (ids) => {
      openWith(["Front", "Hint", "Back"], ids);
      await typeBoth();
      const before = store.notes.length;
      await changeFields((f) => [
        renamed(f[0], "Front"),
        renamed(f[1], "Clue"),
        renamed(f[2], "Answer"),
      ]);
      await pressAdd();
      await expectRefused(before);
      expect((await findField("Clue")).textContent).toBe("");
      expect((await findField("Answer")).textContent).toBe("the house");
      await addAgain(before);
      expect(lastFields()).toEqual(["la casa", "", "the house"]);
    },
  );

  it("a reorder plus renames keep each text in its own field", async () => {
    openWith(["Front", "Hint", "Back"], true);
    await typeBoth();
    await userEvent.click(screen.getByRole("button", { name: "Collapse Hint" }));
    const before = store.notes.length;
    await changeFields((f) => [
      renamed(f[1], "Clue"),
      renamed(f[2], "Answer"),
      renamed(f[0], "Front"),
    ]);
    await pressAdd();
    await expectRefused(before);
    expect(shown()).toEqual(["", "the house", "la casa"]);
    // The collapse was the old second field's; it must not hide the text now in that place.
    expect(screen.queryByRole("button", { name: /^Expand / })).toBeNull();
  });

  it("leftover text goes beside a pinned field, so it is not repeated in the next note", async () => {
    openWith(["Front", "Back", "Extra"]);
    await findField("Extra");
    await pin("Back");
    await typeInto("Extra", "more");
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => f.slice(0, 2));
    await pressAdd();
    await expectRefused(before);
    await addAgain(before);
    expect(lastFields()).toEqual(["la casa<br>more", "the house"]);
    await waitFor(() => {
      expect(shown()).toEqual(["", "the house"]);
    });
  });

  it("with every field pinned, the field that takes leftover text is unpinned", async () => {
    openWith(["Front", "Back", "Extra"]);
    await findField("Extra");
    await pin("Front");
    await pin("Back");
    await typeInto("Extra", "more");
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => f.slice(0, 2));
    await pressAdd();
    await expectRefused(before);
    expect([pinned("Front"), pinned("Back")]).toEqual(["true", "false"]);
    await addAgain(before);
    expect(lastFields()).toEqual(["la casa", "the house<br>more"]);
    await waitFor(() => {
      expect(shown()).toEqual(["la casa", ""]);
    });
  });

  it("keeps a half-typed tag, and the focus in the tag field", async () => {
    renderAdd();
    await typeBoth();
    const tags = screen.getByRole("combobox", { name: "Tags" });
    await userEvent.type(tags, "bio"); // Suggests "biology", so Enter does not commit it.
    const before = store.notes.length;
    await changeFields((f) => [...f].reverse());
    await ctrlEnter();
    await expectRefused(before);
    expect(screen.getByRole("combobox", { name: "Tags" })).toHaveValue("bio");
    expect(screen.getByRole("combobox", { name: "Tags" })).toHaveFocus();
  });

  it.each(["shortcut", "button"])(
    "focuses the field the user was in at its new place, and Ctrl+Enter adds (%s)",
    async (how) => {
      openWith(["Front", "Hint", "Back"], true);
      await typeBoth();
      const before = store.notes.length;
      await changeFields((f) => [
        renamed(f[0], "Front"),
        renamed(f[2], "Answer"),
        renamed(f[1], "Hint"),
      ]);
      await (how === "button" ? pressAdd() : ctrlEnter());
      await expectRefused(before);
      await focusLanded(await findField("Answer"));
      await addEnabled();
      await ctrlEnter();
      await waitFor(() => {
        expect(lastFields()).toEqual(["la casa", "the house", ""]);
      });
    },
  );

  it("focuses the field the user was in when it is a plain-text field now", async () => {
    renderAdd();
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) =>
      [...f].reverse().map((x) => ({ ...x, config: { ...x.config, plainText: true } })),
    );
    await ctrlEnter();
    await expectRefused(before);
    await focusLanded(await findField("Back"));
    expect(shown()).toEqual(["the house", "la casa"]);
    await addEnabled();
    await ctrlEnter();
    await waitFor(() => {
      expect(lastFields()).toEqual(["the house", "la casa"]);
    });
  });

  it("focuses the only field left when the user's field is gone", async () => {
    renderAdd();
    await findField("Front");
    await pin("Front");
    await typeBoth();
    // Front is pinned, so the next note starts in Back.
    await addAgain(store.notes.length);
    await waitFor(() => {
      expect(shown()).toEqual(["la casa", ""]);
    });
    await typeInto("Back", "the house");
    const before = store.notes.length;
    await changeFields((f) => f.slice(0, 1));
    await ctrlEnter();
    await expectRefused(before);
    await focusLanded(await findField("Front"));
    await addEnabled();
    await ctrlEnter();
    await waitFor(() => {
      expect(lastFields()).toEqual(["la casa<br>the house"]);
    });
  });

  it("focuses another field when the user's field can't take focus", async () => {
    renderAdd();
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => [...f].reverse());
    // As in a browser for a field that is hidden (collapsed, or behind its HTML view).
    const focus = Reflect.get<HTMLElement, "focus">(HTMLElement.prototype, "focus");
    const spy = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if (this.closest("[data-field-index]")?.textContent.includes("the house") !== true)
        focus.call(this, options);
    });
    screen.getByRole("textbox", { name: "Back" }).blur();
    await pressAdd();
    await expectRefused(before);
    await focusLanded(await findField("Front"));
    spy.mockRestore();
  });

  it("still adds with Ctrl+Enter when every field is collapsed now", async () => {
    renderAdd();
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) =>
      [...f].reverse().map((x) => ({ ...x, config: { ...x.config, collapsed: true } })),
    );
    const focus = Reflect.get<HTMLElement, "focus">(HTMLElement.prototype, "focus");
    const spy = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if (this.getAttribute("role") !== "textbox") focus.call(this, options);
    });
    await ctrlEnter();
    await expectRefused(before);
    await addEnabled();
    await ctrlEnter();
    await waitFor(() => {
      expect(lastFields()).toEqual(["the house", "la casa"]);
    });
    spy.mockRestore();
  });

  it.each([false, true])(
    "text typed after the refusal lands after the text that is there (plain text: %s)",
    async (plainText) => {
      renderAdd();
      await typeBoth();
      const before = store.notes.length;
      await changeFields((f) =>
        [...f].reverse().map((x) => ({ ...x, config: { ...x.config, plainText } })),
      );
      await ctrlEnter();
      await expectRefused(before);
      const back = await findField("Back");
      await focusLanded(back);
      if (plainText) await userEvent.keyboard(" too");
      else {
        // At the caret, as typing would (see typeInto).
        act(() => {
          (back as HTMLElement & { editor?: Editor }).editor?.commands.insertContent(" too");
        });
      }
      expect(shown()).toEqual(["the house too", "la casa"]);
    },
  );

  it("a pin moved to a renamed field is still there in a new window", async () => {
    const first = renderAdd();
    await findField("Front");
    await pin("Back");
    await typeBoth();
    const before = store.notes.length;
    await changeFields((f) => f.map((x, i) => (i === 1 ? renamed(x, "Answer") : x)));
    await pressAdd();
    await expectRefused(before);
    first.unmount();
    renderAdd();
    await waitFor(async () => {
      expect((await findField("Answer")).textContent).toBe("the house");
    });
    expect([pinned("Front"), pinned("Answer")]).toEqual(["false", "true"]);
  });

  it("says the add failed when another note type was picked while the fields were being read", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reads = 0;
    const notetypesGet: AddApi["notetypesGet"] = async (id) => {
      if (id === BASIC && ++reads > 1) await gate;
      return commands.notetypesGet(id);
    };
    renderAdd({ api: withApi({ notetypesGet }) });
    await typeBoth();
    await changeFields((f) => [...f].reverse());
    await pressAdd();
    await waitFor(() => {
      expect(reads).toBe(2);
    });
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name: "Cloze" }));
    const text = await findField("Text");
    await focusLanded(text);
    await act(async () => {
      release();
      await gate;
    });
    await screen.findAllByText((t) => t === LAYOUT_CHANGED || t.includes("couldn’t be added"));
    expect(screen.queryByText(LAYOUT_CHANGED)).toBeNull();
    // Nothing moved, so the field the user is in was not rebuilt under them.
    expect(screen.getByRole("textbox", { name: "Text" })).toBe(text);
    expect(text).toHaveFocus();
  });
});

describe("switching the note type (ADD-SWITCH-KEEPS-TEXT)", { timeout: 30_000 }, () => {
  const BASIC = 1_700_000_000_001;
  const CLOZE = 1_700_000_000_003;

  /** A wait the test ends itself. */
  function hold() {
    let release: () => void = () => undefined;
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { until, release };
  }
  /** Lets every answer that is not held back arrive and render. */
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  async function pick(name: string) {
    await userEvent.click(screen.getByRole("combobox", { name: "Note type" }));
    await userEvent.click(await screen.findByRole("option", { name }));
    await settle();
  }
  const shown = () =>
    within(screen.getByRole("group", { name: "Fields" }))
      .getAllByRole("textbox")
      .map((el) => [
        document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent,
        el.textContent,
      ]);
  async function typeBoth() {
    await typeInto("Front", "la casa");
    await typeInto("Back", "the house");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
    });
  }
  const BLANK = [
    ["Front", ""],
    ["Back", ""],
  ];

  it.each(["before", "after"])(
    "a pick right after Ctrl+Enter does not bring the added text back (its load lands %s the add)",
    async (lands) => {
      const answer = hold();
      const load = hold();
      if (lands === "before") load.release();
      renderAdd({
        api: withApi({
          notesAdd: async (...args) => {
            await answer.until;
            return commands.notesAdd(...args);
          },
          notetypesGet: async (id) => {
            if (id === CLOZE) await load.until;
            return commands.notetypesGet(id);
          },
        }),
      });
      await typeBoth();
      const before = store.notes.length;
      await userEvent.keyboard("{Control>}{Enter}{/Control}");
      await pick("Cloze");
      expect(shown()).toEqual([
        ["Front", "la casa"],
        ["Back", "the house"],
      ]);
      answer.release();
      await settle();
      load.release();
      await settle();
      expect(store.notes.slice(before).map((n) => n.fields)).toEqual([["la casa", "the house"]]);
      expect(shown()).toEqual(BLANK);
    },
  );

  it("a pick still loading when the note is added does not bring the added text back", async () => {
    const load = hold();
    renderAdd({
      api: withApi({
        notetypesGet: async (id) => {
          if (id === CLOZE) await load.until;
          return commands.notetypesGet(id);
        },
      }),
    });
    await typeBoth();
    await pick("Cloze");
    const before = store.notes.length;
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await settle();
    load.release();
    await settle();
    expect(store.notes.slice(before).map((n) => n.fields)).toEqual([["la casa", "the house"]]);
    expect(shown()).toEqual(BLANK);
  });

  it("a pick while the next note loads after an add does not bring the added text back", async () => {
    const load = hold();
    let reads = 0;
    renderAdd({
      api: withApi({
        notetypesGet: async (id) => {
          if (id === BASIC && ++reads > 1) await load.until;
          return commands.notetypesGet(id);
        },
      }),
    });
    await typeBoth();
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(reads).toBe(2);
    });
    await pick("Cloze");
    expect(screen.queryByRole("textbox", { name: "Text" })).toBeNull();
    load.release();
    await settle();
    expect(shown()).toEqual(BLANK);
  });

  it("Ctrl+Enter again while the next note loads does not add the note twice", async () => {
    const load = hold();
    let reads = 0;
    renderAdd({
      api: withApi({
        notetypesGet: async (id) => {
          if (++reads > 1) await load.until;
          return commands.notetypesGet(id);
        },
      }),
    });
    await typeBoth();
    const before = store.notes.length;
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(reads).toBe(2);
    });
    await settle();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await settle();
    load.release();
    await settle();
    expect(store.notes.slice(before).map((n) => n.fields)).toEqual([["la casa", "the house"]]);
    expect(shown()).toEqual(BLANK);
  });

  it.each([
    { second: "Basic", fields: ["Front", "Back"] },
    { second: "Basic (and reversed card)", fields: ["Front", "Back"] },
  ])("the last pick wins while an earlier one loads: $second", async ({ second, fields }) => {
    const load = hold();
    renderAdd({
      api: withApi({
        notetypesGet: async (id) => {
          if (id === CLOZE) await load.until;
          return commands.notetypesGet(id);
        },
      }),
    });
    await typeBoth();
    await pick("Cloze");
    await pick(second);
    load.release();
    await settle();
    expect(screen.getByRole("combobox", { name: "Note type" })).toHaveValue(second);
    expect(shown()).toEqual([
      [fields[0], "la casa"],
      [fields[1], "the house"],
    ]);
  });

  it("keeps text, tags and the deck changed while the new note type loads", async () => {
    const load = hold();
    renderAdd({
      api: withApi({
        notetypesGet: async (id) => {
          if (id === CLOZE) await load.until;
          return commands.notetypesGet(id);
        },
      }),
    });
    await typeBoth();
    await pick("Cloze");
    await typeInto("Front", "el perro");
    await userEvent.type(screen.getByRole("combobox", { name: "Tags" }), "viaje ");
    const deckBox = () => screen.getByRole("combobox", { name: "Deck" });
    const [deck] = store.decks
      .filter((d) => "normal" in d.kind)
      .map((d) => d.name)
      .filter((name) => name !== (deckBox() as HTMLInputElement).value);
    if (deck === undefined) throw new Error("mock collection needs two decks");
    await userEvent.click(deckBox());
    await userEvent.click(await screen.findByRole("option", { name: deck }));
    load.release();
    await settle();
    expect(shown()).toEqual([
      ["Text", "el perro"],
      ["Back Extra", "the house"],
    ]);
    expect(screen.getByRole("button", { name: /\bviaje$/ })).toBeInTheDocument();
    expect(deckBox()).toHaveValue(deck);
  });

  it("an add that throws is reported as failed, keeps the text, and can be tried again", async () => {
    let calls = 0;
    renderAdd({
      api: withApi({
        notesAdd: (...args) =>
          ++calls === 1 ? Promise.reject(new Error("x")) : commands.notesAdd(...args),
      }),
    });
    await typeBoth();
    const before = store.notes.length;
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect((await screen.findAllByText(/couldn’t be added/)).length).toBeGreaterThan(0);
    expect(shown()).toEqual([
      ["Front", "la casa"],
      ["Back", "the house"],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(store.notes.slice(before).map((n) => n.fields)).toEqual([["la casa", "the house"]]);
    });
    await settle();
    // Both flags are clear: the next pick is taken.
    await pick("Cloze");
    expect(screen.getByRole("textbox", { name: "Text" })).toBeInTheDocument();
  });

  it.each(["error", "throw"])(
    "a note that was stored is not reported as failed when the next one can't load (%s)",
    async (how) => {
      let reads = 0;
      renderAdd({
        api: withApi({
          notetypesGet: (id) => {
            if (++reads !== 2) return commands.notetypesGet(id);
            return how === "throw"
              ? Promise.reject(new Error("x"))
              : Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } });
          },
        }),
      });
      await typeBoth();
      const before = store.notes.length;
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      expect((await screen.findAllByText("Added")).length).toBeGreaterThan(0);
      expect(screen.queryByText(/couldn’t be added/)).toBeNull();
      await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
      await findField("Front");
      expect(shown()).toEqual(BLANK);
      expect(store.notes.slice(before).map((n) => n.fields)).toEqual([["la casa", "the house"]]);
      await pick("Cloze");
      expect(screen.getByRole("textbox", { name: "Text" })).toBeInTheDocument();
    },
  );

  it("a pinned field that is collapsed by default stays collapsed with its pre-filled text", async () => {
    store.notetypes = store.notetypes.map((nt) =>
      nt.id === BASIC
        ? {
            ...nt,
            fields: nt.fields.map((f) => ({
              ...f,
              config: { ...f.config, collapsed: f.name === "Back" },
            })),
          }
        : nt,
    );
    await commands.configSetJson(
      STICKY_KEY,
      {
        [String(BASIC)]: { names: ["Front", "Back"], sticky: [false, true], values: ["", "p. 12"] },
      },
      true,
    );
    renderAdd();
    await findField("Front");
    expect(screen.getByRole("button", { name: "Expand Back" })).toBeInTheDocument();
  });

  it("shows moved text in a field that is collapsed by default; an empty one stays collapsed", async () => {
    store.notetypes = store.notetypes.map((nt) =>
      nt.id === CLOZE
        ? {
            ...nt,
            fields: nt.fields.map((f) => ({ ...f, config: { ...f.config, collapsed: true } })),
          }
        : nt,
    );
    renderAdd();
    await typeInto("Front", "la casa");
    await pick("Cloze");
    expect(screen.getByRole("button", { name: "Collapse Text" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand Back Extra" })).toBeInTheDocument();
  });

  it("renders the preview again for the new note type when the text is the same", async () => {
    const render = vi.fn(commands.renderNotePreview);
    renderAdd({ api: withApi({ renderNotePreview: render }) });
    await typeBoth();
    await userEvent.keyboard("{Control>}p{/Control}");
    await screen.findByRole("complementary", { name: "Preview" });
    await pick("Basic (and reversed card)");
    expect(render.mock.lastCall?.[0]).toMatchObject({
      notetypeId: 1_700_000_000_002,
      fields: ["la casa", "the house"],
    });
  });
});

describe("links on the card in the preview (G16)", { timeout: 30_000 }, () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  const preview = async () => {
    renderAdd();
    await typeInto("Front", "hola");
    await userEvent.keyboard("{Control>}p{/Control}");
    const frame = await screen.findByTitle<HTMLIFrameElement>("Preview of Card 1");
    return { frame, send: connectKeyPort(frame), opened: recordOpenedLinks() };
  };

  it("in a window of its own web links open, and nothing else does", async () => {
    window.history.replaceState(null, "", "/?window=add");
    const { frame, send, opened } = await preview();
    setMailLinksAllowed(true); // given in Study: it must not count here
    forgeWindowLink(frame, "https://example.org/forged");
    for (const url of [
      "mailto:ana@example.org",
      "jade://deck/1",
      "file:///etc/passwd",
      "javascript:alert(1)",
    ])
      send.link(url);
    setMailLinksAllowed(false);
    send.link("mailto:ana@example.org");
    expect(askedMailLink()).toBeNull();
    send.link("http://example.org/a");
    await vi.waitFor(() => {
      expect(opened).toHaveLength(1);
    });
    send.link("https://example.org/b");
    await vi.waitFor(() => {
      expect(opened).toEqual(["http://example.org/a", "https://example.org/b"]);
    });
  });
});
