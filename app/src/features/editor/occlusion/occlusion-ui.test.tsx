import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { commands, type ImageOcclusionNote, type Occlusion } from "../../../ipc/bindings";
import { APP_NAME } from "../../../config/brand";
import { renderThemed } from "../../../design/testing";
import { OcclusionEditor } from "./OcclusionEditor";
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
    const input = screen.getByLabelText("Choose image…", { selector: "input" });
    const file = new File(["x"], "a.png", { type: "image/png" });
    await userEvent.upload(input, file);
    expect(onImage).toHaveBeenCalledWith(file);
  });

  it("shows the image error", () => {
    setup([], { imageSrc: null, imageError: true });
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
    await userEvent.click(screen.getByRole("button", { name: "Add polygon" }));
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
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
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
    );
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
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("keeps the editor and says so when saving fails", async () => {
    renderThemed(<OcclusionNoteEditor target={{ kind: "edit", noteId: 5 }} api={api()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Save" }, { timeout: 10_000 }));
    expect(await screen.findByText(/Couldn’t save/)).toBeInTheDocument();
  });
});
