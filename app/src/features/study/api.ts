/** `StudyApi` over the generated IPC bindings (mocked until the real commands land, P09.02). */
import { commands } from "../../ipc/bindings";
import type { StudyScope } from "./scope";
import type { StudyApi } from "./session";

async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: { message: string } }>,
): Promise<T> {
  const r = await result;
  if (r.status === "error") throw new Error(r.error.message);
  return r.data;
}

/**
 * CCR-29 adds `scope` to `study_queued_cards` (branch agent/queues-search/WIRE-CMD-QUERY). Typed
 * here until the regenerated bindings land; the extra argument is what the core command receives.
 */
const queuedWithScope = commands.studyQueuedCards as unknown as (
  fetchLimit: number,
  intradayLearningOnly: boolean,
  scope: StudyScope,
) => ReturnType<typeof commands.studyQueuedCards>;

export const ipcStudyApi: StudyApi = {
  queuedCards: (limit, scope = "currentDeck") => unwrap(queuedWithScope(limit, false, scope)),
  render: (cardId) => unwrap(commands.renderCard(cardId, { browser: false, partial: false })),
  answer: async (answer) => {
    const out = await unwrap(commands.schedulerAnswerCard(answer));
    // CCR-12: `output.leeched` once the scheduler reports it; `null` output until then.
    const output: unknown = out.output;
    const leeched =
      typeof output === "object" && output !== null && "leeched" in output
        ? output.leeched === true
        : false;
    return { leeched };
  },
  customScript: () => unwrap(commands.schedulerCustomScriptGet()),
};
