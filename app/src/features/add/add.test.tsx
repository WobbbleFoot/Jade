import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type Note, type Notetype } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { untrustedFields } from "../editor/engine/__fixtures__/display-corpus";
import { AddWindow, previewOrdinals } from "./AddWindow";
import { type AddApi, STICKY_KEY, carryOver, pickDeck, plainLabel } from "./api";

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
      expect(configSetJson).toHaveBeenCalledWith("athenaAddSticky", expect.anything());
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

  it("warns about duplicates with Show Duplicates", async () => {
    const onShowDuplicates = vi.fn();
    renderAdd({ onShowDuplicates });
    await typeInto("Front", "el perro");
    expect(
      await screen.findByText("A note with this first field already exists."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show Duplicates" }));
    expect(onShowDuplicates).toHaveBeenCalledWith(expect.stringMatching(/^dupe:\d+,el perro$/));
  });

  it("shows the preview with ⌘P, one card per template", async () => {
    renderAdd();
    await typeInto("Front", "hola");
    await userEvent.keyboard("{Control>}p{/Control}");
    const panel = await screen.findByRole("complementary", { name: "Preview" });
    expect(within(panel).getByText("This note will create 1 card")).toBeInTheDocument();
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
