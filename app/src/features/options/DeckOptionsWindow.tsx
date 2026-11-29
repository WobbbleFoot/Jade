/**
 * The Deck Options window (`?window=deck-options`). The window manager opens a window by kind
 * only (`windows_open`), so it cannot be told which deck: it shows the current deck, the one the
 * Deck Overview and the deck list make current before they open it (`decks_set_current`).
 * No current deck stored: the Default deck, which always exists.
 */
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { commands } from "../../ipc/bindings";
import { useAsync } from "../maintenance/api";
import { Loading } from "../maintenance/shared";
import { DeckOptions } from "./DeckOptions";
import { STRINGS } from "./strings";

/** The Default deck's id, present in every collection. */
const DEFAULT_DECK_ID = 1;
const CUR_DECK_KEY = "curDeck";

export function DeckOptionsWindow() {
  const [deck, reload] = useAsync(async () => {
    const r = await commands.configGetJson(CUR_DECK_KEY);
    if (r.status === "error") return r;
    return { status: "ok" as const, data: typeof r.data === "number" ? r.data : DEFAULT_DECK_ID };
  }, true);
  const w = STRINGS.window;

  if (deck.state === "error") {
    return (
      <div role="alert" className="flex h-full w-full flex-1 flex-col justify-center bg-window">
        <EmptyState
          title={w.errorTitle}
          description={w.errorBody}
          action={
            <Button
              onClick={() => {
                void reload();
              }}
            >
              {w.retry}
            </Button>
          }
        />
      </div>
    );
  }
  if (deck.state !== "ok") {
    return (
      <div className="flex h-full w-full flex-1 flex-col bg-window">
        <Loading label={w.loading} />
      </div>
    );
  }
  return <DeckOptions deckId={deck.data} />;
}
