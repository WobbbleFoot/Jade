/**
 * Gallery entries for the deck description editor (P12.08), registered through
 * `OPTIONS_SECTIONS` (`options/gallery.tsx`). The other extras components are retired and stay
 * out of the gallery (A-RETIRED-TESTS).
 */
import type { ReactNode } from "react";
import { commands } from "../../../ipc/bindings";
import type { GallerySection } from "../../dev-gallery/layout";
import { withNormal } from "../logic";
import { DeckDescription, type DescriptionApi } from "./DeckDescription";

const never: DescriptionApi = new Proxy<DescriptionApi>(commands, {
  get: () => () => new Promise(() => undefined),
});
const failing: DescriptionApi = new Proxy<DescriptionApi>(commands, {
  get: () => () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
});

/** A Markdown description that is one very long unbroken run, then a long heading and list. */
const WORST_TEXT = [
  `# ${"Ünbrokenheadingwithoutanyspaces".repeat(6)}`,
  `https://example.com/${"a-very-long-path-segment/".repeat(20)}`,
  "超長い説明文".repeat(40),
  ...Array.from({ length: 30 }, (_, i) => `- Item ${String(i + 1)} 🧠 ${"word ".repeat(12)}`),
].join("\n");

const worst: DescriptionApi = {
  ...commands,
  decksGet: async (id) => {
    const r = await commands.decksGet(id);
    if (r.status === "error" || r.data === null) return r;
    return {
      status: "ok",
      data: withNormal(r.data, { description: WORST_TEXT, markdownDescription: true }),
    };
  },
};

const frame = (node: ReactNode) => <div className="w-full max-w-xl p-4">{node}</div>;
const section = (id: string, title: string, render: () => ReactNode): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render,
});

export const EXTRAS_SECTIONS: GallerySection[] = [
  section("deck-description-editor", "Deck description", () =>
    frame(<DeckDescription deckId={1} />),
  ),
  section("deck-description-editor-loading", "Deck description — loading", () =>
    frame(<DeckDescription deckId={1} api={never} />),
  ),
  section("deck-description-editor-error", "Deck description — error", () =>
    frame(<DeckDescription deckId={1} api={failing} />),
  ),
  section("deck-description-editor-worst", "Deck description — worst case", () =>
    frame(<DeckDescription deckId={1} api={worst} />),
  ),
];
