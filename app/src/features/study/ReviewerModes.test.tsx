// Reviewer modes (P11.05b): auto-advance, two-button, time limit, full screen, leech notice.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { createCommandBus } from "../../platform";
import type { AutoAdvanceConfig } from "./modes";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi, fakeCard } from "./test-fixtures";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

async function mount(props: Partial<Parameters<typeof Reviewer>[0]> = {}, count = 4) {
  const f = fakeApi(count);
  const session = new StudySession(f.api);
  const bus = createCommandBus();
  const utils = renderThemed(
    <CommandBusContext.Provider value={bus}>
      <Reviewer session={session} deckName="Spanish" {...props} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  await act(() => session.start());
  await flush();
  return { ...f, session, bus, ...utils };
}

const key = (k: string, init: KeyboardEventInit = {}) => {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init }));
  });
};

afterEach(() => {
  vi.useRealTimers();
  act(() => {
    toast.dismiss();
  });
});

describe("Reviewer modes", () => {
  it("auto-advance reveals after the question time and answers after the answer time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const auto: AutoAdvanceConfig = {
      secondsToShowQuestion: 5,
      secondsToShowAnswer: 3,
      questionAction: "showAnswer",
      answerAction: "answerHard",
    };
    const t = await mount({ autoAdvance: auto });
    expect(screen.queryByRole("group", { name: "Answer" })).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole("group", { name: "Answer" })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    await flush();
    expect(t.answers[0]?.rating).toBe("hard");
  });

  it("auto-advance is off without preset seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await mount({
      autoAdvance: {
        secondsToShowQuestion: null,
        secondsToShowAnswer: null,
        questionAction: "showAnswer",
        answerAction: "answerGood",
      },
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.queryByRole("group", { name: "Answer" })).not.toBeInTheDocument();
  });

  it("two-button mode shows Again and Good; 4 answers Good", async () => {
    const t = await mount({ twoButton: true });
    key(" ");
    const bar = screen.getByRole("group", { name: "Answer" });
    expect(within(bar).getAllByRole("button")).toHaveLength(2);
    expect(within(bar).getByRole("button", { name: /^Again/ })).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: /^Good/ })).toBeInTheDocument();
    key("4");
    await flush();
    expect(t.answers[0]?.rating).toBe("good");
  });

  it("shows the time limit sheet when the next card appears after the limit", async () => {
    let now = 0;
    const onExit = vi.fn();
    const t = await mount({ timeLimitMins: 1, now: () => now, onExit });
    now = 61_000;
    key(" ");
    key("3");
    await flush();
    expect(await screen.findByText("Time’s up")).toBeInTheDocument();
    expect(screen.getByText(/You studied 1 card in 1 minute/)).toBeInTheDocument();
    // Reviewer keys are paused while the sheet is open.
    key(" ");
    expect(t.answers).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "End Session" }));
    expect(onExit).toHaveBeenCalled();
  });

  // GAP-STUDY G31: the sentence counts the period it names, not the whole session.
  it("counts each period on its own: its cards, and the minutes it really took", async () => {
    let now = 0;
    await mount({ timeLimitMins: 1, now: () => now }, 3);
    const answer = async (rating: string) => {
      key(" ");
      key(rating);
      await flush();
    };
    await answer("3");
    now = 60_000;
    await answer("3");
    expect(await screen.findByText(/You studied 2 cards in 1 minute\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await flush();
    // One card, forgotten twice and answered over three and a half minutes, is one card.
    now = 90_000;
    await answer("1");
    now = 60_000 + 210_000;
    await answer("1");
    expect(await screen.findByText(/You studied 1 card in 3 minutes\./)).toBeInTheDocument();
  });

  it("answers undone from an earlier period don't hide the new ones", async () => {
    let now = 0;
    const t = await mount({ timeLimitMins: 1, now: () => now });
    const answer = async () => {
      key(" ");
      key("3");
      await flush();
    };
    now = 60_000;
    await answer();
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await flush();
    act(() => {
      t.session.undoAnswer();
    });
    now = 120_000;
    await answer();
    expect(await screen.findByText(/You studied 1 card in 1 minute\./)).toBeInTheDocument();
  });

  // STUDY-SEAMS J4: time spent on the end screen isn't studying.
  it("a session that goes on from the end screen starts a new period", async () => {
    let now = 0;
    const t = await mount({ timeLimitMins: 1, now: () => now }, 1);
    const answer = async () => {
      key(" ");
      key("3");
      await flush();
    };
    now = 30_000;
    await answer();
    await act(() => t.session.idle());
    expect(t.session.getSnapshot().phase).toBe("done");
    // Two hours later there are cards again.
    now = 7_200_000;
    t.queue.push(fakeCard(8), fakeCard(9), fakeCard(10));
    await act(() => t.session.start());
    await flush();
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    expect(screen.queryByText("Time’s up")).not.toBeInTheDocument();
    now += 59_000;
    await answer();
    expect(screen.queryByText("Time’s up")).not.toBeInTheDocument();
    now += 1_000;
    await answer();
    expect(await screen.findByText(/You studied 2 cards in 1 minute\./)).toBeInTheDocument();
  });

  it("shows the leech notice when the backend reports leeched (CCR-12)", async () => {
    const t = await mount();
    t.leeches.add(1);
    key(" ");
    key("1");
    await flush();
    await act(() => t.session.idle());
    expect((await screen.findAllByText(/You keep forgetting this card/)).length).toBeGreaterThan(0);
  });

  it("full screen follows the window state and binds no key of its own (A-Q18)", async () => {
    const request = vi.fn(() => Promise.resolve());
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      value: request,
    });
    await mount();
    key("F11");
    key("f", { ctrlKey: true, metaKey: true });
    expect(request).not.toHaveBeenCalled();
    const region = screen.getByRole("region", { name: "Study" });
    expect(region).not.toHaveAttribute("data-fullscreen");
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: region });
    await act(async () => {
      document.dispatchEvent(new Event("fullscreenchange"));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(region).toHaveAttribute("data-fullscreen", "true");
    });
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
  });
});
