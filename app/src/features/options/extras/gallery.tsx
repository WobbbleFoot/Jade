/** Gallery entries for deck extras (P12.08). Master registers `...EXTRAS_SECTIONS`. */
import { type ReactNode, useEffect, useState } from "react";
import { commands, type Deck } from "../../../ipc/bindings";
import type { GallerySection } from "../../dev-gallery/layout";
import { DeckActionsMenu } from "./DeckActionsMenu";
import { DeckDescription, type DescriptionApi } from "./DeckDescription";
import { ExportDeckDialog } from "./ExportDeckDialog";
import { TemplateDeckOverride } from "./TemplateDeckOverride";

const never: DescriptionApi = new Proxy<DescriptionApi>(commands, {
  get: () => () => new Promise(() => undefined),
});
const failing: DescriptionApi = new Proxy<DescriptionApi>(commands, {
  get: () => () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
});

const frame = (node: ReactNode) => <div className="w-full max-w-xl p-4">{node}</div>;
const section = (id: string, title: string, render: () => ReactNode): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render,
});

function WithDecks({ children }: { children: (decks: Deck[]) => ReactNode }) {
  const [decks, setDecks] = useState<Deck[] | null>(null);
  useEffect(() => {
    void commands.decksGetAll().then((r) => {
      setDecks(r.status === "ok" ? r.data : []);
    });
  }, []);
  return decks === null ? null : children(decks);
}

function Override({ long }: { long?: boolean }) {
  const [v, setV] = useState<number | null>(long ? 99_999 : null);
  return (
    <WithDecks>
      {(decks) => (
        <TemplateDeckOverride
          value={v}
          onChange={setV}
          decks={
            long
              ? decks.map((d) => ({ ...d, name: `${d.name} — ${"very long name ".repeat(6)}` }))
              : decks
          }
        />
      )}
    </WithDecks>
  );
}

function FirstDeck({ children }: { children: (deck: Deck) => ReactNode }) {
  return <WithDecks>{(decks) => (decks[0] ? children(decks[0]) : null)}</WithDecks>;
}

export const EXTRAS_SECTIONS: GallerySection[] = [
  section("deck-description", "Deck description", () => frame(<DeckDescription deckId={1} />)),
  section("deck-description-loading", "Deck description — loading", () =>
    frame(<DeckDescription deckId={1} api={never} />),
  ),
  section("deck-description-error", "Deck description — error", () =>
    frame(<DeckDescription deckId={1} api={failing} />),
  ),
  section("template-override", "Template deck override", () => frame(<Override />)),
  section("template-override-worst", "Template deck override — deleted deck, long names", () =>
    frame(<Override long />),
  ),
  section("deck-actions", "Deck actions menu", () =>
    frame(<FirstDeck>{(deck) => <DeckActionsMenu deck={deck} />}</FirstDeck>),
  ),
  section("deck-export", "Deck export dialog", () =>
    frame(
      <FirstDeck>
        {(deck) => <ExportDeckDialog deck={deck} open={true} onOpenChange={() => undefined} />}
      </FirstDeck>,
    ),
  ),
];
