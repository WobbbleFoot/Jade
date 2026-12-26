/** QUIT-KEEPS: closing the window (Quit closes it too) writes the grades given in Study first. */
import { act, screen, waitFor } from "@testing-library/react";
import { connectKeyPort } from "../../card-frame/test-key-port";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import type { CardAnswer } from "../../ipc/bindings";
import { createCommandBus } from "../../platform";
import { SAVE_LIMIT_MS } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
const cancelQuit = vi.hoisted(() => vi.fn(() => Promise.resolve({ status: "ok", data: null })));
vi.mock("../../ipc/bindings", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../ipc/bindings")>();
  return { ...real, commands: { ...real.commands, windowsCancelQuit: cancelQuit } };
});
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

const NOT_SAVED = "Your last answer isn’t saved yet";

beforeEach(() => {
  cancelQuit.mockClear();
  win = fakeWindow();
});
afterEach(() => {
  vi.useRealTimers();
  act(() => {
    toast.dismiss();
  });
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  });
const close = async () => {
  act(() => {
    win.requestClose();
  });
  await settle();
};

/** Study on card 2, its answer shown; `answers` is what the core got, `write` how it takes one. */
async function study() {
  const { api } = fakeApi(5);
  const answers: CardAnswer[] = [];
  const t = {
    answers,
    now: 1_000,
    write: (): Promise<void> => Promise.resolve(),
  };
  const session = new StudySession(
    {
      ...api,
      answer: async (answer) => {
        answers.push(answer);
        await t.write();
        return api.answer(answer);
      },
    },
    { now: () => t.now },
  );
  const page = renderThemed(
    <CommandBusContext.Provider value={createCommandBus()}>
      <Reviewer session={session} deckName="Spanish" />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  await act(() => session.start());
  await waitFor(() => {
    expect(win.listeners).toBe(1);
  });
  const inCard = connectKeyPort(
    document.querySelector<HTMLIFrameElement>("[data-slot-role=active] iframe"),
  );
  act(() => {
    session.reveal();
    session.answer("good");
  });
  await act(() => session.idle());
  /** Space and 1 pressed in the card that has left: the 1 waits (A-P11.04). */
  const gradeWaits = () => {
    inCard(" ");
    t.now += 100;
    inCard("1");
    expect(session.getSnapshot()).toMatchObject({ phase: "answer", shownSeq: 2 });
    expect(answers).toHaveLength(1);
  };
  return Object.assign(t, { session, page, gradeWaits });
}

describe("closing the window in Study", () => {
  it("writes a grade that still waits, once and as it was given, and only then closes", async () => {
    const t = await study();
    let written = (): void => undefined;
    t.write = () => new Promise((resolve) => (written = resolve));
    t.gradeWaits();
    await close();
    expect(t.answers).toHaveLength(2);
    expect(t.answers[1]).toMatchObject({
      cardId: 2,
      rating: "again",
      answeredAt: 1_100,
      millisecondsTaken: 100,
    });
    expect(win.closed).toBe(false);
    t.now += 5_000;
    // A second Quit meanwhile sends nothing twice.
    await close();
    written();
    await settle();
    expect(win.closed).toBe(true);
    expect(t.answers).toHaveLength(2);
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("writes every grade that is queued, also when Study was left meanwhile", async () => {
    const t = await study();
    const waiting: (() => void)[] = [];
    t.write = () => new Promise((resolve) => waiting.push(resolve));
    act(() => {
      t.session.reveal();
      t.session.answer("good");
      t.session.reveal();
      t.session.answer("easy");
    });
    t.page.unmount();
    await close();
    expect(win.closed).toBe(false);
    waiting.shift()?.();
    await settle();
    expect(win.closed).toBe(false);
    expect(t.answers.map((a) => a.rating)).toEqual(["good", "good", "easy"]);
    waiting.shift()?.();
    await settle();
    expect(win.closed).toBe(true);
  });

  it("stays open and says so when the grade can't be written; the next close closes", async () => {
    const t = await study();
    t.write = () => Promise.reject(new Error("disk full"));
    t.gradeWaits();
    await close();
    expect(win.closed).toBe(false);
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect((await screen.findAllByText(NOT_SAVED)).length).toBeGreaterThan(0);
    await close();
    expect(win.closed).toBe(true);
  });

  it("waits only so long for a write that never ends", async () => {
    const t = await study();
    t.write = () => new Promise(() => undefined);
    t.gradeWaits();
    vi.useFakeTimers();
    await close();
    await act(() => vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS - 100));
    expect(cancelQuit).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(win.closed).toBe(false);
    await close();
    expect(win.closed).toBe(true);
  });

  it("the message goes when the late write works after all", async () => {
    const t = await study();
    let written = (): void => undefined;
    t.write = () => new Promise((resolve) => (written = resolve));
    t.gradeWaits();
    vi.useFakeTimers();
    await close();
    await act(() => vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS + 100));
    const shown = () => toast.getVisible().map((m) => m.title);
    expect(shown()).toEqual([NOT_SAVED]);
    written();
    await settle();
    expect(shown()).toEqual([]);
  });

  it("the message stays when only an earlier answer is written, or the late write fails", async () => {
    const t = await study();
    const waiting: [() => void, (e: Error) => void][] = [];
    t.write = () => new Promise((resolve, reject) => waiting.push([resolve, reject]));
    act(() => {
      t.session.reveal();
      t.session.answer("good");
      t.session.reveal();
      t.session.answer("easy");
    });
    vi.useFakeTimers();
    await close();
    await act(() => vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS + 100));
    const shown = () => toast.getVisible().map((m) => m.title);
    waiting[0]?.[0]();
    await settle();
    expect(shown()).toEqual([NOT_SAVED]);
    waiting[1]?.[1](new Error("disk full"));
    await settle();
    expect(shown()).toEqual([NOT_SAVED]);
  });

  it("closes at once with nothing to write", async () => {
    await study();
    await close();
    expect(win.closed).toBe(true);
  });
});
