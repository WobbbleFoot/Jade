/**
 * The bundled sample content (P11.17). It is created through core (`notes_add`), never
 * scheduled here: the cards start as ordinary new cards.
 *
 * Licence: all text below is original to this project and released under CC0 1.0 (public
 * domain dedication). The capitals are plain facts.
 */
import type { AppError } from "../../ipc/bindings";
import type { OnboardingApi } from "./api";

export const SAMPLE_LICENCE = "CC0-1.0";
export const CAPITALS_DECK = "Sample::World capitals";
export const GUIDE_DECK = "Sample::Learn the app";

type Pair = readonly [front: string, back: string];

export const CAPITALS: readonly Pair[] = [
  ["Capital of France?", "Paris"],
  ["Capital of Japan?", "Tokyo"],
  ["Capital of Brazil?", "Brasília"],
  ["Capital of Canada?", "Ottawa"],
  ["Capital of Australia?", "Canberra"],
  ["Capital of Egypt?", "Cairo"],
  ["Capital of Kenya?", "Nairobi"],
  ["Capital of Argentina?", "Buenos Aires"],
  ["Capital of Norway?", "Oslo"],
  ["Capital of Turkey?", "Ankara"],
  ["Capital of Thailand?", "Bangkok"],
  ["Capital of New Zealand?", "Wellington"],
];

export const GUIDE: readonly Pair[] = [
  ["Which key reveals the answer?", "Space (or Enter)."],
  ["Which keys answer a card?", "1 Again, 2 Hard, 3 Good, 4 Easy."],
  ["How do you undo your last action?", "Ctrl+Z (Cmd+Z on a Mac)."],
  ["How do you open the command palette?", "Ctrl+K (Cmd+K on a Mac)."],
  ["What does Again do?", "Shows the card again soon, because you forgot it."],
  ["What does Easy do?", "Pushes the card much further into the future."],
  ["How do you add a card?", "Choose Add from the toolbar."],
];

export interface SampleResult {
  /** The deck to study first. */
  deckId: number;
  notes: number;
}

type Reply<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

async function unwrap<T>(p: Promise<Reply<T>>): Promise<T> {
  const r = await p;
  if (r.status === "error") throw new Error(r.error.message);
  return r.data;
}

/** Adds both sample decks through core. Throws if any call fails. */
export async function createSampleDecks(api: OnboardingApi): Promise<SampleResult> {
  const types = await unwrap(api.notetypesNames());
  const basic = types.find((t) => t.name === "Basic") ?? types[0];
  if (!basic) throw new Error("no note type available");
  const layout = await unwrap(api.notetypesGet(basic.id));
  if (!layout) throw new Error("no note type available");
  const fieldNames = layout.fields.map((f) => f.name);
  let first = 0;
  let notes = 0;
  for (const [name, pairs] of [
    [CAPITALS_DECK, CAPITALS],
    [GUIDE_DECK, GUIDE],
  ] as const) {
    const deckId = (await unwrap(api.decksAdd(name))).output;
    first ||= deckId;
    for (const [front, back] of pairs) {
      const note = await unwrap(api.notesNew(basic.id));
      await unwrap(
        api.notesAdd({ ...note, fields: [front, back], tags: ["sample"] }, deckId, fieldNames),
      );
      notes += 1;
    }
  }
  return { deckId: first, notes };
}
