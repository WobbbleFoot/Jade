/**
 * Browser inspector (Editor | Preview). The editor tab edits the active row's note, saved as you
 * type (`InspectorEditor`, BROWSE-EDIT); Preview renders the card through core inside the
 * sandboxed card frame (ADR-0006). Leaving a note (another row, several rows, Preview) waits for
 * the editor's `saveAll()`: until it lands the note stays on screen, and when it fails the user
 * stays on the note with its alert. Leaving again gives the edit up, with one toast. Closing the
 * window or going to another screen waits the same way, and asks when the save fails.
 */
import { useEffect, useRef, useState } from "react";
import { CardFrame } from "../../card-frame/CardFrame";
import { useAppearance } from "../../design/theme";
import { Alert } from "../../design/primitives/Dialog";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import type { BrowserMode } from "../../ipc/bindings";
import { currentWindowKind } from "../../platform";
import { useLeaveGuard } from "../../platform/leave";
import { EDIT_STRINGS } from "../editor/edit-strings";
import { Loading } from "../maintenance/shared";
import { useAsync } from "../maintenance/api";
import type { BrowserApi } from "./api";
import { type EditorControl, InspectorEditor, warnLost } from "./InspectorEditor";
import { STRINGS } from "./strings";

const PANEL = "flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto";

function Preview({ api, cardId }: { api: BrowserApi; cardId: number }) {
  const { resolved } = useAppearance();
  const [card] = useAsync(() => api.renderCard(cardId, { browser: true, partial: false }), true);
  if (card.state === "error") {
    return <EmptyState size="inline" title={STRINGS.inspector.loadFailed} />;
  }
  if (card.state !== "ok") return <Loading label={STRINGS.inspector.preview} />;
  return (
    <CardFrame
      card={card.data}
      side="answer"
      theme={resolved.scheme}
      platform={resolved.platform}
      autoplay={false}
      title={STRINGS.inspector.previewTitle}
      className="min-h-64 w-full flex-1"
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
  onSaved,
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
  /** The editor saved the note. */
  onSaved: () => void;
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

  // Closing the window, Quit or another screen: the edit is saved first, and only one that can't be
  // asks. (Another row is held below.)
  const leave = useLeaveGuard(dirty, {
    save: async () => {
      const editor = controlRef.current;
      const saved = await editor?.saveAll();
      if (editor?.gaveUp()) return "lost";
      return saved === "failed" ? "failed" : "saved";
    },
    onDiscard: () => controlRef.current?.forget(),
    // Its own window: the autosave ends each burst of typing, often just as the user closes.
    stay: currentWindowKind() === "browse",
  });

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
            onSaved={onSaved}
            onDirty={setDirty}
            controlRef={controlRef}
          />
        </TabPanel>
        <TabPanel value="preview" className={PANEL}>
          {shown.mode === "cards" ? (
            <Preview key={`${String(shown.id)}:${String(revision)}`} api={api} cardId={shown.id} />
          ) : (
            <EmptyState size="inline" title={s.previewNotes} />
          )}
        </TabPanel>
      </Tabs>
      <Alert
        open={leave.open}
        onOpenChange={(open) => {
          if (!open) leave.keep();
        }}
        destructive
        title={EDIT_STRINGS.discardTitle}
        message={EDIT_STRINGS.discardBody}
        confirmLabel={EDIT_STRINGS.discard}
        cancelLabel={EDIT_STRINGS.keepEditing}
        onConfirm={leave.discard}
      />
    </aside>
  );
}
