import { type GallerySection } from "./layout";

/**
 * The apple.com type scale (DESIGN_SYSTEM §2.2), one row per token: its name, its size and what it
 * is for, then a sample. Tracking is tuned by eye here (Inter on Windows and Linux; on macOS the
 * same page renders in the system font, where the tokens add no tracking).
 */
const SCALE: readonly { token: string; className: string; spec: string; sample: string }[] = [
  {
    token: "display",
    className: "text-display tabular-nums",
    spec: "48 / 52 · 600 · numerals, onboarding and done headlines",
    sample: "1,284 cards",
  },
  {
    token: "screen-title",
    className: "text-screen-title",
    spec: "40 / 44 · 600 · the one title of a screen",
    sample: "Good morning",
  },
  {
    token: "section-title",
    className: "text-section-title",
    spec: "28 / 32 · 600 · sections, dialogs, windows",
    sample: "Coming up this week",
  },
  {
    token: "tile-title",
    className: "text-tile-title",
    spec: "21 / 25 · 600 · the title of a tile",
    sample: "Decks",
  },
  {
    token: "lead",
    className: "text-lead",
    spec: "21 / 29 · 400 · the sentence under a title",
    sample: "9 to review, 5 new, about 3 minutes.",
  },
  {
    token: "reading",
    className: "text-reading",
    spec: "17 / 25 · 400 · content on every screen",
    sample: "Japanese vocabulary from the N4 list",
  },
  {
    token: "ui",
    className: "text-ui",
    spec: "14 / 20 · 400 · chrome and labels",
    sample: "To review · Learning · New",
  },
  {
    token: "fine",
    className: "text-fine",
    spec: "12 / 16 · 400 · hints, key hints, chart ticks",
    sample: "Press Space to show the answer",
  },
];

function TypeScale() {
  return (
    <div className="@container flex w-full flex-col gap-8">
      <dl className="flex flex-col gap-5">
        {SCALE.map(({ token, className, spec, sample }) => (
          <div key={token} className="flex flex-col gap-1">
            <dt className="text-fine text-label-2">
              <code className="font-mono">{`text-${token}`}</code>
              {` · ${spec}`}
            </dt>
            <dd className={`${className} text-label`}>{sample}</dd>
          </div>
        ))}
      </dl>
      <div className="flex max-w-measure flex-col gap-3">
        <h3 className="text-section-title text-balance text-label">
          How a paragraph reads at the content size
        </h3>
        <p className="text-reading text-pretty text-label">
          Spaced repetition shows you a card just before you would forget it. Each time you remember
          it, the wait before the next review grows, so a few minutes a day keeps thousands of facts
          within reach. <span className="font-semibold">Emphasis</span> uses the semibold weight of
          the same size, and secondary text takes the second label colour.
        </p>
        <p className="text-ui text-label-2">
          Labels, legends and other secondary text sit one step down, at the chrome size.
        </p>
        <p className="text-fine text-label-2">The smallest text in the app is this hint size.</p>
      </div>
    </div>
  );
}

export const TYPE_SECTIONS: GallerySection[] = [
  {
    id: "type",
    title: "Type scale",
    group: "Structure",
    covers: [],
    render: () => <TypeScale />,
  },
];
