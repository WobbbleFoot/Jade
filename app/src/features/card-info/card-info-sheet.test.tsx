// EDITNOTE-OUTSIDE-STUDY: Card Info's Edit opens the edit sheet over the host, in the frame's
// overlay and in the Study screen alike. Card Info steps aside while it is open (one modal at a
// time) and comes back, with focus inside it, when the edit sheet closes.
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import CardInfoOverlay from "../../app-frame/CardInfoOverlay";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { mockCommands } from "../../ipc/bindings";
import { buildMockHandlers, installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { CardInfoSheet } from "./CardInfoSheet";

const REVIEW_CARD = 1_790_000_001_001;
const NOTE_ID = REVIEW_CARD - 1;

beforeAll(async () => {
  // jsdom has no layout for ProseMirror's range queries.
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  // The edit sheet is a lazy chunk; load it up front so a slow gate machine cannot race the dialog.
  await import("../editor/EditNoteSheet");
});
afterEach(() => {
  clearMocks();
});

/** A host like the frame: it owns `open` and renders the sheet beside a toast viewport. */
function Host({
  onSaved,
  onOpenChange,
}: {
  onSaved?: () => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <CardInfoSheet
        open={open}
        onOpenChange={(next) => {
          onOpenChange?.(next);
          setOpen(next);
        }}
        cardId={REVIEW_CARD}
        {...(onSaved ? { onNoteSaved: onSaved } : {})}
      />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </>
  );
}

function setup(props: Parameters<typeof Host>[0] = {}) {
  const bus = createCommandBus();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <Host {...props} />
    </CommandBusContext.Provider>,
  );
  return { user: userEvent.setup() };
}

async function typeInto(name: string, text: string) {
  const box = await screen.findByRole("textbox", { name }, { timeout: 10_000 });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("no editor");
  await act(async () => {
    editor.chain().focus().selectAll().insertContent(text).run();
    await Promise.resolve();
  });
}

const cardInfo = () => screen.queryByRole("dialog", { name: "Card Info" });
const editSheet = () => screen.queryByRole("dialog", { name: "Edit Note" });

async function openEdit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Edit Note" }));
  return screen.findByRole("dialog", { name: "Edit Note" });
}

describe("CardInfoSheet Edit", { timeout: 30_000 }, () => {
  beforeEach(() => {
    installMockIpc("?dataset=typical");
  });

  it("Edit opens the Edit Note dialog with the fields loaded, and Card Info steps aside", async () => {
    const { user } = setup();
    const sheet = await openEdit(user);
    expect(
      await within(sheet).findByRole("textbox", { name: "Front" }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(cardInfo()).not.toBeInTheDocument();
    });
  });

  it("Save calls notesUpdate, fires onNoteSaved, and Card Info returns with focus inside it", async () => {
    const { handlers } = buildMockHandlers("typical");
    const notesUpdate = vi.fn(handlers.notesUpdate);
    mockCommands({ ...handlers, notesUpdate });
    const onSaved = vi.fn();
    const { user } = setup({ onSaved });
    await openEdit(user);
    await typeInto("Front", "edited");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(notesUpdate).toHaveBeenCalledWith({
        note: expect.objectContaining({ id: NOTE_ID }) as unknown,
        fieldNames: ["Front", "Back"],
        base: expect.objectContaining({ tags: expect.any(Array) as unknown }) as unknown,
      });
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    const back = await screen.findByRole("dialog", { name: "Card Info" });
    expect(editSheet()).not.toBeInTheDocument();
    await waitFor(() => {
      expect(back.contains(document.activeElement)).toBe(true);
    });
  });

  it("Cancel returns to Card Info without saving", async () => {
    const { handlers } = buildMockHandlers("typical");
    const notesUpdate = vi.fn(handlers.notesUpdate);
    mockCommands({ ...handlers, notesUpdate });
    const onSaved = vi.fn();
    const { user } = setup({ onSaved });
    const sheet = await openEdit(user);
    await within(sheet).findByRole("textbox", { name: "Front" }, { timeout: 10_000 });
    await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("dialog", { name: "Card Info" })).toBeInTheDocument();
    expect(editSheet()).not.toBeInTheDocument();
    expect(notesUpdate).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("Esc closes only the edit sheet, and a dirty Esc asks to discard first", async () => {
    const onOpenChange = vi.fn();
    const { user } = setup({ onOpenChange });
    await openEdit(user);
    await typeInto("Front", "x");
    await user.keyboard("{Escape}");
    // The dirty form asks; neither sheet has gone yet.
    await user.click(await screen.findByRole("button", { name: "Discard Changes" }));
    expect(await screen.findByRole("dialog", { name: "Card Info" })).toBeInTheDocument();
    expect(editSheet()).not.toBeInTheDocument();
    // The host never saw "close" for Card Info: only the edit sheet closed.
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("a missing note shows the load-failed alert and Retry", async () => {
    const { handlers } = buildMockHandlers("typical");
    const notesGet = vi.fn(() => Promise.resolve({ status: "ok" as const, data: null }));
    mockCommands({ ...handlers, notesGet: notesGet as never });
    const { user } = setup();
    const sheet = await openEdit(user);
    const alert = await within(sheet).findByRole("alert");
    expect(alert).toHaveTextContent("This note couldn’t be loaded.");
    await user.click(within(alert).getByRole("button", { name: "Try Again" }));
    await waitFor(() => {
      expect(notesGet).toHaveBeenCalledTimes(2);
    });
  });

  it("the frame's CardInfoOverlay opens the edit sheet from Edit", async () => {
    const bus = createCommandBus();
    const dispatched: string[] = [];
    bus.subscribe((c) => dispatched.push(c.action));
    const user = userEvent.setup();
    renderThemed(
      <CommandBusContext.Provider value={bus}>
        <CardInfoOverlay open onOpenChange={() => undefined} cardId={REVIEW_CARD} />
      </CommandBusContext.Provider>,
    );
    const sheet = await openEdit(user);
    expect(
      await within(sheet).findByRole("textbox", { name: "Front" }, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(dispatched).not.toContain("editNote");
  });
});

// CARDINFO-BROWSE: Browse hands the host a `cid:<id>` search, from the sheet and from the frame's
// overlay alike. Without a host handler there is no Browse button (nothing could open it).
describe("CardInfoSheet Browse", { timeout: 30_000 }, () => {
  beforeEach(() => {
    installMockIpc("?dataset=typical");
  });

  function renderSheet(node: React.ReactNode) {
    const bus = createCommandBus();
    const dispatched: string[] = [];
    bus.subscribe((c) => dispatched.push(c.action));
    renderThemed(<CommandBusContext.Provider value={bus}>{node}</CommandBusContext.Provider>);
    return { dispatched, user: userEvent.setup() };
  }

  it("Browse calls onBrowse with the card's cid: search, and dispatches nothing", async () => {
    const onBrowse = vi.fn();
    const { dispatched, user } = renderSheet(
      <CardInfoSheet
        open
        onOpenChange={() => undefined}
        cardId={REVIEW_CARD}
        onBrowse={onBrowse}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Browse" }));
    expect(onBrowse).toHaveBeenCalledTimes(1);
    expect(onBrowse).toHaveBeenCalledWith(`cid:${REVIEW_CARD}`);
    expect(dispatched).toEqual([]);
  });

  it("without onBrowse the sheet has Edit but no Browse", async () => {
    renderSheet(<CardInfoSheet open onOpenChange={() => undefined} cardId={REVIEW_CARD} />);
    expect(await screen.findByRole("button", { name: "Edit Note" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Browse" })).not.toBeInTheDocument();
  });

  it("the frame's CardInfoOverlay passes onBrowse through", async () => {
    const onBrowse = vi.fn();
    const { user } = renderSheet(
      <CardInfoOverlay
        open
        onOpenChange={() => undefined}
        cardId={REVIEW_CARD}
        onBrowse={onBrowse}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Browse" }));
    expect(onBrowse).toHaveBeenCalledWith(`cid:${REVIEW_CARD}`);
  });
});
