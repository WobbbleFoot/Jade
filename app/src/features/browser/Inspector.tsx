/**
 * Browser inspector (Editor | Preview). The editor tab shows the active row's columns read-only
 * until in-context editing lands (P11.08); Preview renders the card through core inside the
 * sandboxed card frame (ADR-0006).
 */
import { CardFrame } from "../../card-frame/CardFrame";
import { useAppearance } from "../../design/theme";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import type { BrowserMode, BrowserRow } from "../../ipc/bindings";
import { Loading } from "../maintenance/shared";
import { useAsync } from "../maintenance/api";
import type { BrowserApi } from "./api";
import { formatCell } from "./cells";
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

export function Inspector({
  api,
  mode,
  selectedCount,
  activeId,
  row,
  failed = false,
  onRetry,
  columns,
}: {
  api: BrowserApi;
  mode: BrowserMode;
  selectedCount: number;
  activeId: number | null;
  row: BrowserRow | null;
  /** The active row's cells could not be loaded. */
  failed?: boolean;
  /** Fetch the failed row again (the failed state's Try Again). */
  onRetry?: () => void;
  columns: readonly string[];
}) {
  const s = STRINGS.inspector;
  if (selectedCount > 1) {
    return (
      <aside aria-label={s.tabs} className="flex h-full flex-col justify-center bg-content">
        <EmptyState size="inline" title={s.multiple(selectedCount)} description={s.multipleBody} />
      </aside>
    );
  }
  if (activeId === null) {
    return (
      <aside aria-label={s.tabs} className="flex h-full flex-col justify-center bg-content">
        <EmptyState size="inline" title={s.none} description={s.noneBody} />
      </aside>
    );
  }
  if (failed) {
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
      <Tabs defaultValue="editor" className="flex min-h-0 flex-1 flex-col">
        <div className="border-b border-separator px-3 pt-2">
          <TabList label={s.tabs}>
            <Tab value="editor">{s.editor}</Tab>
            <Tab value="preview">{s.preview}</Tab>
          </TabList>
        </div>
        <TabPanel value="editor" className={PANEL}>
          <dl className="flex flex-col gap-3 p-3">
            {columns.map((label, i) => (
              <div key={label} className="flex flex-col gap-0.5">
                <dt className="text-footnote text-label-2">{label}</dt>
                <dd className="text-body break-words text-label">
                  {formatCell(row?.cells[i]?.value).text}
                </dd>
              </div>
            ))}
          </dl>
          <p className="px-3 pb-3 text-footnote text-label-2">{s.readOnly}</p>
        </TabPanel>
        <TabPanel value="preview" className={PANEL}>
          {mode === "cards" ? (
            <Preview key={activeId} api={api} cardId={activeId} />
          ) : (
            <EmptyState size="inline" title={s.previewNotes} />
          )}
        </TabPanel>
      </Tabs>
    </aside>
  );
}
