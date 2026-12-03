/** `StudyApi` over the generated IPC bindings (mocked until the real commands land, P09.02). */
import { type AppError, commands } from "../../ipc/bindings";
import { CommandError } from "../../ipc/queries";
import type { StudyApi } from "./session";

async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: AppError }>,
): Promise<T> {
  const r = await result;
  // Keeps the AppError kind: the session restarts on "not at top of queue".
  if (r.status === "error") throw new CommandError(r.error);
  return r.data;
}

export const ipcStudyApi: StudyApi = {
  queuedCards: (limit, scope = "currentDeck") =>
    unwrap(commands.studyQueuedCards(scope, limit, false)),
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
