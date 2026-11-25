/** `StudyApi` over the generated IPC bindings (mocked until the real commands land, P09.02). */
import { commands } from "../../ipc/bindings";
import type { StudyApi } from "./session";

async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: { message: string } }>,
): Promise<T> {
  const r = await result;
  if (r.status === "error") throw new Error(r.error.message);
  return r.data;
}

export const ipcStudyApi: StudyApi = {
  queuedCards: (limit) => unwrap(commands.studyQueuedCards(limit, false)),
  render: (cardId) => unwrap(commands.renderCard(cardId, { browser: false, partial: false })),
  answer: async (answer) => {
    await unwrap(commands.schedulerAnswerCard(answer));
  },
};
