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

// STUDY-BACKSTOP-FOLLOW: every read goes through the shared `call`, so all of them keep the kind.
it.each([
  ["studyQueuedCards", () => ipcStudyApi.queuedCards(3)],
  ["renderCard", () => ipcStudyApi.render(1)],
  ["schedulerCustomScriptGet", () => ipcStudyApi.customScript?.() ?? Promise.resolve("")],
] as const)("%s errors reject with CommandError", async (name, run) => {
  const error = { kind: "NotFound", message: "gone" } as const;
  vi.spyOn(commands, name).mockResolvedValue({ status: "error", error });
  await expect(run()).rejects.toMatchObject({ appError: error });
});
