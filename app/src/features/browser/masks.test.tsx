/**
 * BROWSE-WIRE #30: masks of an Image Occlusion note are edited from Browse. A note made in the reference app
 * keeps every mask it isn't asked to change, ovals included: the shapes below are the ones core
 * reads from the real package (`io_shapes.apkg`, crates/core .../export/io_tests.rs).
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import {
  commands,
  type ImageOcclusionNote,
  type Note,
  type Notetype,
  type OpChangesEvent,
} from "../../ipc/bindings";
import { changes } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import type { BrowserApi } from "./api";
import { InspectorEditor } from "./InspectorEditor";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const NOTE = 42;
const ANKI: ImageOcclusionNote = {
  image: "heart.png",
  occlusions: [
    {
      ordinal: 0,
      shapes: [{ text: { left: 0.75, top: 0.1, text: "Vein", scale: 2, fs: 0.05 } }],
    },
    {
      ordinal: 1,
      shapes: [{ rect: { left: 0.5, top: 0.1, width: 0.2, height: 0.1, angle: "1250" } }],
    },
    {
      ordinal: 2,
      shapes: [{ ellipse: { left: 0.1, top: 0.1, rx: 0.1, ry: 0.1, fill: "#00ff00" } }],
    },
    {
      ordinal: 3,
      shapes: [
        {
          polygon: {
            points: [
              [0.6, 0.6],
              [0.8, 0.6],
              [0.8, 0.8],
            ],
          },
        },
      ],
    },
    { ordinal: 4, shapes: [{ rect: { left: 0.1, top: 0.8, width: 0.1, height: 0.1 } }] },
  ],
  header: "Heart",
  backExtra: "see p. 4",
  tags: ["anatomy"],
  occludeInactive: true,
};

beforeAll(async () => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  Element.prototype.setPointerCapture = () => undefined;
  await import("../editor/occlusion/OcclusionNoteEditor");
});
beforeEach(() => {
  mockWindows("main");
  installMockIpc("?dataset=typical");
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

async function open(stockKind: "imageOcclusion" | null = "imageOcclusion") {
  const names = await commands.notetypesNames();
  const first = names.status === "ok" ? names.data[0]?.id : undefined;
  const got = first === undefined ? null : await commands.notetypesGet(first);
  if (got?.status !== "ok" || !got.data) throw new Error("no note type in the mock");
  const notetype: Notetype = {
    ...got.data,
    config: { ...got.data.config, originalStockKind: stockKind },
  };
  const w = { header: ANKI.header, reading: Promise.resolve() };
  const note = (): Note => ({
    id: NOTE,
    guid: "io",
    notetypeId: notetype.id,
    mtime: 1,
    usn: 0,
    tags: ANKI.tags,
    fields: notetype.fields.map((_, i) => (i === 0 ? w.header : "")),
    sortField: null,
    checksum: null,
  });
  const update = vi.fn<BrowserApi["notesUpdateImageOcclusion"]>((_id, next) => {
    w.header = next.header;
    return ok({ output: null, changes: changes("notes"), op: "updateNote", undoStep: 3 });
  });
  const api: BrowserApi = {
    ...commands,
    notesGet: () => w.reading.then(() => ok(note())),
    notetypesGet: () => ok(notetype),
    notesGetImageOcclusion: () => ok({ ...ANKI, header: w.header }),
    notesUpdateImageOcclusion: update,
  };
  const onSaved = vi.fn();
  renderThemed(
    <IpcQueryProvider client={createQueryClient()}>
      <InspectorEditor
        api={api}
        mode="notes"
        id={NOTE}
        revision={0}
        onSaved={onSaved}
        onDirty={() => undefined}
        controlRef={{ current: null }}
      />
    </IpcQueryProvider>,
  );
  await waitFor(
    () => {
      expect(screen.getAllByRole("textbox")[0]).toHaveTextContent("Heart");
    },
    { timeout: 10_000 },
  );
  return { w, api, update, onSaved };
}
const sheet = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Edit Masks…" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit Masks" });
  await within(dialog).findByRole("textbox", { name: "Header" });
  return dialog;
};

describe("Edit Masks in Browse", { timeout: 30_000 }, () => {
  it("another change to an imported note sends every mask back as it was", async () => {
    const t = await open();
    const dialog = await sheet();
    const header = within(dialog).getByRole("textbox", { name: "Header" });
    await userEvent.type(header, " (left)");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(t.update).toHaveBeenCalledTimes(1);
    });
    expect(t.update).toHaveBeenCalledWith(NOTE, { ...ANKI, header: "Heart (left)" });
    // The sheet goes, and the inspector shows the note as it is now.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getAllByRole("textbox")[0]).toHaveTextContent("Heart (left)");
    });
    expect(t.onSaved).toHaveBeenCalled();
  });

  it("nothing can be typed into the old text while the note is read again after the save", async () => {
    const t = await open();
    const dialog = await sheet();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Header" }), "!");
    let read: () => void = () => undefined;
    t.w.reading = new Promise<void>((resolve) => {
      read = resolve;
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    const field = () => document.querySelector('[data-field-index="0"]');
    expect(field()).toHaveTextContent("Heart");
    expect(field()?.closest(".gap-3[inert]")).not.toBeNull();
    read();
    await waitFor(() => {
      expect(field()).toHaveTextContent("Heart!");
    });
    expect(field()?.closest("[inert]")).toBeNull();
  });

  it("moving one mask leaves the others alone, the oval too", async () => {
    const t = await open();
    const dialog = await sheet();
    const mask = within(dialog).getByRole("button", { name: /^Rectangle \d+, group 4,/ });
    act(() => {
      mask.focus();
    });
    await userEvent.click(mask);
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(t.update).toHaveBeenCalledTimes(1);
    });
    const sent = t.update.mock.calls[0]?.[1].occlusions ?? [];
    expect(sent.slice(0, 4)).toEqual(ANKI.occlusions.slice(0, 4));
    expect(sent[4]).not.toEqual(ANKI.occlusions[4]);
  });

  it("closing with unsaved masks asks; a change elsewhere doesn't take them away", async () => {
    const t = await open();
    const dialog = await sheet();
    const header = within(dialog).getByRole("textbox", { name: "Header" });
    await userEvent.type(header, "!");
    // The note's own text changes in another window: the form behind starts again.
    t.w.header = "Heart, theirs";
    await act(async () => {
      await emit("op_changes", {
        changes: changes("notes", "noteText"),
        op: "updateNote",
        originWindow: "browse",
      } satisfies OpChangesEvent);
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(header).toBeInTheDocument();
    expect(header).toHaveValue("Heart!");
    await userEvent.keyboard("{Escape}");
    const question = await screen.findByRole("alertdialog", { name: "Discard your changes?" });
    await userEvent.click(within(question).getByRole("button", { name: "Keep Editing" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(header).toHaveValue("Heart!");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard Changes",
      }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(t.update).not.toHaveBeenCalled();
  });

  it("only Image Occlusion notes have the button", async () => {
    await open(null);
    expect(screen.queryByRole("button", { name: "Edit Masks…" })).toBeNull();
  });
});
