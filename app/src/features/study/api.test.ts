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
  [
    "renderTypedAnswer",
    () => ipcStudyApi.typedAnswer?.("<b>a</b>", "x") ?? Promise.resolve("not connected"),
  ],
  ["schedulerCustomScriptGet", () => ipcStudyApi.customScript?.() ?? Promise.resolve("")],
] as const)("%s errors reject with CommandError", async (name, run) => {
  const error = { kind: "NotFound", message: "gone" } as const;
  vi.spyOn(commands, name).mockResolvedValue({ status: "error", error });
  await expect(run()).rejects.toMatchObject({ appError: error });
});

it("sends the answer's HTML and the typed text to the core, and returns what it gives (STUDY-WIRE)", async () => {
  const data = { html: "<b>filled</b>", tokens: [{ good: "a" }] };
  const spy = vi.spyOn(commands, "renderTypedAnswer").mockResolvedValue({ status: "ok", data });
  await expect(ipcStudyApi.typedAnswer?.("<b>a</b>", "x")).resolves.toEqual(data);
  expect(spy.mock.calls[0]?.slice(0, 2)).toEqual(["<b>a</b>", "x"]);
});

it("an answer keeps its undo step, for the undo chip (T3)", async () => {
  const q = fakeCard(1);
  vi.spyOn(commands, "schedulerAnswerCard").mockResolvedValue({
    status: "ok",
    data: { output: { leeched: true }, op: "answerCard", changes: {} as never, undoStep: 42 },
  });
  await expect(
    ipcStudyApi.answer({
      cardId: q.card.id,
      currentState: q.states.current,
      newState: q.states.good,
      rating: "good",
      answeredAt: 0,
      millisecondsTaken: 0,
      customData: null,
    }),
  ).resolves.toEqual({ leeched: true, undoStep: 42 });
});
