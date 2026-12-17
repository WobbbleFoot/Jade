import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type Note, type Notetype } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { untrustedFields } from "../editor/engine/__fixtures__/display-corpus";
import { AddWindow, previewOrdinals } from "./AddWindow";
import { type AddApi, STICKY_KEY, pickDeck, plainLabel } from "./api";

// jsdom has no layout: ProseMirror's scroll-into-view asks for rects.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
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
      names.data.map((nt) => [String(nt.id), { sticky: [false, true], values: ["", pinned] }]),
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
