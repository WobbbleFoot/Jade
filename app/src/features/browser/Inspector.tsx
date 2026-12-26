/**
 * Browser inspector (Editor | Preview). The editor tab edits the active row's note, saved as you
 * type (`InspectorEditor`, BROWSE-EDIT); Preview renders the card through core inside the
 * sandboxed card frame (ADR-0006). Leaving a note (another row, several rows, Preview) waits for
 * the editor's `saveAll()`: until it lands the note stays on screen, and when it fails the user
 * stays on the note with its alert. Leaving again gives the edit up, with one toast.
 */
import { useEffect, useRef, useState } from "react";
import { useFrameChords } from "../../app-frame/useFrameChords";
import { CardFrame } from "../../card-frame/CardFrame";
import { openPreviewLink } from "../../card-frame/open-link";
import { useAppearance } from "../../design/theme";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import type { BrowserMode, NoteId } from "../../ipc/bindings";
import { Loading } from "../maintenance/shared";
import { useAsync } from "../maintenance/api";
import type { BrowserApi } from "./api";
import { type EditorControl, InspectorEditor, warnLost } from "./InspectorEditor";
import { STRINGS } from "./strings";

const PANEL = "flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto";

function Preview({
  api,
  cardId,
  revision,
  onFind,
}: {
  api: BrowserApi;
  cardId: number;
  /** Another value: the note may have changed, so the card is rendered again. */
  revision: string;
  onFind: () => void;
}) {
  const { resolved } = useAppearance();
  const onKey = useFrameChords(onFind);
  // With its id: `card` is still the last row's while the next one is read.
  const [card, , setCard, refresh] = useAsync(async () => {
    const r = await api.renderCard(cardId, { browser: true, partial: false });
    return r.status === "ok" ? { ...r, data: { cardId, rendered: r.data } } : r;
  }, false);
  useEffect(() => {
    void refresh((r) => {
      if (r.status === "error") setCard({ state: "error", error: r.error });
    });
  }, [cardId, revision, refresh, setCard]);
  if (card.state === "error") {
    return <EmptyState size="inline" title={STRINGS.inspector.loadFailed} />;
  }
  if (card.state !== "ok") return <Loading label={STRINGS.inspector.preview} />;
  return (
    <CardFrame
      // A card's script lives as long as its frame: a new one for each card (G2), kept while its
      // note is edited.
      key={card.data.cardId}
      card={card.data.rendered}
      side="answer"
      theme={resolved.scheme}
      platform={resolved.platform}
      autoplay={false}
      // The frame is this card's: its old text stays until the new one is drawn.
      keepPrevious
      title={STRINGS.inspector.previewTitle}
      className="min-h-64 w-full flex-1"
      onKey={onKey}
      onLinkOpen={openPreviewLink}
    />
  );
}

/** The row the inspector shows: a card or a note id, in the mode it was picked in. */
interface Target {
  mode: BrowserMode;
  id: number;
}
const keyOf = (t: Target | null) => (t === null ? "" : `${t.mode}:${String(t.id)}`);

export function Inspector({
  api,
  mode,
  selectedCount,
  activeId,
  failed = false,
  onRetry,
  revision,
  elsewhere,
  foreign,
  onSaved,
  onFind,
  onEditMasks,
}: {
  api: BrowserApi;
  mode: BrowserMode;
  selectedCount: number;
  activeId: number | null;
  /** The active row's cells could not be loaded. */
  failed?: boolean;
  /** Fetch the failed row again (the failed state's Try Again). */
  onRetry?: () => void;
  /** Bumped after an op in this window: the editor reads its note again. */
  revision: number;
  /** Bumped after notes changed in this window outside the Browser: the open one may have. */
  elsewhere: number;
  /** Bumped after another window changed notes: for the preview (the editor watches its note). */
  foreign: number;
  /** The editor saved the note. */
  onSaved: () => void;
  /** Mod+F with the card preview focused: to the search box. */
  onFind: () => void;
  /** "Edit Masks…" on an Image Occlusion note, saved by now. */
  onEditMasks: (noteId: NoteId) => void;
}) {
  const s = STRINGS.inspector;
  const wanted: Target | null =
    selectedCount > 1 || activeId === null || failed ? null : { mode, id: activeId };
  /** `held`: the note kept on screen while its edits are saved (or after that failed). */
  const [view, setView] = useState<{ wanted: Target | null; held: Target | null }>({
    wanted,
    held: null,
  });
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState("editor");
  const controlRef = useRef<EditorControl["current"]>(null);
  /** The user tried to leave and the save failed: the next try gives the edit up. */
  const refused = useRef(false);

  const wantedKey = keyOf(wanted);
  if (wantedKey !== keyOf(view.wanted)) {
    const before = view.held ?? view.wanted;
    const back = wantedKey === keyOf(before);
    setView({ wanted, held: dirty && !back && before !== null ? before : null });
  } else if (view.held !== null && !dirty) {
    // Saved (or nothing to save): the next note may load.
    setView({ wanted, held: null });
  }
  const heldKey = keyOf(view.held);
  useEffect(() => {
    if (heldKey === "") {
      refused.current = false;
      return;
    }
    if (!dirty) return;
    let live = true;
    void (controlRef.current?.saveAll() ?? Promise.resolve("none")).then((r) => {
      // A save that landed clears `dirty`, which lets the note go.
      if (!live || r !== "failed") return;
      if (!refused.current) {
        refused.current = true;
        return;
      }
      controlRef.current?.discard();
      warnLost();
      setView((v) => ({ ...v, held: null }));
    });
    return () => {
      live = false;
    };
  }, [heldKey, wantedKey, dirty]);

  const shown = view.held ?? wanted;
  if (shown === null && tab !== "editor") setTab("editor");
  if (shown === null) {
    if (selectedCount > 1) {
      return (
        <aside aria-label={s.tabs} className="flex h-full flex-col justify-center bg-content">
          <EmptyState
            size="inline"
            title={s.multiple(selectedCount)}
            description={s.multipleBody}
          />
        </aside>
      );
    }
    if (!failed) {
      return (
        <aside aria-label={s.tabs} className="flex h-full flex-col justify-center bg-content">
          <EmptyState size="inline" title={s.none} description={s.noneBody} />
        </aside>
      );
    }
    // One next step (DESIGN_SYSTEM principle 5): fetch the row again.
    return (
      <aside aria-label={s.tabs} className="flex h-full flex-col justify-center bg-content">
        <EmptyState
          size="inline"
          title={s.loadFailed}
          action={onRetry ? <Button onClick={onRetry}>{STRINGS.search.retry}</Button> : undefined}
        />
      </aside>
    );
  }
  return (
    <aside aria-label={s.tabs} className="flex h-full min-h-0 flex-col bg-content">
      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (next !== "preview" || !dirty) {
            setTab(next);
            return;
          }
          // The preview shows the card as saved: the edit is saved first.
          void (controlRef.current?.saveAll() ?? Promise.resolve("none")).then((r) => {
            if (r !== "failed") setTab(next);
          });
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="border-b border-separator px-3 pt-2">
          <TabList label={s.tabs}>
            <Tab value="editor">{s.editor}</Tab>
            <Tab value="preview">{s.preview}</Tab>
          </TabList>
        </div>
        <TabPanel value="editor" keepMounted className={PANEL}>
          <InspectorEditor
            api={api}
            mode={shown.mode}
            id={shown.id}
            revision={revision}
            elsewhere={elsewhere}
            onSaved={onSaved}
            onDirty={setDirty}
            controlRef={controlRef}
            onEditMasks={onEditMasks}
          />
        </TabPanel>
        <TabPanel value="preview" className={PANEL}>
          {shown.mode === "cards" ? (
            <Preview
              api={api}
              cardId={shown.id}
              revision={[revision, elsewhere, foreign].join(":")}
              onFind={onFind}
            />
          ) : (
            <EmptyState size="inline" title={s.previewNotes} />
          )}
        </TabPanel>
      </Tabs>
    </aside>
  );
}
