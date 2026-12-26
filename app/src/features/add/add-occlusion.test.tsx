import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { renderThemed } from "../../design/testing";
import { ToastViewport } from "../../design/primitives";
import { commands, type Notetype } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { AddWindow } from "./AddWindow";
import type { AddApi } from "./api";

const IO_ID = 1_700_000_000_099;

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

/** The stock Image Occlusion note type, as core reports it. */
async function ioNotetype(): Promise<Notetype> {
  const base = await commands.notetypesGet(1_700_000_000_003);
  if (base.status !== "ok" || !base.data) throw new Error("no cloze fixture");
  return {
    ...base.data,
    id: IO_ID,
    name: "Image Occlusion",
    config: { ...base.data.config, originalStockKind: "imageOcclusion" },
  };
}

/** Commands whose one note type is Image Occlusion, and which store every picture as cat.png. */
async function ioApi() {
  const nt = await ioNotetype();
  const mediaAddFile = vi.fn<AddApi["mediaAddFile"]>(() =>
    Promise.resolve({ status: "ok" as const, data: "cat.png" }),
  );
  const api: AddApi = {
    ...commands,
    notetypesNames: () =>
      Promise.resolve({
        status: "ok" as const,
        data: [{ id: IO_ID, name: nt.name, useCount: 0 }],
      }),
    notetypesGet: () => Promise.resolve({ status: "ok" as const, data: nt }),
    notesNew: () =>
      Promise.resolve({
        status: "ok" as const,
        data: {
          id: 0,
          guid: "",
          notetypeId: IO_ID,
          mtime: 0,
          usn: 0,
          tags: [],
          fields: ["", ""],
          sortField: "",
          checksum: 0,
        },
      }),
    mediaAddFile,
  };
  return { api, mediaAddFile };
}

describe("Add window with the Image Occlusion note type", () => {
  it("shows the occlusion editor, stores the image as media and adds the note", async () => {
    const { api, mediaAddFile } = await ioApi();
    const add = vi.spyOn(commands, "notesAddImageOcclusion");
    renderThemed(
      <>
        <AddWindow api={api} />
        <ToastViewport label="Notifications" closeLabel="Dismiss" />
      </>,
    );
    // The plain field editor and its Add button are replaced by the occlusion editor.
    expect(
      await screen.findByText("Add an image to start", {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add" })).not.toBeInTheDocument();

    const input = screen.getByLabelText("Choose Image…", { selector: "input" });
    await userEvent.upload(
      input,
      new File([new Uint8Array([1, 2, 3])], "cat.png", { type: "image/png" }),
    );
    await waitFor(() => {
      expect(mediaAddFile).toHaveBeenCalledWith("cat.png", [1, 2, 3]);
    });

    const save = await screen.findByRole("button", { name: "Save" });
    await waitFor(() => {
      expect(save).toBeEnabled();
    });
    await userEvent.click(save);
    await waitFor(() => {
      expect(add).toHaveBeenCalledTimes(1);
    });
    const [note, deckId] = add.mock.calls[0] ?? [];
    expect(note?.image).toBe("cat.png");
    expect(deckId).toBe(1);
  });

  describe("the focus after Save (G34)", () => {
    /** A note with a picture whose save is on its way, and what ends that save. */
    const saving = async () => {
      const { api } = await ioApi();
      const real = commands.notesAddImageOcclusion;
      let end: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        end = resolve;
      });
      vi.spyOn(commands, "notesAddImageOcclusion").mockImplementation(async (...args) => {
        await held;
        return real(...args);
      });
      renderThemed(<AddWindow api={api} />);
      await screen.findByText("Add an image to start", {}, { timeout: 10_000 });
      await userEvent.upload(
        screen.getByLabelText("Choose Image…", { selector: "input" }),
        new File([new Uint8Array([1])], "cat.png", { type: "image/png" }),
      );
      const save = screen.getByRole("button", { name: "Save" });
      await waitFor(() => {
        expect(save).toBeEnabled();
      });
      await userEvent.click(save);
      return end;
    };

    it("goes to the next note's Choose Image", async () => {
      const end = await saving();
      end();
      const choose = await screen.findByRole("button", { name: "Choose Image…" });
      await waitFor(() => {
        expect(choose).toHaveFocus();
      });
    });

    it("stays where the user has put it meanwhile", async () => {
      const end = await saving();
      const deck = screen.getByRole("combobox", { name: "Deck" });
      act(() => {
        deck.focus();
      });
      end();
      await screen.findByRole("button", { name: "Choose Image…" });
      expect(deck).toHaveFocus();
    });
  });

  it("keeps the usual editor for other note types", async () => {
    renderThemed(<AddWindow />);
    expect(
      await screen.findByRole("textbox", { name: "Front" }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Add an image to start")).not.toBeInTheDocument();
  });
});
