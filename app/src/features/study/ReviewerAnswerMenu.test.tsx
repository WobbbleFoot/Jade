// STUDY-ANSWER-MENU: the Study menu's Show Answer and Again–Easy items (and the same entries in
// the command palette) reach the session. The handlers serve the menu and the palette only: keys
// stay on the reviewer's own guarded path, so the keyboard layer must not take them.
import { act, screen } from "@testing-library/react";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import type { MenuAction } from "../../ipc/bindings";
import { createCommandBus, installKeyboardShortcuts } from "../../platform";
import type { ActionSource } from "../../platform";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

async function mount(props: Partial<Parameters<typeof Reviewer>[0]> = {}, withKeys = false) {
  const f = fakeApi(6);
  const session = new StudySession(f.api);
  const bus = createCommandBus();
  const off = withKeys
    ? installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false })
    : () => undefined;
  const utils = renderThemed(
    <CommandBusContext.Provider value={bus}>
      <Reviewer session={session} deckName="Spanish" {...props} />
    </CommandBusContext.Provider>,
  );
  await act(() => session.start());
  await flush();
  const dispatch = (action: MenuAction, source: ActionSource = "menu") => {
    let handled = false;
    act(() => {
      handled = bus.dispatch(action, source);
    });
    return handled;
  };
  const phase = () => session.getSnapshot().phase;
  return { ...f, session, bus, dispatch, phase, off, ...utils };
}

/** A keydown on `window`, like the app's keyboard layer and the reviewer both see it. */
function press(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

const dialogs: HTMLElement[] = [];
function addDialog(attrs: Record<string, string>): HTMLElement {
  const el = document.createElement("div");
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.body.append(el);
  dialogs.push(el);
  return el;
}

afterEach(() => {
  for (const el of dialogs.splice(0)) el.remove();
});

describe("Study menu: Show Answer", () => {
  it("reveals the card and never grades it (test 1)", async () => {
    const t = await mount();
    expect(t.phase()).toBe("question");
    expect(t.dispatch("showAnswer")).toBe(true);
    expect(t.phase()).toBe("answer");
    expect(screen.getByRole("group", { name: "Answer" })).toBeInTheDocument();
    // A second Show Answer on an already revealed card changes nothing.
    t.dispatch("showAnswer");
    await flush();
    expect(t.answers).toEqual([]);
    expect(t.phase()).toBe("answer");
    t.off();
  });
});

describe("Study menu: answers", () => {
  it("do nothing while the question is showing (test 2)", async () => {
    const t = await mount();
    for (const action of ["answerAgain", "answerHard", "answerGood", "answerEasy"] as const)
      t.dispatch(action);
    await flush();
    expect(t.answers).toEqual([]);
    expect(t.phase()).toBe("question");
    t.off();
  });

  it("grade the card shown with the matching rating after a reveal (test 3)", async () => {
    const t = await mount();
    const table = [
      ["answerAgain", "again"],
      ["answerHard", "hard"],
      ["answerGood", "good"],
      ["answerEasy", "easy"],
    ] as const;
    for (const [action] of table) {
      t.dispatch("showAnswer");
      t.dispatch(action);
      await flush();
    }
    expect(t.answers.map((a) => a.rating)).toEqual(table.map(([, rating]) => rating));
    t.off();
  });

  it("give one grade per card shown, however many items fire (test 4)", async () => {
    const t = await mount();
    t.dispatch("showAnswer");
    act(() => {
      t.bus.dispatch("answerGood", "menu");
      t.bus.dispatch("answerEasy", "menu");
      t.bus.dispatch("answerAgain", "palette");
    });
    await flush();
    expect(t.answers.map((a) => a.rating)).toEqual(["good"]);
    t.off();
  });

  it("follow the two-button key mapping: Again is again, Hard, Good and Easy are good (test 5)", async () => {
    const t = await mount({ twoButton: true });
    for (const action of ["answerAgain", "answerHard", "answerGood", "answerEasy"] as const) {
      t.dispatch("showAnswer");
      t.dispatch(action);
      await flush();
    }
    expect(t.answers.map((a) => a.rating)).toEqual(["again", "good", "good", "good"]);
    t.off();
  });
});

describe("Study menu: modal guard", () => {
  it("does not grade or reveal while a dialog or alert dialog is open (test 6)", async () => {
    const t = await mount();
    const dialog = addDialog({ role: "dialog" });
    t.dispatch("showAnswer");
    expect(t.phase()).toBe("question");
    dialog.remove();
    t.dispatch("showAnswer");
    expect(t.phase()).toBe("answer");
    addDialog({ role: "alertdialog" });
    t.dispatch("answerGood");
    t.dispatch("answerAgain", "palette");
    await flush();
    expect(t.answers).toEqual([]);
    expect(t.phase()).toBe("answer");
    t.off();
  });

  it("does not grade while the time-limit sheet is open (test 6b)", async () => {
    let now = 0;
    const t = await mount({ timeLimitMins: 1, now: () => now });
    t.dispatch("showAnswer");
    now = 61_000;
    t.dispatch("answerGood");
    await flush();
    expect(await screen.findByText("Time’s up")).toBeInTheDocument();
    expect(t.answers).toHaveLength(1);
    // The next card is up and the sheet is open: the menu is paused like the keys.
    t.dispatch("showAnswer");
    t.dispatch("answerGood");
    await flush();
    expect(t.phase()).toBe("question");
    expect(t.answers).toHaveLength(1);
    t.off();
  });

  it("works from the palette while the palette's own dialog is in the DOM (test 7)", async () => {
    const t = await mount();
    addDialog({ role: "dialog", "data-command-palette": "" });
    t.dispatch("showAnswer", "palette");
    expect(t.phase()).toBe("answer");
    t.dispatch("answerHard", "palette");
    await flush();
    expect(t.answers.map((a) => a.rating)).toEqual(["hard"]);
    t.off();
  });
});

describe("Study menu: sources", () => {
  it("decline the keyboard and reject program dispatches (test 8)", async () => {
    const t = await mount();
    // Declined = "not handled": the keyboard layer then leaves the key to the reviewer.
    expect(t.dispatch("showAnswer", "keyboard")).toBe(false);
    expect(t.dispatch("showAnswer", "program")).toBe(false);
    expect(t.phase()).toBe("question");
    t.dispatch("showAnswer");
    for (const source of ["keyboard", "program"] as const) {
      expect(t.dispatch("answerGood", source)).toBe(false);
      expect(t.dispatch("answerEasy", source)).toBe(false);
    }
    await flush();
    expect(t.answers).toEqual([]);
    expect(t.phase()).toBe("answer");
    t.off();
  });
});

describe("Study menu with the real keyboard layer", () => {
  it("Space reveals, then 1 answers exactly once; a repeat keydown does not answer (test 10)", async () => {
    const t = await mount({}, true);
    const space = press({ key: " ", code: "Space" });
    expect(t.phase()).toBe("answer");
    expect(space.defaultPrevented).toBe(true);
    press({ key: "1", code: "Digit1", repeat: true });
    await flush();
    expect(t.answers).toEqual([]);
    press({ key: "1", code: "Digit1" });
    await flush();
    expect(t.answers.map((a) => a.rating)).toEqual(["again"]);
    // The next card is on the question side: a lone 1 does nothing.
    press({ key: "1", code: "Digit1" });
    await flush();
    expect(t.answers).toHaveLength(1);
    t.off();
  });

  it("a held Space does not reveal and answer in one go (test 10b)", async () => {
    const t = await mount({}, true);
    press({ key: " ", code: "Space" });
    press({ key: " ", code: "Space", repeat: true });
    await flush();
    expect(t.phase()).toBe("answer");
    expect(t.answers).toEqual([]);
    t.off();
  });

  it("a menu dispatch grades once even with the keyboard layer installed (test 12)", async () => {
    const t = await mount({}, true);
    t.dispatch("showAnswer");
    t.dispatch("answerGood");
    await flush();
    expect(t.answers.map((a) => a.rating)).toEqual(["good"]);
    t.off();
  });
});
