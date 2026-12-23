/**
 * The Deck Options window (`?window=deck-options`). It shows the deck it was opened for
 * (`windowsTarget`). None named, or that deck is gone or can't be read: the current deck, the one
 * the Deck Overview and the deck list make current before they open it (`decks_set_current`). No
 * current deck stored: the Default deck, which always exists.
 *
 * Opened again for another deck while it is on screen, it switches to that deck, and asks first
 * if there are unsaved edits (`leaving`; the question is in DeckOptions).
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { commands, type DeckId } from "../../ipc/bindings";
import { leaving } from "../../platform/leave";
import { onWindowTarget } from "../../platform/windows";
import { type Result, useAsync } from "../maintenance/api";
import { Loading } from "../maintenance/shared";
import type { TodaySource } from "./api";
import { DeckOptions } from "./DeckOptions";
import { STRINGS } from "./strings";

/** The Default deck's id, present in every collection. */
const DEFAULT_DECK_ID = 1;
const CUR_DECK_KEY = "curDeck";

/** The deck this window was opened for, if it can be shown. */
async function targetDeck(): Promise<DeckId | null> {
  try {
    const target = await commands.windowsTarget();
    if (target.status === "error" || target.data === null) return null;
    const deck = await commands.decksGet(target.data.deck);
    return deck.status === "ok" && deck.data ? target.data.deck : null;
  } catch {
    return null;
  }
}

async function deckToShow(): Promise<Result<DeckId>> {
  const target = await targetDeck();
  if (target !== null) return { status: "ok", data: target };
  const r = await commands.configGetJson(CUR_DECK_KEY);
  if (r.status === "error") return r;
  return { status: "ok", data: typeof r.data === "number" ? r.data : DEFAULT_DECK_ID };
}

const schedulerToday: TodaySource = async () => {
  const r = await commands.schedulerToday();
  if (r.status === "error") throw new Error(r.error.message);
  return r.data;
};

export function DeckOptionsWindow() {
  const [deck, reload] = useAsync(deckToShow, false);
  const [reopened, setReopened] = useState(0);
  const w = STRINGS.window;
  const shown = useRef(deck);
  useEffect(() => {
    shown.current = deck;
  });

  // Listen first, then read, so a deck asked for while the page loads isn't missed.
  useEffect(() => {
    let live = true;
    let newest = 0;
    const openedAgain = async () => {
      const mine = ++newest;
      const wanted = await deckToShow().catch(() => null);
      if (!live || mine !== newest) return;
      const now = shown.current;
      if (now.state !== "ok") void reload();
      // Reloading reads the target again: the last deck asked for wins. The deck on screen is
      // read again too, once nothing in it is unsaved.
      else if (wanted?.status === "ok" && wanted.data !== now.data) {
        leaving(() => {
          void reload();
        });
      } else setReopened((n) => n + 1);
    };
    const listening = onWindowTarget(() => void openedAgain());
    const read = () => {
      if (live) void reload();
    };
    listening.then(read, read);
    return () => {
      live = false;
      listening.then((off: () => unknown) => off()).catch(() => undefined);
    };
  }, [reload]);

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
  return (
    <DeckOptions key={deck.data} deckId={deck.data} today={schedulerToday} reopened={reopened} />
  );
}
