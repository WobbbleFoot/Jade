/**
 * Gallery entries for deck options (P11.11). Registration in `dev-gallery/registry.ts` is
 * master-owned: add `...OPTIONS_SECTIONS` there. Uses the mock backend (deck 1 = Default);
 * error, slow and worst-case variants inject a custom api.
 */
import type { ReactNode } from "react";
import type { GallerySection } from "../dev-gallery/layout";
import { commands } from "../../ipc/bindings";
import { type OptionsApi, useDeckOptions } from "./api";
import { CustomScript } from "./CustomScript";
import { DeckOptions } from "./DeckOptions";
import { FilteredDeck } from "./DeckOptionsWindow";
import { EXTRAS_SECTIONS } from "./extras/gallery";

const failing: OptionsApi = new Proxy<OptionsApi>(commands, {
  get: () => () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
});

const never: OptionsApi = new Proxy<OptionsApi>(commands, {
  get: () => () => new Promise(() => undefined),
});

/** Many presets with very long names, one used by thousands of decks. */
const worstCase: OptionsApi = {
  ...commands,
  decksConfigAll: async () => {
    const r = await commands.decksConfigAll();
    if (r.status === "error") return r;
    const base = r.data[0];
    if (!base) return r;
    const extra = Array.from({ length: 40 }, (_, i) => ({
      config: {
        ...base.config,
        id: 10_000 + i,
        name: `An exceptionally long preset name for medical school block ${String(i)}`,
      },
      useCount: i,
    }));
    return { status: "ok", data: [{ ...base, useCount: 12_345 }, ...extra] };
  },
};

/** One preset, used only here: the emptiest realistic presets list. */
const emptyPresets: OptionsApi = {
  ...commands,
  decksConfigAll: async () => {
    const r = await commands.decksConfigAll();
    if (r.status === "error") return r;
    return { status: "ok", data: r.data.slice(0, 1).map((p) => ({ ...p, useCount: 1 })) };
  },
};

/** The workload preview is unavailable and optimising finds too little data. */
const fsrsDegraded: OptionsApi = {
  ...commands,
  schedulerFsrsSimulate: () =>
    Promise.resolve({ status: "error", error: { kind: "Internal", message: "gallery" } }),
  schedulerFsrsComputeParams: () =>
    Promise.resolve({
      status: "ok",
      data: { params: [], fsrsItems: 12, notEnoughData: true },
    }),
};

const SAMPLE_SCRIPT = `// Give Easy a little extra time on cards with many lapses.
const lapses = customData.lapses ?? 0;
if (lapses > 3) {
  states.easy.normal.review.scheduledDays += 1;
}
`;

const withScript = (script: string): OptionsApi => ({
  ...commands,
  schedulerCustomScriptGet: () => Promise.resolve({ status: "ok", data: script }),
});

/** 100 KB of very long lines, right-to-left and emoji text, and markup that must stay text. */
const WORST_SCRIPT = (() => {
  const head = [
    "<img src=x onerror=alert(1)> </textarea><script>alert(2)</script>",
    "// مرحبا بالعالم 😀 日本語のコメント",
  ].join("\n");
  const line = `// ${"unbroken-".repeat(1500)}\n`;
  let text = `${head}\n`;
  while (new TextEncoder().encode(text + line).length <= 100 * 1024) text += line;
  return text;
})();

const scriptLoadFails: OptionsApi = {
  ...commands,
  schedulerCustomScriptGet: () =>
    Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
};

/** A deep path, then one word with no place to break. */
const LONG_DECK = `Medicine::Anatomy::Upper limb::Brachial plexus::${"Interossei".repeat(8)}`;

const today = () => Promise.resolve(400);

const frame = (node: ReactNode) => (
  <div className="flex h-[40rem] w-full max-w-3xl overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

/**
 * Only the Custom scheduling section, on the real controller: it is last on the page, below the
 * fixed-height frame of a whole-screen tile, so a whole screen would picture other sections.
 */
function ScriptSection({ api }: { api: OptionsApi }) {
  const c = useDeckOptions(api, 1, today);
  return (
    <div className="w-full max-w-2xl bg-window p-5">
      <CustomScript script={c.script} saving={false} />
    </div>
  );
}

const section = (id: string, title: string, render: () => ReactNode): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render,
});

export const OPTIONS_SECTIONS: GallerySection[] = [
  section("deck-options", "Deck options", () =>
    frame(<DeckOptions deckId={1} today={today} onClose={() => undefined} />),
  ),
  section("deck-options-empty", "Deck options — single preset", () =>
    frame(<DeckOptions deckId={1} api={emptyPresets} today={today} />),
  ),
  section("deck-options-worst", "Deck options — worst case", () =>
    frame(<DeckOptions deckId={1} api={worstCase} today={today} />),
  ),
  section("deck-options-fsrs-degraded", "Deck options — FSRS preview unavailable", () =>
    frame(<DeckOptions deckId={1} api={fsrsDegraded} today={today} />),
  ),
  // Custom scheduling (CUSTOM-SCRIPT-UI): a script, the 100 KB worst case and a failed load.
  section("deck-options-script-sample", "Deck options — custom scheduling with a script", () => (
    <ScriptSection api={withScript(SAMPLE_SCRIPT)} />
  )),
  section(
    "deck-options-script-worst",
    "Deck options — custom scheduling worst case (100 KB)",
    () => <ScriptSection api={withScript(WORST_SCRIPT)} />,
  ),
  section("deck-options-script-load-failed", "Deck options — custom scheduling load failed", () => (
    <ScriptSection api={scriptLoadFails} />
  )),
  // The window's answer for a filtered deck, which has no options here.
  section("deck-options-filtered", "Deck options — filtered deck", () =>
    frame(<FilteredDeck name="Cram" />),
  ),
  section("deck-options-filtered-worst", "Deck options — filtered deck, long name", () =>
    frame(<FilteredDeck name={LONG_DECK} />),
  ),
  section("deck-options-loading", "Deck options — loading", () =>
    frame(<DeckOptions deckId={1} api={never} />),
  ),
  section("deck-options-error", "Deck options — error", () =>
    frame(<DeckOptions deckId={1} api={failing} />),
  ),
  ...EXTRAS_SECTIONS,
];
