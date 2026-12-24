/**
 * DROP-MEDIA: a file dropped on a field arrives as the shell's `files_dropped` event (the native
 * window takes the drop, so the page gets none), a button picks one, and Tab goes field to field.
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import { vi } from "vitest";
import { detectPlatform } from "../../design/theme";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import {
  type AppError,
  type DroppedMedia,
  MAX_MEDIA_FILE_BYTES,
  mockCommands,
  type MockCommandHandlers,
} from "../../ipc/bindings";
import { nextCollection } from "../../ipc/collection-epoch";
import { buildMockHandlers } from "../../ipc/mock/install";
import { setWebviewZoom } from "../../platform/zoom";
import { windowPoint } from "./dropped";
import type { MediaApi } from "./engine";
import { type FieldSpec, NoteEditor } from "./NoteEditor";

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ setZoom: () => Promise.resolve() }),
}));

beforeAll(() => {
  // jsdom has no layout: ProseMirror's scroll-into-view asks ranges/text nodes for rects.
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  (Text.prototype as unknown as { getClientRects: unknown }).getClientRects = empty;
});

const added = vi.fn<MockCommandHandlers["editorAddDroppedMedia"]>();
const stored = (...names: string[]): DroppedMedia[] =>
  names.map((name) => ({ kind: "stored", name }));
/** What is drawn at a point of the page. */
const under = vi.fn<(x: number, y: number) => Element | null>();

beforeEach(() => {
  added.mockReset();
  under.mockReset();
  document.elementFromPoint = under;
  mockCommands({ ...buildMockHandlers("typical").handlers, editorAddDroppedMedia: added });
});
afterEach(async () => {
  act(() => {
    toast.dismiss();
  });
  cleanup();
  clearMocks();
  await setWebviewZoom(1);
});

const FIELDS: FieldSpec[] = [{ name: "Front" }, { name: "Back" }];
const textbox = (name: string) => screen.getByRole("textbox", { name });
const button = (name: string) => screen.getByRole("button", { name });

function Harness({
  fields = FIELDS,
  onValues,
  mediaApi,
  initial = fields.map(() => ""),
}: {
  fields?: FieldSpec[];
  onValues?: (v: string[]) => void;
  mediaApi?: MediaApi;
  initial?: string[];
}) {
  const [values, setValues] = useState(initial);
  return (
    <NoteEditor
      fields={fields}
      values={values}
      onValuesChange={(v) => {
        setValues(v);
        onValues?.(v);
      }}
      tags={[]}
      onTagsChange={() => undefined}
      sticky={fields.map(() => false)}
      onStickyChange={() => undefined}
      mediaApi={mediaApi}
    />
  );
}

/** The shell's event; its listeners attach in an effect, so a first one is let settle. */
async function drop(names: string[], x = 100, y = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await emit("files_dropped", { dropId: 7, names, x, y });
  });
}

/** The engine TipTap attaches to a field's DOM node (jsdom can't select or type in one). */
function engine(name: string): Editor {
  const editor = (textbox(name) as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error(`no editor for ${name}`);
  return editor;
}

/** Picks `files` with a field's paperclip. */
async function pick(name: string, files: File[]) {
  const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockReturnValue(undefined);
  await userEvent.click(button(`Add Picture or Sound to ${name}`));
  const input = opened.mock.contexts[0] as HTMLInputElement;
  opened.mockRestore();
  fireEvent.change(input, { target: { files } });
}

const storing = (
  mediaAddFile: MediaApi["mediaAddFile"] = (name) => Promise.resolve({ status: "ok", data: name }),
): MediaApi => ({ mediaAddFile });

describe("dropping files on a field", { timeout: 20_000 }, () => {
  it("adds a picture and a sound to the field they land on", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness onValues={onValues} />);
    under.mockReturnValue(textbox("Back"));
    added.mockReturnValue(stored("cat-1.png", "meow.mp3"));
    await drop(["cat.png", "meow.mp3"]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["", '<img src="cat-1.png">[sound:meow.mp3]']);
    });
    expect(added.mock.calls).toEqual([[{ dropId: 7, indexes: [0, 1] }]]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks only for the files a field can hold, and says the others can't be added", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness onValues={onValues} />);
    under.mockReturnValue(textbox("Front"));
    added.mockReturnValue(stored("cat.png"));
    await drop(["notes.exe", "cat.png"]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['<img src="cat.png">', ""]);
    });
    expect(added.mock.calls).toEqual([[{ dropId: 7, indexes: [1] }]]);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("says so when a file can't be stored", async () => {
    renderThemed(<Harness />);
    under.mockReturnValue(textbox("Front"));
    added.mockReturnValue([{ kind: "failed" }]);
    await drop(["cat.png"]);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be added");
  });

  it("names the dropped files over the limit, and still adds the others", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness onValues={onValues} />);
    under.mockReturnValue(textbox("Front"));
    added.mockReturnValue([{ kind: "tooLarge" }, ...stored("cat.png")]);
    await drop(["notes.exe", "holiday.mp4", "cat.png"]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['<img src="cat.png">', ""]);
    });
    // The .exe was never asked for, so the second name is the first answer.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "holiday.mp4 is over the 100 MB limit and wasn’t added. That file couldn’t be added.",
    );
    added.mockReturnValue([{ kind: "tooLarge" }, { kind: "tooLarge" }]);
    await drop(["a.mp4", "b.mov"]);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /^a\.mp4 and b\.mov are over the 100 MB limit and weren’t added\.$/,
      );
    });
  });

  it("leaves a drop beside the fields, or on something over them, alone", async () => {
    renderThemed(<Harness />);
    under.mockReturnValue(document.body);
    await drop(["cat.png"]);
    under.mockReturnValue(null);
    await drop(["cat.png"]);
    expect(under).toHaveBeenCalled();
    expect(added).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("puts the file after the content of a field that never had focus", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness initial={["", "Hund"]} onValues={onValues} />);
    under.mockReturnValue(textbox("Back"));
    added.mockReturnValue(stored("dog.png"));
    await drop(["dog.png"]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["", 'Hund<img src="dog.png">']);
    });
  });

  it("replaces no selected text, not even text selected while the file is stored", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness initial={["Hund", ""]} onValues={onValues} />);
    act(() => {
      engine("Front").commands.selectAll();
    });
    under.mockReturnValue(textbox("Front"));
    added.mockImplementation(() => {
      engine("Front").commands.selectAll();
      return stored("dog.png");
    });
    await drop(["dog.png"]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['Hund<img src="dog.png">', ""]);
    });
  });

  it("takes a drop on the HTML view, back in the rich text", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness initial={["Hund", ""]} onValues={onValues} />);
    await userEvent.click(button("Edit HTML of Front"));
    under.mockReturnValue(await screen.findByTestId("html-source", {}, { timeout: 10_000 }));
    added.mockReturnValue(stored("dog.png"));
    await drop(["dog.png"]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['Hund<img src="dog.png">', ""]);
    });
    expect(screen.queryByTestId("html-source")).toBeNull();
  });

  it("takes a drop on a plain-text field, after its text", async () => {
    const onValues = vi.fn();
    renderThemed(
      <Harness
        fields={[{ name: "Front", plainText: true }]}
        initial={["Hund"]}
        onValues={onValues}
      />,
    );
    under.mockReturnValue(textbox("Front"));
    added.mockReturnValue(stored("dog.png", "wau.mp3"));
    await drop(["dog.png", "wau.mp3"]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['Hund<img src="dog.png">[sound:wau.mp3]']);
    });
  });

  it.each([false, true])(
    "says so when the note is gone before the file is stored (plain text: %s)",
    async (plainText) => {
      const onValues = vi.fn();
      const shown = (generation: number) => (
        <>
          <Harness key={generation} fields={[{ name: "Front", plainText }]} onValues={onValues} />
          <ToastViewport label="Notifications" closeLabel="Dismiss" />
        </>
      );
      const { rerender } = renderThemed(shown(1));
      under.mockReturnValue(textbox("Front"));
      let store: (files: DroppedMedia[]) => void = () => undefined;
      added.mockReturnValue(
        new Promise<DroppedMedia[]>((resolve) => {
          store = resolve;
        }),
      );
      await drop(["dog.mp4"]);
      await waitFor(() => {
        expect(added).toHaveBeenCalled();
      });
      rerender(shown(2));
      store(stored("dog.mp4"));
      expect(await screen.findByText(/isn’t on the note/, { selector: "p" })).toBeInTheDocument();
      expect(onValues).not.toHaveBeenCalled();
    },
  );

  it("finds the point in a zoomed page", async () => {
    expect(detectPlatform({ userAgent: navigator.userAgent })).not.toBe("win");
    await setWebviewZoom(2);
    renderThemed(<Harness />);
    under.mockReturnValue(null);
    await drop(["cat.png"], 100, 40);
    expect(under).toHaveBeenCalledWith(50, 20);
    // Windows gives physical pixels, and its devicePixelRatio already holds the zoom.
    vi.stubGlobal("devicePixelRatio", 2.5);
    expect(windowPoint(100, 50, "win")).toEqual([40, 20]);
    vi.unstubAllGlobals();
  });
});

describe("the Add Picture or Sound button", { timeout: 20_000 }, () => {
  it("adds the chosen file to its field", async () => {
    const mediaAddFile = vi.fn<MediaApi["mediaAddFile"]>((name) =>
      Promise.resolve({ status: "ok", data: `stored-${name}` }),
    );
    const onValues = vi.fn();
    renderThemed(<Harness onValues={onValues} mediaApi={{ mediaAddFile }} />);
    const opened = vi.spyOn(HTMLInputElement.prototype, "click").mockReturnValue(undefined);
    await userEvent.click(button("Add Picture or Sound to Back"));
    const input = opened.mock.contexts[0] as HTMLInputElement;
    opened.mockRestore();
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute("accept", "image/*,audio/*,video/*");
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([1, 2])], "meow.mp3")] },
    });
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["", "[sound:stored-meow.mp3]"]);
    });
    expect(mediaAddFile).toHaveBeenCalledWith("meow.mp3", [1, 2]);
  });
});

describe("several files at once", { timeout: 20_000 }, () => {
  const three = ["a", "b", "c"].map((name) => new File(["x"], `${name}.png`));

  // The rest would go into its media folder.
  it.each(["refused by the shell", "told to the window"])(
    "stops when another collection was opened, %s",
    async (how) => {
      const error: AppError = {
        kind: "Conflict",
        message: "x",
        details: { reason: "anotherCollection" },
      };
      const mediaAddFile = vi.fn<MediaApi["mediaAddFile"]>((name) => {
        if (how === "refused by the shell") return Promise.resolve({ status: "error", error });
        nextCollection();
        return Promise.resolve({ status: "ok", data: name });
      });
      renderThemed(<Harness mediaApi={{ mediaAddFile }} />);
      await pick("Back", three);
      await waitFor(() => {
        expect(mediaAddFile).toHaveBeenCalledOnce();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
      expect(mediaAddFile).toHaveBeenCalledOnce();
    },
  );

  it("goes on after a file that can't be stored", async () => {
    const mediaAddFile = vi.fn<MediaApi["mediaAddFile"]>((name) =>
      Promise.resolve(
        name === "a.png"
          ? { status: "error", error: { kind: "Io", message: "x" } }
          : { status: "ok", data: name },
      ),
    );
    renderThemed(<Harness mediaApi={{ mediaAddFile }} />);
    await pick("Back", three);
    await waitFor(() => {
      expect(mediaAddFile).toHaveBeenCalledTimes(3);
    });
  });
});

describe("where and whether the button's file goes in", { timeout: 20_000 }, () => {
  it("goes after the content of a field that never had focus", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness initial={["", "Hund"]} onValues={onValues} mediaApi={storing()} />);
    await pick("Back", [new File(["x"], "dog.png")]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["", 'Hund<img src="dog.png">']);
    });
  });

  const TABLE = "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>";

  it.each([
    [TABLE, `${TABLE}<img src="dog.png">`],
    [`notes${TABLE}`, `notes${TABLE}<img src="dog.png">`],
    [`${TABLE}notes`, `${TABLE}notes<img src="dog.png">`],
    ["<hr>", '<hr><img src="dog.png">'],
  ])("goes beside a table or a line, never in its place: %s", async (initial, stored) => {
    const onValues = vi.fn();
    renderThemed(<Harness initial={["", initial]} onValues={onValues} mediaApi={storing()} />);
    await pick("Back", [new File(["x"], "dog.png")]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["", stored]);
    });
  });

  it("goes after a table the user has selected", async () => {
    const onValues = vi.fn();
    const initial = ["", `${TABLE}notes`];
    renderThemed(<Harness initial={initial} onValues={onValues} mediaApi={storing()} />);
    act(() => {
      engine("Back").chain().focus().setNodeSelection(0).run();
    });
    await pick("Back", [new File(["x"], "dog.png")]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["", `${TABLE}<img src="dog.png">notes`]);
    });
  });

  it("goes at the caret of a field that had it", async () => {
    const onValues = vi.fn();
    renderThemed(<Harness initial={["", "Hund"]} onValues={onValues} mediaApi={storing()} />);
    await userEvent.click(textbox("Back"));
    act(() => {
      engine("Back").commands.setTextSelection(3);
    });
    await pick("Back", [new File(["x"], "dog.png")]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(["", 'Hu<img src="dog.png">nd']);
    });
  });

  it("says so when the call throws, and still adds the files after it", async () => {
    const onValues = vi.fn();
    const mediaApi = storing((name) =>
      name === "big.mp4"
        ? Promise.reject(new RangeError("Invalid string length"))
        : Promise.resolve({ status: "ok", data: name }),
    );
    renderThemed(<Harness onValues={onValues} mediaApi={mediaApi} />);
    await pick("Front", [new File(["x"], "big.mp4"), new File(["x"], "dog.png")]);
    await waitFor(() => {
      expect(onValues).toHaveBeenLastCalledWith(['<img src="dog.png">', ""]);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("couldn’t be added");
  });

  it("refuses a file over the shell's limit without reading it", async () => {
    const mediaAddFile = vi.fn(storing().mediaAddFile);
    renderThemed(<Harness mediaApi={storing(mediaAddFile)} />);
    const sized = (name: string, size: number) =>
      Object.defineProperty(new File(["x"], name), "size", { value: size });
    const big = sized("big.mp4", MAX_MEDIA_FILE_BYTES + 1);
    const read = vi.spyOn(big, "arrayBuffer");
    await pick("Front", [big, sized("full.mp4", MAX_MEDIA_FILE_BYTES)]);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Files over 100 MB can’t be added.",
    );
    expect(read).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mediaAddFile.mock.calls.map(([name]) => name)).toEqual(["full.mp4"]);
    });
  });
});

describe("Tab between fields", { timeout: 20_000 }, () => {
  it("goes from Front to Back and on to Tags without stopping on a button", async () => {
    const user = userEvent.setup();
    renderThemed(<Harness />);
    await user.tab();
    expect(textbox("Front")).toHaveFocus();
    await user.tab();
    expect(textbox("Back")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("combobox", { name: "Tags" })).toHaveFocus();
  });

  it("reaches every button of a field with Shift+Tab and the arrow keys", async () => {
    const user = userEvent.setup();
    renderThemed(<Harness />);
    await user.click(textbox("Back"));
    await user.tab({ shift: true });
    expect(button("Bold")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(button("Italic")).toHaveFocus();
    await user.tab({ shift: true });
    expect(button("Collapse Back")).toHaveFocus();
    for (const name of [
      "Add Picture or Sound to Back",
      "Record audio into Back",
      "Edit HTML of Back",
      "Keep Back after adding",
    ]) {
      await user.keyboard("{ArrowRight}");
      expect(button(name)).toHaveFocus();
    }
    // Out of the field again, and back into its text.
    await user.tab({ shift: true });
    expect(textbox("Front")).toHaveFocus();
  });

  it("keeps a collapsed field's button in the Tab order", async () => {
    const user = userEvent.setup();
    renderThemed(<Harness fields={[{ name: "Front" }, { name: "Back", collapsed: true }]} />);
    await user.click(textbox("Front"));
    await user.tab();
    expect(button("Expand Back")).toHaveFocus();
  });
});
