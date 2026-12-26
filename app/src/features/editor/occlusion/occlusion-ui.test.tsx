import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import {
  MAX_MEDIA_FILE_BYTES,
  commands,
  type ImageOcclusionNote,
  type Occlusion,
} from "../../../ipc/bindings";
import { APP_NAME } from "../../../config/brand";
import { renderThemed } from "../../../design/testing";
import { OcclusionEditor } from "./OcclusionEditor";
import type { MediaApi } from "../engine/media";
import { storeOcclusionImage } from "./host";
import { OCC_STRINGS as S } from "./strings";
import { OcclusionNoteEditor, type OcclusionApi } from "./OcclusionNoteEditor";

afterEach(() => {
  clearMocks();
});

const two: Occlusion[] = [
  { ordinal: 1, shapes: [{ rect: { left: 0.1, top: 0.1, width: 0.2, height: 0.2 } }] },
  { ordinal: 2, shapes: [{ ellipse: { left: 0.6, top: 0.6, rx: 0.1, ry: 0.1 } }] },
];

function setup(
  initial: Occlusion[] = two,
  extra: Partial<React.ComponentProps<typeof OcclusionEditor>> = {},
) {
  const onChange = vi.fn<(o: Occlusion[]) => void>();
  renderThemed(
    <OcclusionEditor
      imageSrc="/x.png"
      initial={initial}
      occludeInactive
      onOccludeInactiveChange={() => undefined}
      onChange={onChange}
      {...extra}
    />,
  );
  return onChange;
}

const last = (f: ReturnType<typeof setup>) => f.mock.calls[f.mock.calls.length - 1]?.[0];

describe("OcclusionEditor", () => {
  it("shows the empty state and hands a chosen file to the host", async () => {
    const onImage = vi.fn();
    setup([], { imageSrc: null, onImage });
    expect(screen.getByText("Add an image to start")).toBeInTheDocument();
    const input = screen.getByLabelText("Choose Image…", { selector: "input" });
    const file = new File(["x"], "a.png", { type: "image/png" });
    await userEvent.upload(input, file);
    expect(onImage).toHaveBeenCalledWith(file);
  });

  it("shows the image error", () => {
    setup([], { imageSrc: null, imageError: "notImage" });
    expect(screen.getByText(new RegExp(`isn’t an image ${APP_NAME} can show`))).toBeInTheDocument();
  });

  it("takes a dropped image", () => {
    const onImage = vi.fn();
    setup([], { imageSrc: "/x.png", onImage });
    const file = new File(["x"], "a.png", { type: "image/png" });
    fireEvent.drop(screen.getByRole("group", { name: "Image occlusion" }), {
      dataTransfer: { files: [file] },
    });
    expect(onImage).toHaveBeenCalledWith(file);
  });

  it("names every mask for assistive tech", () => {
    setup();
    expect(
      screen.getByRole("button", {
        name: "Rectangle 1, group 1, 10% from the left, 10% from the top",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ellipse 2, group 2/ })).toBeInTheDocument();
  });

  it("draws an ellipse inside the box whose corner is stored (IO-PARITY)", () => {
    const shape = { ellipse: { left: 0.5, top: 0.25, rx: 0.125, ry: 0.25 } };
    setup([{ ordinal: 1, shapes: [shape] }]);
    const oval = document.querySelector("ellipse");
    expect(oval?.getAttribute("cx")).toBe("0.625");
    expect(oval?.getAttribute("cy")).toBe("0.5");
  });

  it("moves a mask with the arrow keys and resizes with Alt", async () => {
    const f = setup();
    const m = screen.getByRole("button", { name: /^Rectangle 1, group/ });
    m.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(last(f)?.[0]?.shapes[0]).toMatchObject({ rect: { left: 0.11 } });
    await userEvent.keyboard("{Alt>}{Shift>}{ArrowRight}{/Shift}{/Alt}");
    expect(last(f)?.[0]?.shapes[0]).toMatchObject({ rect: { width: 0.25 } });
  });

  it("creates a mask from the keyboard-reachable Add button", async () => {
    const f = setup();
    await userEvent.click(screen.getByRole("button", { name: "Add Polygon" }));
    expect(last(f)).toHaveLength(3);
    expect(screen.getByRole("status")).toHaveTextContent("Polygon added");
  });

  it("selects with Space, groups with G, ungroups with Shift+G", async () => {
    const f = setup();
    screen.getByRole("button", { name: /^Rectangle 1, group/ }).focus();
    await userEvent.keyboard(" ");
    screen.getByRole("button", { name: /^Ellipse 2, group/ }).focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("g");
    expect(last(f)).toEqual([{ ordinal: 1, shapes: [two[0]?.shapes[0], two[1]?.shapes[0]] }]);
    await userEvent.keyboard("{Shift>}g{/Shift}");
    expect(last(f)?.map((o) => o.ordinal)).toEqual([2, 3]);
  });

  it("deletes with Delete and undoes with Mod+Z", async () => {
    const f = setup();
    screen.getByRole("button", { name: /^Rectangle 1, group/ }).focus();
    await userEvent.keyboard("{Delete}");
    expect(last(f)).toEqual([two[1]]);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(last(f)).toEqual(two);
    await userEvent.keyboard("{Control>}y{/Control}");
    expect(last(f)).toEqual([two[1]]);
  });

  it("zooms with the buttons", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Zoom In" }));
    expect(screen.getByText("150%")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Fit" }));
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("reports the mode choice", async () => {
    const onMode = vi.fn();
    setup(two, { onOccludeInactiveChange: onMode });
    await userEvent.click(screen.getByRole("radio", { name: "Hide one, guess one" }));
    expect(onMode).toHaveBeenCalledWith(false);
  });

  it("copes with 200 masks (worst case)", () => {
    const many: Occlusion[] = Array.from({ length: 200 }, (_, i) => ({
      ordinal: i + 1,
      shapes: [
        { rect: { left: (i % 20) / 20, top: Math.floor(i / 20) / 10, width: 0.04, height: 0.08 } },
      ],
    }));
    setup(many);
    expect(screen.getAllByRole("button", { name: /^Rectangle \d+, group/ })).toHaveLength(200);
  });

  it("survives non-finite numbers from the core", () => {
    setup([
      { ordinal: 1, shapes: [{ rect: { left: null, top: null, width: null, height: null } }] },
    ]);
    expect(screen.getByRole("button", { name: /^Rectangle 1, group/ })).toBeInTheDocument();
  });
});

describe("masks on any picture (two-tone outline)", () => {
  const UNDER = "var(--bg-content)";
  const LINE = "var(--accent-text)";
  const four: Occlusion[] = [
    ...two,
    {
      ordinal: 3,
      shapes: [
        {
          polygon: {
            points: [
              [0.7, 0.1],
              [0.9, 0.1],
              [0.8, 0.3],
            ],
          },
        },
        { text: { left: 0.1, top: 0.8, text: "Label", scale: 1, fs: 0.06 } },
      ],
    },
  ];
  const canvas = () => screen.getByRole("group", { name: "Image with occlusion masks" });
  const strokes = (root: Element) =>
    Array.from(root.children).map((el) => el.getAttribute("stroke"));
  /** The under-line has the same shape, is 2 px wider, solid, and no pointer target. */
  function expectPair(root: Element, width: number, dash: string | null) {
    expect(strokes(root)).toEqual([UNDER, LINE]);
    const [under, line] = Array.from(root.children) as [Element, Element];
    expect(under.tagName).toBe(line.tagName);
    for (const a of ["x", "y", "width", "height", "cx", "cy", "rx", "ry", "points"])
      expect(under.getAttribute(a)).toBe(line.getAttribute(a));
    expect(Number(line.getAttribute("stroke-width") ?? 1)).toBe(width);
    expect(under.getAttribute("stroke-width")).toBe(String(width + 2));
    expect(line.getAttribute("stroke-dasharray")).toBe(dash);
    expect(under.getAttribute("stroke-dasharray")).toBeNull();
    expect(under.getAttribute("fill")).toBe("none");
    expect(under.getAttribute("pointer-events")).toBe("none");
    for (const el of [under, line]) {
      expect(el.getAttribute("vector-effect")).toBe("non-scaling-stroke");
      for (const a of ["role", "tabindex", "aria-label"]) expect(el.hasAttribute(a)).toBe(false);
    }
  }

  it.each([
    ["Rectangle 1", null],
    ["Ellipse 2", null],
    ["Polygon 3", null],
    ["Text 4", "6 4"],
  ])("draws a line under the outline of %s, also when selected", async (name, dash) => {
    setup(four);
    const mask = screen.getByRole("button", { name: new RegExp(`^${name}, group`) });
    expectPair(mask, 1.5, dash);
    mask.focus();
    await userEvent.keyboard(" ");
    expectPair(mask, 3, dash);
    // One button and one tab stop per mask, as before.
    expect(within(canvas()).getAllByRole("button")).toHaveLength(4);
    expect(canvas().querySelectorAll("[tabindex]")).toHaveLength(4);
  });

  it.each([
    ["Rectangle", 1, "4 3"],
    ["Polygon", 2, null],
  ])("draws a line under the %s being drawn", async (tool, width, dash) => {
    setup([]);
    await userEvent.click(screen.getByRole("radio", { name: tool }));
    const svg = canvas();
    svg.setPointerCapture = vi.fn();
    fireEvent.pointerDown(svg);
    expectPair(svg, width, dash);
    expect(within(svg).queryAllByRole("button")).toHaveLength(0);
  });
});

describe("OcclusionNoteEditor", () => {
  const note: ImageOcclusionNote = {
    image: "heart.png",
    occlusions: two,
    header: "H",
    backExtra: "",
    tags: [],
    occludeInactive: true,
  };
  const api = (over: Partial<OcclusionApi> = {}): OcclusionApi =>
    ({
      ...commands,
      notesGetImageOcclusion: () => Promise.resolve({ status: "ok", data: note }),
      notesUpdateImageOcclusion: vi.fn(() =>
        Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
      ),
      ...over,
    }) as OcclusionApi;

  it("sends the note as it was read along, so a save only brings the edits (IO-KEEP)", async () => {
    const update = vi.fn(() => Promise.resolve({ status: "ok", data: { changes: {} } }));
    const raw = "rect:left=.1:top=.1:width=.2:height=.1:oi=1:lock=yes";
    const read: ImageOcclusionNote = {
      ...note,
      occlusions: [
        { ordinal: 1, shapes: [{ rect: { left: 0.1, top: 0.1, width: 0.2, height: 0.1, raw } }] },
      ],
    };
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api({
          notesGetImageOcclusion: () => Promise.resolve({ status: "ok", data: read }),
          notesUpdateImageOcclusion: update as never,
        })}
        imageUrl={(f) => `/m/${f}`}
      />,
    );
    const mask = await screen.findByRole(
      "button",
      { name: /^Rectangle 1, group/ },
      { timeout: 10_000 },
    );
    mask.focus();
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.type(screen.getByRole("textbox", { name: "Header" }), " mine");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    const [id, sent, base] = update.mock.calls[0] as unknown as [
      number,
      ImageOcclusionNote,
      ImageOcclusionNote,
    ];
    expect([id, sent.header, base]).toEqual([5, "H mine", read]);
    // The moved shape still says what it was read from.
    const moved = sent.occlusions[0]?.shapes[0];
    expect(moved).toMatchObject({ rect: { left: 0.1, raw } });
    expect(moved).not.toEqual(read.occlusions[0]?.shapes[0]);
  });

  it("says what is wrong with a note type that has too few fields", async () => {
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api({
          notesGetImageOcclusion: () =>
            Promise.resolve({
              status: "error",
              error: {
                kind: "InvalidInput",
                message: "x",
                details: { reason: "occlusionFields" },
              },
            }),
        })}
      />,
    );
    expect(await screen.findByRole("alert", {}, { timeout: 10_000 })).toHaveTextContent(
      "needs four fields: Occlusion, Image, Header and Back Extra",
    );
  });

  it("loads, edits and saves the note", async () => {
    const update = vi.fn(() => Promise.resolve({ status: "ok", data: { changes: {} } }));
    const onSaved = vi.fn();
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api({ notesUpdateImageOcclusion: update as never })}
        imageUrl={(f) => `/m/${f}`}
        onSaved={onSaved}
      />,
    );
    await screen.findByRole("button", { name: /^Rectangle 1, group/ }, { timeout: 10_000 });
    screen.getByRole("button", { name: /^Rectangle 1, group/ }).focus();
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(update).toHaveBeenCalledWith(
      5,
      expect.objectContaining({ image: "heart.png", header: "H" }),
      note,
    );
  });

  it("names Header and Back extra with visible labels", async () => {
    renderThemed(<OcclusionNoteEditor target={{ kind: "edit", noteId: 5 }} api={api()} />);
    for (const name of ["Header", "Back extra"]) {
      const field = await screen.findByRole("textbox", { name }, { timeout: 10_000 });
      expect(screen.getByText(name, { selector: "label" })).toBeVisible();
      expect(field).not.toHaveAttribute("placeholder");
      expect(field).not.toHaveAttribute("aria-label");
    }
  });

  it("shows an error and a retry when loading fails", async () => {
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api({
          notesGetImageOcclusion: () =>
            Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
        })}
      />,
    );
    expect(await screen.findByRole("alert", {}, { timeout: 10_000 })).toHaveTextContent(
      "Couldn’t load",
    );
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });

  it("Try Again loads again and opens the note, with the focus on the picture", async () => {
    let answer: (r: unknown) => void = () => undefined;
    const get = vi
      .fn()
      .mockResolvedValueOnce({ status: "error", error: { kind: "Db", message: "x" } })
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api({ notesGetImageOcclusion: get as never })}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Try Again" }, { timeout: 10_000 }),
    );
    expect(get).toHaveBeenCalledTimes(2);
    // Loading: the old error is gone before the answer is there.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => {
      answer({ status: "ok", data: note });
    });
    expect(await screen.findByRole("textbox", { name: "Header" })).toHaveValue("H");
    expect(screen.getByRole("group", { name: "Image with occlusion masks" })).toHaveFocus();
  });

  it("a retry that fails shows the error again, and its Try Again works", async () => {
    const failed = { status: "error", error: { kind: "Db", message: "x" } };
    const get = vi
      .fn()
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(failed)
      .mockResolvedValue({ status: "ok", data: note });
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api({ notesGetImageOcclusion: get as never })}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Try Again" }, { timeout: 10_000 }),
    );
    await waitFor(() => {
      expect(get).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load");
      expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
    });
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("textbox", { name: "Header" })).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(3);
  });

  describe("the focus when the first picture arrives (G34)", () => {
    const chosen = async () => {
      let store: () => void = () => undefined;
      renderThemed(
        <OcclusionNoteEditor
          target={{ kind: "add", deckId: 1, note: { ...note, image: "", occlusions: [] } }}
          api={api()}
          imageUrl={(f) => `/m/${f}`}
          onImage={() =>
            new Promise((resolve) => {
              store = () => {
                resolve({ status: "ok", filename: "cat.png" });
              };
            })
          }
        />,
      );
      const button = await screen.findByRole("button", { name: "Choose Image…" });
      act(() => {
        button.focus();
      });
      fireEvent.change(screen.getByLabelText("Choose Image…", { selector: "input" }), {
        target: { files: [new File(["x"], "cat.png", { type: "image/png" })] },
      });
      return () => {
        store();
      };
    };

    it("goes from Choose Image to the canvas", async () => {
      const store = await chosen();
      store();
      const canvas = await screen.findByRole("group", { name: "Image with occlusion masks" });
      await waitFor(() => {
        expect(canvas).toHaveFocus();
      });
    });

    it("stays where the user has put it meanwhile", async () => {
      const store = await chosen();
      const header = screen.getByRole("textbox", { name: "Header" });
      act(() => {
        header.focus();
      });
      store();
      await screen.findByRole("group", { name: "Image with occlusion masks" });
      expect(header).toHaveFocus();
    });
  });

  it("nothing can be drawn or typed during a save; a failed one gives the note back", async () => {
    let finish: () => void = () => undefined;
    const update = () =>
      new Promise((resolve) => {
        finish = () => {
          resolve({ status: "error", error: { kind: "Db", message: "x" } });
        };
      });
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api({ notesUpdateImageOcclusion: update as never })}
      />,
    );
    const mask = await screen.findByRole(
      "button",
      { name: /^Rectangle 1, group/ },
      { timeout: 10_000 },
    );
    const header = screen.getByRole("textbox", { name: "Header" });
    expect(mask.closest("[inert]")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mask.closest("[inert]")).not.toBeNull();
    expect(header.closest("[inert]")).not.toBeNull();
    act(finish);
    expect(await screen.findByText(/Couldn’t save/)).toBeInTheDocument();
    expect(mask.closest("[inert]")).toBeNull();
  });

  it("Replace Image that fails says why beside the old picture, until one works", async () => {
    const mediaAddFile = vi
      .fn<MediaApi["mediaAddFile"]>()
      .mockResolvedValueOnce({ status: "error", error: { kind: "Io", message: "disk" } })
      .mockResolvedValue({ status: "ok", data: "new.png" });
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={api()}
        imageUrl={(f) => `/m/${f}`}
        onImage={(file) => storeOcclusionImage(file, { mediaAddFile })}
      />,
    );
    const drop = async (file: File) => {
      fireEvent.drop(await screen.findByRole("group", { name: S.title }, { timeout: 10_000 }), {
        dataTransfer: { files: [file] },
      });
    };
    const picture = () => document.querySelector("img")?.getAttribute("src");
    const big = new File(["x"], "big.png", { type: "image/png" });
    Object.defineProperty(big, "size", { value: MAX_MEDIA_FILE_BYTES + 1 });
    await drop(big);
    expect(await screen.findByRole("alert")).toHaveTextContent("Files over 100 MB can’t be added.");
    expect(mediaAddFile).not.toHaveBeenCalled();
    await drop(new File(["x"], "odd.xyz", { type: "image/x-odd" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/isn’t an image/);
    });
    await drop(new File(["x"], "a.png", { type: "image/png" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("The picture couldn’t be added.");
    });
    expect(picture()).toBe("/m/heart.png");
    await drop(new File(["x"], "a.png", { type: "image/png" }));
    await waitFor(() => {
      expect(picture()).toBe("/m/new.png");
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the editor and says so when saving fails", async () => {
    renderThemed(<OcclusionNoteEditor target={{ kind: "edit", noteId: 5 }} api={api()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Save" }, { timeout: 10_000 }));
    expect(await screen.findByText(/Couldn’t save/)).toBeInTheDocument();
  });
});

// AW-WORK-c3 (DESIGN_SYSTEM §2.2, §5.4): the new type map, the 12 px floor, and a canvas that
// does not move (e2e/occlusion-editor.spec.ts checks mask positions).
const OLD_TYPE =
  /(^|\s)(text-(body|callout|footnote|headline|subheadline|title-\d|large-title|numeral-xl)|shadow-raised|text-\[\d+(\.\d+)?px\])(\s|$)/;

function oldTokenClasses(root: Element): string[] {
  return [root, ...Array.from(root.querySelectorAll("*"))]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TYPE.test(c));
}

describe("OcclusionEditor look (AW-WORK-c3)", () => {
  it("uses no old type token anywhere in the editor", async () => {
    setup();
    await userEvent.click(screen.getByRole("radio", { name: "Polygon" }));
    expect(screen.getByText(/Click to add points/)).toBeInTheDocument();
    expect(oldTokenClasses(document.body)).toEqual([]);
  });

  it("uses no old type token in the empty side panel", () => {
    setup([]);
    expect(oldTokenClasses(document.body)).toEqual([]);
  });

  it("sets the side panel header in ui semibold and hints in fine", () => {
    setup([]);
    expect(screen.getByRole("heading", { name: "Masks" })).toHaveClass("text-ui", "font-semibold");
    expect(screen.getByText(/^No masks yet/)).toHaveClass("text-fine");
  });

  it("keeps the canvas geometry classes as they were before the restyle", () => {
    setup();
    const svg = screen.getByRole("group", { name: "Image with occlusion masks" });
    const stage = svg.parentElement;
    const scroller = stage?.parentElement;
    const img = stage?.querySelector("img");
    // Snapshot taken before AW-WORK-c3; the red line forbids changing any of these.
    expect(scroller?.getAttribute("class")).toBe(
      "min-h-0 min-w-0 flex-1 overflow-auto rounded-md border border-separator bg-fill-3 p-2",
    );
    expect(stage?.getAttribute("class")).toBe("relative mx-auto");
    expect(img?.getAttribute("class")).toBe("block h-auto w-full select-none");
    expect(svg.getAttribute("class")).toBe("absolute inset-0 size-full touch-none");
  });
});

describe("OcclusionNoteEditor look (AW-WORK-c3)", () => {
  const note: ImageOcclusionNote = {
    image: "heart.png",
    occlusions: two,
    header: "H",
    backExtra: "",
    tags: [],
    occludeInactive: true,
  };

  it("uses no old type token in the load error", async () => {
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={{
          ...commands,
          notesGetImageOcclusion: () =>
            Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
        }}
      />,
    );
    await screen.findByRole("alert", {}, { timeout: 10_000 });
    expect(oldTokenClasses(document.body)).toEqual([]);
  });

  it("uses no old type token around the save row, also after a failed save", async () => {
    renderThemed(
      <OcclusionNoteEditor
        target={{ kind: "edit", noteId: 5 }}
        api={{
          ...commands,
          notesGetImageOcclusion: () => Promise.resolve({ status: "ok", data: note }),
          notesUpdateImageOcclusion: () =>
            Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
        }}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Save" }, { timeout: 10_000 }));
    expect(await screen.findByText(/Couldn’t save/)).toBeInTheDocument();
    expect(oldTokenClasses(document.body)).toEqual([]);
  });
});
