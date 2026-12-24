import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/core";
import { EditorView } from "@codemirror/view";
import { useState } from "react";
import { renderThemed } from "../../design/testing";
import { expectLinear } from "../../test/linear";
import type { MediaApi } from "./engine";
import type { RecorderEnv } from "./recording/recorder";
import { FieldEditor } from "./FieldEditor";
import { type FieldSpec, NoteEditor, tagSuggestions } from "./NoteEditor";

// jsdom has no layout: ProseMirror's scroll-into-view asks ranges/text nodes for rects.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  const rect = () => new DOMRect(0, 0, 0, 0);
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = rect;
  for (const proto of [Text.prototype, Element.prototype] as unknown as Element[]) {
    if (typeof (proto as Partial<Element>).getClientRects !== "function") {
      (proto as { getClientRects: unknown }).getClientRects = empty;
    }
  }
});

const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

/** A controlled NoteEditor with spies on its outputs. */
const TABLE = "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>";

function Harness({
  fields,
  initial,
  onValues,
  onTags,
  mediaApi,
  recorderEnv,
}: {
  fields: FieldSpec[];
  initial: string[];
  onValues?: (v: string[]) => void;
  onTags?: (t: string[]) => void;
  mediaApi?: MediaApi;
  recorderEnv?: RecorderEnv;
}) {
  const [values, setValues] = useState(initial);
  const [tags, setTags] = useState<string[]>(["existing"]);
  const [sticky, setSticky] = useState(fields.map(() => false));
  return (
    <NoteEditor
      fields={fields}
      values={values}
      onValuesChange={(v) => {
        setValues(v);
        onValues?.(v);
      }}
      tags={tags}
      onTagsChange={(t) => {
        setTags(t);
        onTags?.(t);
      }}
      allTags={["lang", "lang::spanish", "lang::spanish::verbs", "leech"]}
      sticky={sticky}
      onStickyChange={(i, v) => {
        setSticky((s) => s.map((x, j) => (j === i ? v : x)));
      }}
      mediaApi={mediaApi}
      recorderEnv={recorderEnv}
    />
  );
}

const FIELDS: FieldSpec[] = [{ name: "Front" }, { name: "Back", description: "The answer" }];

/** The engine's editable element for a field. */
const textbox = (name: string) => screen.getByRole("textbox", { name });

/** The drop target around a field's editable element. */
function hostOf(name: string): HTMLElement {
  const host = textbox(name).parentElement;
  if (!host) throw new Error(`no host for ${name}`);
  return host;
}

/** Puts the caret at the end of a field and focuses it (ProseMirror listens to DOM focus). */
async function focusField(name: string) {
  const box = textbox(name);
  await act(async () => {
    box.focus();
    await Promise.resolve();
  });
  return box;
}

describe("tagSuggestions", () => {
  it("matches parents first, skips taken tags", () => {
    expect(
      tagSuggestions(["lang::spanish::verbs", "lang", "lang::spanish", "leech"], "lang", ["lang"]),
    ).toEqual(["lang::spanish", "lang::spanish::verbs"]);
    expect(tagSuggestions(["a"], " ", [])).toEqual([]);
  });

  it("stays linear when the collection and the note have many tags (DESC-CAP)", () => {
    const tags = (text: string, last: string) =>
      Array.from({ length: text.length / 4 }, (_, i) => `t${String(i).padStart(6, "0")}${last}`);
    expectLinear(
      (n) => "x".repeat(n),
      (text) => tagSuggestions(tags(text, "a"), "zz", tags(text, "b")),
      8_000,
    );
  });
});

describe("FieldEditor / NoteEditor", { timeout: 20_000 }, () => {
  it("mounts the engine with the field HTML and labels it by the field name", () => {
    renderThemed(<Harness fields={FIELDS} initial={["<b>hola</b>", ""]} />);
    const front = textbox("Front");
    expect(front.querySelector("b")?.textContent).toBe("hola");
    expect(textbox("Back")).toHaveAttribute("aria-placeholder", "The answer");
  });

  it("shows the format bar on the focused field and formats with it", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness fields={FIELDS} initial={["word", ""]} onValues={onValues} />);
    const box = await focusField("Front");
    const bar = await screen.findByRole("toolbar", { name: "Formatting for Front" });
    // Select all text in the field, then press Bold.
    await act(async () => {
      const range = document.createRange();
      range.selectNodeContents(box);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await Promise.resolve();
    });
    await userEvent.click(within(bar).getByRole("button", { name: "Bold" }));
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["<b>word</b>", ""]);
    });
    expect(within(bar).getByRole("button", { name: "Bold" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("numbers clozes across fields", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness fields={FIELDS} initial={["", "{{c3::x}}"]} onValues={onValues} />);
    await focusField("Front");
    const bar = await screen.findByRole("toolbar", { name: "Formatting for Front" });
    await userEvent.click(within(bar).getByRole("button", { name: "Cloze Deletion" }));
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["{{c4::}}", "{{c3::x}}"]);
    });
  });

  it("toggles the HTML view (⌘⇧X) and edits through it", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness fields={FIELDS} initial={["<i>a</i>", ""]} onValues={onValues} />);
    await userEvent.click(screen.getByRole("button", { name: "Edit HTML of Front" }));
    // CodeMirror is lazy-loaded on first use.
    const html = await screen.findByRole(
      "textbox",
      { name: "Front HTML" },
      // First use loads the CodeMirror chunk, which is slow under the parallel gate run.
      { timeout: 10_000 },
    );
    expect(html.textContent).toBe("<i>a</i>");
    const view = EditorView.findFromDOM(html);
    if (!view) throw new Error("no CodeMirror view");
    act(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "<u>b</u>" } });
    });
    expect(onValues).toHaveBeenLastCalledWith(["<u>b</u>", ""]);
    fireEvent.keyDown(html, { key: "X", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(textbox("Front").querySelector("u")?.textContent).toBe("b");
    });
  });

  it("a field that gets the focus with a table at its end: no edit, and typing goes after it", async () => {
    const onChange = vi.fn();
    // As imported: the browser's own form of it has a <tbody>.
    const html = "<table><tr><td>a</td><td>b</td></tr></table>";
    function Host() {
      const [value, setValue] = useState(html);
      return (
        <FieldEditor
          name="Front"
          html={value}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
          focusOnMount
        />
      );
    }
    renderThemed(<Host />);
    const box = await screen.findByRole("textbox", { name: "Front" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(onChange).not.toHaveBeenCalled();
    const { editor } = box as HTMLElement & { editor?: Editor };
    for (const letter of ["x", "y"])
      act(() => {
        editor?.view.dispatch(editor.state.tr.insertText(letter));
      });
    expect(onChange).toHaveBeenLastCalledWith(`${TABLE}xy`);
  });

  it("follows its value back to the one it was opened with", () => {
    function Host() {
      const [value, setValue] = useState("one");
      return (
        <>
          <FieldEditor name="Front" html={value} onChange={setValue} />
          <button
            onClick={() => {
              setValue("one");
            }}
          >
            Reset
          </button>
        </>
      );
    }
    renderThemed(<Host />);
    const box = screen.getByRole("textbox", { name: "Front" });
    const { editor } = box as HTMLElement & { editor?: Editor };
    act(() => {
      editor?.view.dispatch(editor.state.tr.insertText("two ", 1));
    });
    expect(box).toHaveTextContent("two one");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(box).toHaveTextContent(/^one$/);
  });

  it("marks empty fields so the description shows as a placeholder", () => {
    renderThemed(<Harness fields={FIELDS} initial={["filled", ""]} />);
    expect(textbox("Front")).not.toHaveAttribute("data-empty");
    expect(textbox("Back")).toHaveAttribute("data-empty");
  });

  it("plain-text fields use a plain editor; RTL fields set dir", () => {
    renderThemed(
      <Harness
        fields={[
          { name: "Plain", plainText: true },
          { name: "Arabic", rtl: true },
        ]}
        initial={["<b>raw</b>", ""]}
      />,
    );
    expect(screen.getByRole("textbox", { name: "Plain" })).toHaveValue("<b>raw</b>");
    expect(textbox("Arabic")).toHaveAttribute("dir", "rtl");
  });

  it("pins and collapses fields", async () => {
    renderThemed(<Harness fields={FIELDS} initial={["a", "b"]} />);
    const pin = screen.getByRole("button", { name: "Keep Front after adding" });
    await userEvent.click(pin);
    expect(pin).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Collapse Back" }));
    expect(screen.getByRole("button", { name: "Expand Back" })).toBeInTheDocument();
    expect(screen.getByText("Collapsed")).toBeInTheDocument();
  });

  it("collapses a field by default even with text, unless the host asks to expand it", () => {
    renderThemed(
      <Harness fields={FIELDS.map((f) => ({ ...f, collapsed: true }))} initial={["la casa", ""]} />,
    );
    expect(screen.getByRole("button", { name: "Expand Front" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand Back" })).toBeInTheDocument();
  });

  it("when the fields change, collapses by default only the fields without text", async () => {
    function Changing() {
      const [changed, setChanged] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setChanged(true);
            }}
          >
            Change
          </button>
          <NoteEditor
            fields={["Front", "Back"].map((name) => ({ name, collapsed: changed }))}
            values={["la casa", ""]}
            onValuesChange={() => undefined}
            tags={[]}
            onTagsChange={() => undefined}
            fieldsKey={changed ? 1 : 0}
          />
        </>
      );
    }
    renderThemed(<Changing />);
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByRole("button", { name: "Collapse Front" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand Back" })).toBeInTheDocument();
  });

  it("adds tags with Space and suggestions, removes them with their chip", async () => {
    const onTags = vi.fn();
    renderThemed(<Harness fields={FIELDS} initial={["", ""]} onTags={onTags} />);
    const box = screen.getByRole("combobox", { name: "Tags" });
    await userEvent.type(box, "verbs ");
    expect(onTags).toHaveBeenLastCalledWith(["existing", "verbs"]);
    await userEvent.type(box, "lang::sp");
    await userEvent.click(await screen.findByRole("option", { name: /lang::spanish$/ }));
    expect(onTags).toHaveBeenLastCalledWith(["existing", "verbs", "lang::spanish"]);
    await userEvent.click(screen.getByRole("button", { name: "Remove tag existing" }));
    expect(onTags).toHaveBeenLastCalledWith(["verbs", "lang::spanish"]);
  });

  it("keeps a tag that is too long in its field and says why", () => {
    const onTags = vi.fn();
    renderThemed(<Harness fields={FIELDS} initial={["", ""]} onTags={onTags} />);
    const input = screen.getByRole("combobox", { name: "Tags" });
    const long = "x".repeat(1_001);
    fireEvent.change(input, { target: { value: `verb ${long} ` } });
    expect(input).toHaveValue(`verb ${long} `);
    expect(screen.getByRole("alert")).toHaveTextContent("at most 1,000 characters");
    fireEvent.blur(input);
    expect(input).toHaveValue(`verb ${long} `);
    expect(onTags).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: `verb ${long.slice(1)} ` } });
    expect(onTags).toHaveBeenLastCalledWith(expect.arrayContaining(["verb", long.slice(1)]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("commits a typed tag when the tag field loses focus (BROWSE-EDIT Q3)", async () => {
    const onTags = vi.fn();
    renderThemed(<Harness fields={FIELDS} initial={["", ""]} onTags={onTags} />);
    const box = screen.getByRole("combobox", { name: "Tags" });
    await userEvent.type(box, "half");
    expect(onTags).not.toHaveBeenCalled();
    await focusField("Front");
    expect(onTags).toHaveBeenLastCalledWith(["existing", "half"]);
    expect(box).toHaveValue("");
  });

  it("focus moving into the tag field's own suggestion list does not commit the typed text", async () => {
    const onTags = vi.fn();
    renderThemed(<Harness fields={FIELDS} initial={["", ""]} onTags={onTags} />);
    const box = screen.getByRole("combobox", { name: "Tags" });
    await userEvent.type(box, "lang::sp");
    const list = await screen.findByRole("listbox");
    list.tabIndex = -1;
    act(() => {
      list.focus();
    });
    expect(onTags).not.toHaveBeenCalled();
    expect(box).toHaveValue("lang::sp");
  });

  it("focus moving to another list (not this field's popup) commits the typed tag", async () => {
    const onTags = vi.fn();
    renderThemed(
      <>
        <Harness fields={FIELDS} initial={["", ""]} onTags={onTags} />
        <div role="listbox" aria-label="Elsewhere" tabIndex={-1}>
          <div role="option" aria-selected="false" tabIndex={-1}>
            other
          </div>
        </div>
      </>,
    );
    const box = screen.getByRole("combobox", { name: "Tags" });
    await userEvent.type(box, "half");
    act(() => {
      screen.getByRole("option", { name: "other" }).focus();
    });
    expect(onTags).toHaveBeenLastCalledWith(["existing", "half"]);
  });

  it("dropping an image stores it through media_add_file and inserts it", async () => {
    const mediaAddFile = vi.fn<MediaApi["mediaAddFile"]>((name) =>
      Promise.resolve({ status: "ok", data: `stored-${name}` }),
    );
    const onValues = vi.fn();
    renderThemed(
      <Harness
        fields={FIELDS}
        initial={["", ""]}
        onValues={onValues}
        mediaApi={{ mediaAddFile }}
      />,
    );
    const file = new File([new Uint8Array([1, 2, 3])], "cat.png", { type: "image/png" });
    const host = hostOf("Front");
    fireEvent.drop(host, { dataTransfer: { files: [file], types: ["Files"] } });
    await waitFor(() => {
      expect(mediaAddFile).toHaveBeenCalledWith("cat.png", [1, 2, 3]);
    });
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['<img src="stored-cat.png">', ""]);
    });
  });

  it.each([
    ["", ""],
    ["a table alone", TABLE],
    ["a table and text", `${TABLE}notes`],
  ])("records audio and inserts a [sound:] reference after the content %s", async (_n, back) => {
    class Rec {
      static isTypeSupported = () => true;
      state = "inactive";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.ondataavailable?.({ data: new Blob([new Uint8Array([7])]) });
        this.onstop?.();
      }
    }
    URL.createObjectURL = vi.fn(() => "blob:r");
    URL.revokeObjectURL = vi.fn();
    const recorderEnv: RecorderEnv = {
      getUserMedia: () => Promise.resolve({ getTracks: () => [] } as unknown as MediaStream),
      MediaRecorder: Rec as unknown as RecorderEnv["MediaRecorder"],
      now: () => 1_700_000_000_000,
    };
    const mediaAddFile = vi.fn<MediaApi["mediaAddFile"]>((name) =>
      Promise.resolve({ status: "ok", data: name }),
    );
    const onValues = vi.fn();
    renderThemed(
      <Harness
        fields={FIELDS}
        initial={[back, ""]}
        onValues={onValues}
        mediaApi={{ mediaAddFile }}
        recorderEnv={recorderEnv}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Record audio into Front" }));
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await userEvent.click(await screen.findByRole("button", { name: "Insert" }));
    await waitFor(() => {
      expect(mediaAddFile).toHaveBeenCalledWith(expect.stringMatching(/^rec-.*\.webm$/), [7]);
    });
    await waitFor(() => {
      const [front, other] = (onValues.mock.lastCall as [string[]] | undefined)?.[0] ?? [];
      expect(front?.slice(0, back.length)).toBe(back);
      expect(front?.slice(back.length)).toMatch(/^\[sound:rec-.*\.webm\]$/);
      expect(other).toBe("");
    });
  });

  it("explains unsupported dropped files", async () => {
    renderThemed(<Harness fields={FIELDS} initial={["", ""]} />);
    const file = new File(["x"], "notes.exe");
    fireEvent.drop(hostOf("Front"), {
      dataTransfer: { files: [file], types: ["Files"] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be added");
  });

  it("every accessible name contains the visible text of its control", async () => {
    renderThemed(<Harness fields={FIELDS} initial={["a", "b"]} />);
    await focusField("Front");
    await screen.findByRole("toolbar", { name: "Formatting for Front" });
    for (const role of ["button", "textbox", "combobox"] as const) {
      for (const el of screen.queryAllByRole(role)) {
        // Rich-text boxes show the field content, not a label; their name is the field name.
        if (el.getAttribute("contenteditable") === "true") continue;
        const visible = el.textContent.trim();
        if (visible !== "") expect(el).toHaveAccessibleName(containing(visible));
      }
    }
  });

  it("works standalone (format bar follows DOM focus)", async () => {
    function One() {
      const [html, setHtml] = useState("x");
      return <FieldEditor name="Solo" html={html} onChange={setHtml} />;
    }
    renderThemed(<One />);
    await focusField("Solo");
    expect(await screen.findByRole("toolbar", { name: "Formatting for Solo" })).toBeInTheDocument();
  });
});

// AW-WORK-c1 (DESIGN_SYSTEM §5.4 "Look:", §2.2 map, §2.3 flat surfaces): the editor in the new
// type and surface tokens.
const OLD_TYPE =
  /(^|\s)(text-(body|callout|footnote|headline|subheadline|large-title|title-[123])|shadow-raised)(\s|$)/;

describe("NoteEditor look (AW-WORK-c1)", { timeout: 20_000 }, () => {
  it("uses no old type token or retired shadow anywhere in its tree", async () => {
    const { container } = renderThemed(
      <Harness
        fields={[
          { name: "Front" },
          { name: "Back", collapsed: true },
          { name: "Plain", plainText: true },
        ]}
        initial={["word", "", ""]}
      />,
    );
    await focusField("Front");
    await screen.findByRole("toolbar", { name: "Formatting for Front" });
    const offenders = [...container.querySelectorAll("[class]")]
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => OLD_TYPE.test(c));
    expect(offenders).toEqual([]);
  });

  it("draws the format bar as a flat pill strip: no shadow at rest", async () => {
    renderThemed(<Harness fields={FIELDS} initial={["word", ""]} />);
    await focusField("Front");
    const bar = await screen.findByRole("toolbar", { name: "Formatting for Front" });
    expect(bar.className).not.toMatch(/(^|\s)shadow-/);
    expect(bar).toHaveClass("rounded-full", "bg-fill-3");
  });

  it("sets field labels in ui and field text in reading", () => {
    renderThemed(
      <Harness
        fields={[{ name: "Front" }, { name: "Plain", plainText: true }]}
        initial={["word", ""]}
      />,
    );
    expect(screen.getByText("Front", { selector: "span" })).toHaveClass("text-ui", "text-label-2");
    expect(screen.getByText("Tags", { selector: "span" })).toHaveClass("text-ui", "text-label-2");
    expect(hostOf("Front")).toHaveClass("text-reading");
    expect(screen.getByRole("textbox", { name: "Plain" })).toHaveClass("text-reading");
  });
});

// MEDIA-URL-WIRE: a stored `<img src="x.png">` names a collection media file. The editor shows it
// through the media protocol, never relative to the app document, and stores the name unchanged.
describe("FieldEditor media pictures", { timeout: 20_000 }, () => {
  const shown = (name: string) => {
    const img = textbox(name).querySelector("img:not(.ProseMirror-separator)");
    if (!img) throw new Error(`no picture in ${name}`);
    return img.getAttribute("src");
  };

  function inTauri(userAgent: string) {
    Reflect.set(window, "__TAURI_INTERNALS__", {});
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  }
  afterEach(() => {
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  it("shows a media file from the dev media base outside the webview", () => {
    renderThemed(<Harness fields={FIELDS} initial={['<img src="x.png">', ""]} />);
    expect(shown("Front")).toBe("http://localhost:3000/media/x.png");
  });

  it("shows a media file through jade-media:// in the WebKit webview, encoding the name", () => {
    inTauri("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15");
    renderThemed(
      <Harness fields={FIELDS} initial={['<img src="x.png">', '<img src="a b#1.png">']} />,
    );
    expect(shown("Front")).toBe("jade-media://localhost/x.png");
    expect(shown("Back")).toBe("jade-media://localhost/a%20b%231.png");
  });

  it("shows a media file through http://jade-media.frame.localhost on Windows", () => {
    inTauri("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0");
    renderThemed(<Harness fields={FIELDS} initial={['<img src="x.png">', ""]} />);
    expect(shown("Front")).toBe("http://jade-media.frame.localhost/x.png");
  });

  it("stores the bare filename after an edit", async () => {
    const onValues = vi.fn();
    renderThemed(
      <Harness fields={FIELDS} initial={['<img src="x.png">', ""]} onValues={onValues} />,
    );
    const editor = (textbox("Front") as HTMLElement & { editor?: Editor }).editor;
    if (!editor) throw new Error("no editor");
    await act(async () => {
      editor.chain().focus("end").insertContent("cat").run();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['<img src="x.png">cat', ""]);
    });
  });
});
