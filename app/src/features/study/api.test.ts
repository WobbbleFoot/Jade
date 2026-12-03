// CUSTOM-SCRIPT-RECONCILE: the session restarts on an answer refused as "not at top of queue",
// which it can only tell from other errors by the AppError kind.
import { commands } from "../../ipc/bindings";
import { CommandError } from "../../ipc/queries";
import { ipcStudyApi } from "./api";
import { fakeCard } from "./test-fixtures";

it("a refused answer keeps the AppError kind", async () => {
  const error = { kind: "InvalidInput", message: "not at top of queue" } as const;
  vi.spyOn(commands, "schedulerAnswerCard").mockResolvedValue({ status: "error", error });
  const q = fakeCard(1);
  const answer = ipcStudyApi.answer({
    cardId: q.card.id,
    currentState: q.states.current,
    newState: q.states.good,
    rating: "good",
    answeredAt: 0,
    millisecondsTaken: 0,
    customData: null,
  });
  await expect(answer).rejects.toBeInstanceOf(CommandError);
  await expect(answer).rejects.toMatchObject({ appError: error });
});
