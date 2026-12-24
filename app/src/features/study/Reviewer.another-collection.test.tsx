/**
 * A card action waits for the grades before it. When one of them was refused because another
 * collection was opened, that answer lets the action go, and the new collection may have the same
 * note (RECOVERY-SEAMS-r3).
 */
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act } from "@testing-library/react";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type AppError } from "../../ipc/bindings";
import { nextCollection } from "../../ipc/collection-epoch";
import { NO_CHANGES } from "../../ipc/mock/base";
import { createCommandBus } from "../../platform";
import { ipcStudyApi } from "./api";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

const OTHER: AppError = {
  kind: "Conflict",
  message: "x",
  details: { reason: "anotherCollection" },
};

/** As the shell sends it: a plain object. */
const thrown = OTHER as unknown as Error;

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  nextCollection();
  vi.restoreAllMocks();
  clearMocks();
});

const ACTIONS = ["deleteNote", "suspendNote", "buryCard", "undo"] as const;

it.each([
  ...ACTIONS.map((action) => [action, "the grade before it was refused"] as const),
  ...ACTIONS.map((action) => [action, "the window heard of the other collection"] as const),
])("%s sends nothing after %s", async (action, why) => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const sent: string[] = [];
  let end: () => void = () => undefined;
  mockIPC((command) => {
    sent.push(command);
    if (command !== "scheduler_answer_card") return null;
    return new Promise((resolve, reject) => {
      end = () => {
        if (why.startsWith("the grade")) {
          reject(thrown);
          return;
        }
        nextCollection();
        resolve({ output: null, op: "answerCard", changes: NO_CHANGES, undoStep: 1 });
      };
    });
  });
  const session = new StudySession({ ...fakeApi(3).api, answer: (a) => ipcStudyApi.answer(a) });
  const bus = createCommandBus();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <Reviewer session={session} deckName="Spanish" actionsApi={commands} />
    </CommandBusContext.Provider>,
  );
  await act(() => session.start());
  act(() => {
    session.reveal();
    session.answer("good");
  });
  act(() => {
    bus.dispatch(action, "keyboard");
  });
  const settled = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
  await settled();
  expect(sent.filter((c) => /^(scheduler|notes|collection_undo$)/.test(c))).toEqual([
    "scheduler_answer_card",
  ]);
  const before = sent.length;
  end();
  await settled();
  expect(sent.slice(before)).toEqual([]);
});
