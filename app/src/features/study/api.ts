/** `StudyApi` over the generated IPC bindings (mocked until the real commands land, P09.02). */
// `call` throws `CommandError`, keeping the AppError kind: the session restarts on "not at top of
// queue".
import { call } from "../../ipc/queries";
import type { StudyApi } from "./session";

export const ipcStudyApi: StudyApi = {
  queuedCards: (limit, scope = "currentDeck") => call("studyQueuedCards", scope, limit, false),
  render: (cardId) => call("renderCard", cardId, { browser: false, partial: false }),
  deckOptions: async (deckId) => (await call("decksConfigForDeck", deckId)).inner,
  answer: async (answer) => {
    const out = await call("schedulerAnswerCard", answer);
    // CCR-12: `output.leeched` once the scheduler reports it; `null` output until then.
    const output: unknown = out.output;
    const leeched =
      typeof output === "object" && output !== null && "leeched" in output
        ? output.leeched === true
        : false;
    return { leeched, undoStep: out.undoStep };
  },
  typedAnswer: (answerHtml, typed) => call("renderTypedAnswer", answerHtml, typed),
  customScript: () => call("schedulerCustomScriptGet"),
};
