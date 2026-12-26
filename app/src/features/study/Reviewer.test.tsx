// Reviewer UI (P11.04, DESIGN_SYSTEM §5.3).
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import process from "node:process";
import { startTransition, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { RenderPayload } from "../../card-frame/protocol";
import { connectKeyPort, forgeWindowKey } from "../../card-frame/test-key-port";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { changes } from "../../ipc/mock/base";
import { CommandError } from "../../ipc/queries";
import type { ReviewerActionsApi } from "./actions";
import {
  ANSWER_MARK,
  ANSWER_TO_NEXT_MEASURE,
  answerToNextDurations,
  markAnswer,
  markNextShown,
  NEXT_SHOWN_MARK,
  percentile,
} from "./perf";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi, fakeCard, fakeRendered } from "./test-fixtures";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

async function mount(
  count = 3,
  kinds?: Parameters<typeof fakeApi>[1],
  options?: Parameters<typeof renderThemed>[1],
  props?: Partial<Parameters<typeof Reviewer>[0]>,
) {
  const f = fakeApi(count, kinds);
  const session = new StudySession(f.api);
  const onExit = vi.fn();
  const utils = renderThemed(
    <Reviewer session={session} deckName="Spanish::Verbs" onExit={onExit} {...props} />,
    options,
  );
  await act(() => session.start());
  await flush();
  return { ...f, session, onExit, ...utils };
}

/**
 * Posts a late `resize` from the frame that was active, in the commit that swaps cards (a layout
 * effect, before React's passive effects refresh the leaving frame's handlers).
 */
function LateResize({
  session,
  from,
  onSent,
}: {
  session: StudySession;
  from: { win: Window | null; height: number };
  /** Called with the host's height right after the stray message, before any later commit. */
  onSent: (hostHeight: string | undefined) => void;
}) {
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const first = useRef(snap.active);
  useLayoutEffect(() => {
    if (snap.active === first.current || !from.win) return;
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { v: 1, type: "resize", height: from.height, answerTop: null },
        source: from.win,
      }),
    );
    onSent(document.querySelector<HTMLElement>("[data-card-host]")?.style.height);
  }, [snap.active, from, onSent]);
  return null;
}

/**
 * CPU milliseconds this thread spends between the reviewer's two performance marks, one entry per
 * answered card. Read around the marks themselves, so it covers the same span as the measure.
 * Thread time, not `process.cpuUsage()`: that also counts V8's compiler and GC helper threads.
 */
function recordAnswerCpu(): number[] {
  const cpuNow = () => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  const samples: number[] = [];
  let start: number | null = null;
  const mark = performance.mark.bind(performance);
  vi.spyOn(performance, "mark").mockImplementation((name, options) => {
    if (name === ANSWER_MARK) start = cpuNow();
    const entry = mark(name, options);
    if (name === NEXT_SHOWN_MARK && start !== null) {
      samples.push(cpuNow() - start);
      start = null;
    }
    return entry;
  });
  return samples;
}

const activeFrame = () =>
  document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe');

describe("Reviewer", () => {
  beforeEach(() => {
    performance.clearMeasures();
    performance.clearMarks();
  });

  it("shows the deck path, counts with the current kind underlined and Show Answer", async () => {
    await mount(3, (i) => (i === 0 ? "new" : "review"));
    expect(screen.getByRole("heading", { level: 2, name: "Spanish › Verbs" })).toBeInTheDocument();
    const counts = screen.getByRole("group", { name: "Cards left" });
    const current = within(counts).getByText("1", { selector: "[aria-current]" });
    expect(current).toHaveAttribute("data-kind", "new");
    expect(within(counts).getByText("2")).toHaveAttribute("data-kind", "review");
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
  });

  it("is keyboard-complete: Space reveals, 1–4 answer, Space = Good", async () => {
    const t = await mount(4);
    const user = userEvent.setup();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "Good, in 8 days" })).toBeInTheDocument();
    await user.keyboard("1");
    await flush();
    expect(t.answers.at(-1)?.rating).toBe("again");
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    await flush();
    expect(t.answers.map((a) => a.rating)).toEqual(["again", "good"]);
    await user.keyboard(" ");
    await user.keyboard("4");
    await flush();
    expect(t.answers.at(-1)?.rating).toBe("easy");
  });

  it("answer buttons show interval labels and answer on click", async () => {
    const t = await mount();
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    const bar = screen.getByRole("group", { name: "Answer" });
    const buttons = within(bar).getAllByRole("button");
    // No aria-label: the visible text forms the name (axe label-content-name-mismatch).
    expect(buttons.every((b) => !b.hasAttribute("aria-label"))).toBe(true);
    const names = [
      "Again, in under 1 min",
      "Hard, in 4 days",
      "Good, in 8 days",
      "Easy, in 12 days",
    ];
    buttons.forEach((b, i) => {
      expect(b).toHaveAccessibleName(names[i]);
    });
    fireEvent.click(within(bar).getByRole("button", { name: /^Hard/ }));
    await flush();
    expect(t.answers[0]?.rating).toBe("hard");
  });

  it("keys forwarded from the card frame drive the reviewer too", async () => {
    const t = await mount();
    const key = connectKeyPort(activeFrame());
    let clock = Date.now();
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      key(" ");
      // A-P11.04: a frame grade right after the reveal is ignored (card JS could forge it).
      key("3");
      await flush();
      expect(t.answers).toHaveLength(0);
      clock += 250;
      key("3");
      key("3");
      await flush();
      expect(t.answers.map((a) => a.rating)).toEqual(["good"]);
    } finally {
      now.mockRestore();
    }
  });

  // STUDY-WIRE B
  it("a link the user opens on the card goes to the browser and neither reveals nor grades", async () => {
    const t = await mount();
    const opened: unknown[] = [];
    mockIPC((cmd, args) => {
      opened.push([cmd, (args as { url?: string }).url]);
    });
    try {
      connectKeyPort(activeFrame()).link("https://example.org/x");
      await waitFor(() => {
        expect(opened).toEqual([["plugin:opener|open_url", "https://example.org/x"]]);
      });
      // Only the card on screen may: a prepared card's frame is not one the user can click.
      const waiting = document.querySelector<HTMLIFrameElement>('[data-slot-role="next"] iframe');
      connectKeyPort(waiting).link("https://example.org/next");
      await flush();
      expect(opened).toHaveLength(1);
      expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
      expect(t.answers).toHaveLength(0);
    } finally {
      clearMocks();
    }
  });

  it("forged window key messages cannot reveal or grade (F4)", async () => {
    const t = await mount();
    const frame = activeFrame();
    const clock = Date.now();
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      forgeWindowKey(frame, " ");
      forgeWindowKey(frame, "Enter");
      await flush();
      expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
      expect(t.answers).toHaveLength(0);
    } finally {
      now.mockRestore();
    }
  });

  it("does not steal keys typed into a text field", async () => {
    const t = await mount();
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    const user = userEvent.setup();
    await user.keyboard(" 3");
    await flush();
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    expect(t.answers).toHaveLength(0);
    input.remove();
  });

  it("the active slot hosts the card frame on the right side; others are inert", async () => {
    await mount();
    const slots = document.querySelectorAll("[data-slot-role]");
    expect(slots).toHaveLength(3);
    const inactive = [...slots].filter((s) => s.getAttribute("data-slot-role") !== "active");
    for (const s of inactive) {
      expect(s).toHaveAttribute("aria-hidden", "true");
      expect(s).toHaveAttribute("inert");
    }
    expect(document.querySelectorAll("iframe")).toHaveLength(3);
  });

  // AW-REF-c1 (DESIGN_SYSTEM §2.5 "next card": a fade of at most 120 ms and no movement).
  describe.each([false, true])("next-card motion (Reduce Motion %s)", (reduceMotion) => {
    const slot = (role: string) => {
      const el = document.querySelector<HTMLElement>(`[data-slot-role="${role}"]`);
      if (!el) throw new Error(`no ${role} slot`);
      return el;
    };
    const classes = (el: HTMLElement) => el.className.split(/\s+/);
    const noMovement = (el: HTMLElement) => {
      expect(el.style.transform === "" || el.style.transform === "none").toBe(true);
      expect(el.className).not.toMatch(/translate|spring-|crossfade/);
    };

    it("the active card fades in over the card duration, with no movement", async () => {
      await mount(3, undefined, { system: { reduceMotion } });
      const active = slot("active");
      noMovement(active);
      expect(active.style.opacity).toBe("1");
      expect(classes(active)).toEqual(
        expect.arrayContaining(["transition-opacity", "duration-(--motion-dur-card)", "ease-fade"]),
      );
      expect(active.style.transitionDuration).toBe("");
      expect(active.style.transitionTimingFunction).toBe("");
    });

    it("the next and the answered card are hidden at once, with no transition and no movement", async () => {
      await mount(3, undefined, { system: { reduceMotion } });
      fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
      fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
      await flush();
      for (const role of ["next", "outgoing"]) {
        const el = slot(role);
        noMovement(el);
        expect(el.style.opacity).toBe("0");
        expect(classes(el)).toContain("transition-none");
        expect(el.className).not.toMatch(/transition-(opacity|\[)/);
        expect(el.style.transitionDuration).toBe("");
      }
    });
  });

  it("the card fills a subtle frame edge to edge: no padding, clipped to the tile radius, a hairline, no shadow (STUDY-CARD-FILL)", async () => {
    await mount();
    const tile = activeFrame()?.closest("[data-tile]");
    expect(tile).toBeInstanceOf(HTMLElement);
    const classes = tile?.className.split(/\s+/) ?? [];
    // The content colour shows only under a note whose `.card` is transparent (the fallback).
    expect(classes).toContain("bg-content");
    expect(classes).toEqual(
      expect.arrayContaining([
        "rounded-xl",
        "overflow-hidden",
        "border",
        "border-separator",
        "contrast-more:border-control-border",
      ]),
    );
    // The card's own colour reaches the hairline: the inset comes from inside the card (body
    // margin 20 px, as in Anki), never from tile padding.
    expect(tile?.className).not.toMatch(/(^|\s)p[xytrbl]?-/);
    expect(tile?.className).not.toMatch(/shadow/);
    // One hairline, also under increased contrast: no inset ring doubling the border.
    expect(tile?.className).not.toMatch(/\bring-/);
  });

  it("the placeholder keeps its own inset inside the unpadded frame (STUDY-CARD-FILL)", async () => {
    await mount();
    const busy = document.querySelector('[aria-busy="true"]');
    expect(busy).toBeInstanceOf(HTMLElement);
    const classes = busy?.className.split(/\s+/) ?? [];
    expect(classes).toEqual(expect.arrayContaining(["px-6", "py-8"]));
  });

  it("sits a fixed 32 px under the Study bar, top-anchored, so the reveal never moves the question (STUDY-CARD-RESTYLE)", async () => {
    await mount();
    const area = screen.getByRole("region", { name: "Card area" });
    const stage = activeFrame()?.closest("[data-tile]")?.parentElement;
    expect(stage?.parentElement).toBe(area);
    const classes = stage?.className.split(/\s+/) ?? [];
    expect(classes).toContain("pt-8");
    expect(classes).toContain("pb-8");
    // No height-derived anchor pushing it toward the middle, and no vertical centring.
    expect(stage?.className).not.toMatch(/cqh|study-card-anchor|\bpy-/);
    expect(area.className).not.toMatch(/justify-center|items-center/);
  });

  it("keeps the placeholder until the active frame says its card is drawn (REVIEWER-SHOT-STABLE)", async () => {
    await mount();
    const frame = activeFrame();
    const win = frame?.contentWindow;
    if (!win) throw new Error("no active frame");
    const sent = vi.spyOn(win, "postMessage");
    const fromFrame = (data: unknown) => {
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { data, source: win }));
      });
    };
    const busy = () => document.querySelector('[aria-busy="true"]');
    expect(busy()).toBeInTheDocument();
    fromFrame({ v: 1, type: "ready" });
    // The old race: a size report (or `ready`) before the card is on screen must not swap it.
    fromFrame({ v: 1, type: "resize", height: 120, answerTop: null });
    expect(busy()).toBeInTheDocument();
    const renders = sent.mock.calls.map((c) => c[0] as { type: string; payload?: { seq: number } });
    const seq = renders.filter((m) => m.type === "render").at(-1)?.payload?.seq;
    expect(seq).toBeDefined();
    fromFrame({ v: 1, type: "drawn", seq, height: 120, answerTop: null });
    expect(busy()).not.toBeInTheDocument();
    expect(frame.style.opacity).toBe("");
  });

  describe("one frame page per card (FRAME-PER-CARD)", () => {
    const frameIn = (role: string) => {
      const frame = document.querySelector<HTMLIFrameElement>(`[data-slot-role="${role}"] iframe`);
      if (!frame?.contentWindow) throw new Error(`no ${role} frame`);
      return frame;
    };
    let booted = new WeakSet<HTMLIFrameElement>();
    /** Has `frame` draw what it was last sent (it boots first); returns the HTML it was sent since. */
    const draw = (frame: HTMLIFrameElement) => {
      const win = frame.contentWindow;
      if (!win) throw new Error("the frame is gone");
      const sent = vi.spyOn(win, "postMessage");
      const post = (data: object) => {
        act(() => {
          window.dispatchEvent(new MessageEvent("message", { data, source: win }));
        });
      };
      if (!booted.has(frame)) post({ v: 1, type: "ready" });
      booted.add(frame);
      const renders = sent.mock.calls
        .map((c) => c[0] as { type: string; payload?: { seq: number; html: string } })
        .flatMap((m) => (m.type === "render" && m.payload ? [m.payload] : []));
      const seq = renders.at(-1)?.seq;
      if (seq !== undefined) post({ v: 1, type: "drawn", seq, height: 89, answerTop: null });
      return renders.map((r) => r.html);
    };
    const answerGood = () => {
      fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
      fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
    };
    const busy = () => document.querySelector('[data-card-host] > [aria-busy="true"]');
    /** The card that left has gone and its page with it (`LEAVE_MS`). */
    const closed = (frame: HTMLIFrameElement) =>
      waitFor(() => {
        expect(frame.isConnected).toBe(false);
      });
    beforeEach(() => {
      booted = new WeakSet();
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("no frame is ever given a second card, and a card's answer is on its question's page", async () => {
      await mount(8);
      const cards = new Map<HTMLIFrameElement, Set<string>>();
      const look = () => {
        for (const role of ["active", "next", "outgoing"]) {
          const frame = frameIn(role);
          const seen = cards.get(frame) ?? new Set<string>();
          cards.set(frame, seen);
          for (const html of draw(frame))
            for (const [, id = ""] of html.matchAll(/Question (\d+)/g)) seen.add(id);
        }
      };
      for (let i = 0; i < 6; i++) {
        look();
        const leaving = frameIn("active");
        const next = frameIn("next");
        fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
        expect(frameIn("active"), "the answer is on its question's page").toBe(leaving);
        fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
        // Closing the old page is not part of the answer: it would hold up the next card.
        expect(leaving.isConnected).toBe(true);
        expect(frameIn("active"), "the prefetched page comes on stage as it is").toBe(next);
        await closed(leaving);
      }
      for (const seen of cards.values()) expect(seen.size).toBeLessThanOrEqual(1);
      const all = [...cards.values()].flatMap((seen) => [...seen]);
      expect(new Set(all).size, "every card had one page").toBe(all.length);
    });

    // The prefetched page had its card, scripts and all, though nobody saw it.
    it.each<[string, (t: Awaited<ReturnType<typeof mount>>) => Promise<void>]>([
      [
        "an undo that brings back an earlier card",
        async (t) => {
          answerGood();
          await flush();
          await act(() => t.session.idle());
          t.queue.unshift(fakeCard(90, "review"));
          await act(() => t.session.start());
        },
      ],
      [
        "a bury of the card on stage and the one after it",
        async (t) => {
          t.queue.splice(0, 2);
          await act(() => t.session.start());
        },
      ],
      [
        "a queue rebuilt with another card next",
        async (t) => {
          t.queue.splice(1, 0, fakeCard(91, "review"));
          await act(() => t.session.refreshQueue());
        },
      ],
      [
        "a queue rebuilt without the card on stage",
        async (t) => {
          t.queue.splice(0, 1, fakeCard(92, "review"), fakeCard(93, "review"));
          await act(() => t.session.refreshQueue());
        },
      ],
    ])("no page gets another card after %s", async (_name, change) => {
      const t = await mount(8);
      const cards = new Map<HTMLIFrameElement, Set<string>>();
      const look = () => {
        for (const role of ["active", "next", "outgoing"]) {
          const frame = frameIn(role);
          const seen = cards.get(frame) ?? new Set<string>();
          cards.set(frame, seen);
          for (const html of draw(frame))
            for (const [, id = ""] of html.matchAll(/Question (\d+)/g)) seen.add(id);
        }
      };
      look();
      await change(t);
      await flush();
      look();
      for (let i = 0; i < 3; i++) {
        answerGood();
        await flush();
        look();
      }
      expect(cards.size).toBeGreaterThan(4);
      for (const seen of cards.values()) expect(seen.size).toBeLessThanOrEqual(1);
    });

    it("a slot whose card left has a new, empty page before its next card comes", async () => {
      await mount(6);
      for (const role of ["active", "next", "outgoing"]) draw(frameIn(role));
      const leaving = frameIn("active");
      answerGood();
      await closed(leaving);
      const waiting = frameIn("outgoing");
      expect(waiting).not.toBe(leaving);
      expect(draw(waiting)).toEqual([""]);
      draw(frameIn("next"));
      answerGood();
      await flush();
      expect(frameIn("next"), "it takes the card after next").toBe(waiting);
    });

    it("a card that leaves gives the keyboard back to the page, the last one too", async () => {
      await mount(2);
      const leaving = frameIn("active");
      leaving.focus();
      vi.spyOn(window, "focus").mockImplementation(() => undefined); // not in jsdom
      // jsdom's `blur()` leaves a frame focused; e2e/study/card-frames.spec.ts presses the keys.
      const blur = vi.spyOn(leaving, "blur");
      answerGood();
      expect(blur).toHaveBeenCalledOnce();
    });

    // The user goes on typing while the grade is still on its way from the frame to the app.
    it("a key pressed in the card before the app had taken its grade counts for the next card", async () => {
      const t = await mount(4);
      const key = connectKeyPort(frameIn("active"));
      fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
      // Past the 250 ms a grade from the card's frame has to wait (A-P11.04).
      const past = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
      key("3");
      past.mockRestore();
      expect(t.session.getSnapshot()).toMatchObject({ phase: "question", shownSeq: 2 });
      vi.useFakeTimers();
      key(" ");
      expect(t.session.getSnapshot()).toMatchObject({ phase: "answer", shownSeq: 2 });
      // Its grade too, once this answer has been up for as long (A-P11.04).
      key("3");
      expect(t.session.getSnapshot()).toMatchObject({ phase: "answer", shownSeq: 2 });
      vi.advanceTimersByTime(250);
      expect(t.session.getSnapshot().history).toHaveLength(2);
      vi.useRealTimers();
    });

    /** Card 2 on screen, the keyboard still in card 1, which has left; the clock is fake. */
    const afterClickInCard = async () => {
      const t = await mount(5);
      const inCard = connectKeyPort(frameIn("active"));
      fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
      const past = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
      inCard("3");
      past.mockRestore();
      await flush(); // the card after it is read
      expect(t.session.getSnapshot()).toMatchObject({ phase: "question", shownSeq: 2 });
      vi.useFakeTimers();
      const state = () => {
        const { phase, shownSeq, lastRating } = t.session.getSnapshot();
        return [shownSeq, phase, lastRating];
      };
      return { ...t, inCard, state };
    };
    const inApp = (key: string) => fireEvent.keyDown(document.body, { key });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("the app's own keys act at once after a click in a card, as fast as they come", async () => {
      const t = await afterClickInCard();
      inApp(" ");
      expect(t.state()).toEqual([2, "answer", "good"]);
      inApp("1");
      expect(t.state()).toEqual([3, "question", "again"]);
      await act(() => vi.advanceTimersByTimeAsync(0));
      inApp(" ");
      inApp("4");
      expect(t.state()).toEqual([4, "question", "easy"]);
    });

    it("Space, 1 and Space: the 1 from the card counts before the Space of the app", async () => {
      const t = await afterClickInCard();
      t.inCard(" ");
      t.inCard("1");
      expect(t.state()).toEqual([2, "answer", "good"]);
      // The page has the keyboard by now, on Good.
      fireEvent.keyDown(screen.getByRole("button", { name: /^Good/ }), { key: " " });
      expect(t.state()).toEqual([3, "answer", "again"]);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(t.state()).toEqual([3, "answer", "again"]);
    });

    it("Space in the card and 3 in the app count both, whichever arrives first", async () => {
      const t = await afterClickInCard();
      inApp("1");
      expect(t.state()).toEqual([2, "question", "good"]);
      t.inCard(" ");
      expect(t.state()).toEqual([3, "question", "again"]);
    });

    it("an old key of the app does nothing on a card that came after it", async () => {
      const t = await afterClickInCard();
      vi.advanceTimersByTime(3000);
      const old = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
      Object.defineProperty(old, "timeStamp", { value: performance.now() - 4500 });
      document.body.dispatchEvent(old);
      expect(old.defaultPrevented).toBe(true);
      expect(t.state()).toEqual([2, "question", "good"]);
      inApp(" ");
      expect(t.state()).toEqual([2, "answer", "good"]);
    });

    it("but is no shortcut when the next card has a type-in box: it was meant for the box", async () => {
      const f = fakeApi(4);
      f.typeCards.add(2);
      const session = new StudySession(f.api);
      const onEditNote = vi.fn();
      renderThemed(<Reviewer session={session} deckName="Spanish" onEditNote={onEditNote} />);
      await act(() => session.start());
      await flush();
      const key = connectKeyPort(frameIn("active"));
      answerGood();
      expect(session.getSnapshot()).toMatchObject({ phase: "question", shownSeq: 2 });
      key(" ");
      key("e");
      expect(session.getSnapshot().phase).toBe("question");
      expect(onEditNote).not.toHaveBeenCalled();
    });

    it("the page of the card that left is closed after the next card's fade, not during it", async () => {
      await mount(4);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const leaving = frameIn("active");
        answerGood();
        await flush();
        act(() => {
          vi.advanceTimersByTime(149);
        });
        expect(leaving.isConnected).toBe(true);
        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(leaving.isConnected).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("a card graded before it was drawn is silenced, and its page can't speak any more", async () => {
      const speak = vi.fn();
      vi.stubGlobal("SpeechSynthesisUtterance", vi.fn());
      vi.stubGlobal("speechSynthesis", {
        cancel: vi.fn(),
        speak,
        getVoices: () => [],
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
      await mount(4);
      const leaving = frameIn("active");
      const win = leaving.contentWindow;
      if (!win) throw new Error("no window");
      draw(leaving);
      fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
      // The answer has not drawn yet (a slow picture).
      const sent = vi.spyOn(win, "postMessage");
      sent.mockClear();
      fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
      const got = sent.mock.calls.map((c) => c[0] as { type: string; payload?: RenderPayload });
      expect(got.map((m) => m.type)).toEqual(["audio:stop", "render"]);
      expect(got[1]?.payload).toMatchObject({ autoplay: false });
      expect(got[1]?.payload).not.toHaveProperty("keepAudio");
      act(() => {
        const data = {
          v: 1,
          type: "audio:tts",
          index: 0,
          text: "old",
          lang: "en",
          voices: [],
          speed: null,
        };
        window.dispatchEvent(new MessageEvent("message", { data, source: win }));
      });
      expect(speak).not.toHaveBeenCalled();
    });

    it("only the card on stage may have the app read and play a sound (audio:host)", async () => {
      const read = vi
        .spyOn(commands, "renderCardSound")
        .mockResolvedValue({ status: "error", error: { kind: "NotFound", message: "" } });
      await mount(4);
      const ask = async (role: string) => {
        const frame = frameIn(role);
        draw(frame);
        act(() => {
          const data = { v: 1, type: "audio:host", id: 1, filename: `${role}.mp3` };
          window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow }));
        });
        await flush();
      };
      await ask("next");
      await ask("outgoing");
      expect(read).not.toHaveBeenCalled();
      await ask("active");
      expect(read.mock.calls).toEqual([["active.mp3"]]);
    });

    it("answers faster than that still give each card a page of its own", async () => {
      await mount(6);
      const pages = [frameIn("active")];
      const all = () => [...document.querySelectorAll("iframe")];
      for (let i = 0; i < 4; i++) {
        const before = all();
        answerGood();
        expect(all(), "the answer itself changes no page: that would hold it up").toEqual(before);
        await flush();
        expect(pages, "a page that had a card").not.toContain(frameIn("active"));
        pages.push(frameIn("active"));
      }
    });

    it("after an Undo no page that had a card is used again", async () => {
      const t = await mount(6);
      const before = ["active", "next"].map(frameIn);
      await act(() => t.session.start());
      await flush();
      expect(before).not.toContain(frameIn("active"));
      for (const frame of before) await closed(frame);
    });

    it("the placeholder stays until the new page has drawn, also for a card that looks the same", async () => {
      const f = fakeApi(6);
      const same = fakeRendered(1);
      f.api.render = () => Promise.resolve({ ...same });
      const session = new StudySession(f.api);
      renderThemed(<Reviewer session={session} deckName="Spanish::Verbs" />);
      await act(() => session.start());
      await flush();
      for (let i = 0; i < 3; i++) {
        draw(frameIn("active"));
        expect(busy()).not.toBeInTheDocument();
        answerGood();
        await flush();
        // The next card's page has not drawn it yet.
        expect(busy()).toBeInTheDocument();
      }
    });

    it("closing the page that left, and drawing the card after next, does not stop the new card's speech", async () => {
      const cancel = vi.fn();
      vi.stubGlobal("speechSynthesis", {
        cancel,
        speak: vi.fn(),
        getVoices: () => [],
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
      await mount(4);
      const leaving = frameIn("active");
      const next = frameIn("next");
      answerGood();
      // On stage in the answer's commit: from here on the next card may speak.
      draw(next);
      expect(leaving.isConnected).toBe(true);
      cancel.mockClear();
      await closed(leaving);
      draw(frameIn("outgoing"));
      draw(frameIn("next"));
      expect(cancel).not.toHaveBeenCalled();
    });
  });

  it("scrolls to #answer only after the stage has taken the answer's height (REVIEWER-SHOT-STABLE)", async () => {
    await mount();
    const frame = activeFrame();
    const win = frame?.contentWindow;
    if (!win) throw new Error("no active frame");
    const sent = vi.spyOn(win, "postMessage");
    const fromFrame = (data: unknown) => {
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { data, source: win }));
      });
    };
    const lastSeq = () =>
      sent.mock.calls
        .map((c) => c[0] as { type: string; payload?: { seq: number } })
        .filter((m) => m.type === "render")
        .at(-1)?.payload?.seq;
    const area = screen.getByRole("region", { name: "Card area" });
    const stage = frame.closest("[data-slot-role]")?.parentElement;
    const heightWhenScrolled: (string | undefined)[] = [];
    let top = 0;
    Object.defineProperty(area, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
        if (v > 0) heightWhenScrolled.push(stage?.style.height);
      },
    });
    fromFrame({ v: 1, type: "ready" });
    fromFrame({ v: 1, type: "drawn", seq: lastSeq(), height: 300, answerTop: null });
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    fromFrame({ v: 1, type: "drawn", seq: lastSeq(), height: 2000, answerTop: 1800 });
    // jsdom lays nothing out: the stage sits at the card area's top, so #answer lands 8 above.
    expect(top).toBe(1792);
    expect(heightWhenScrolled).toEqual(["2000px"]);
  });

  // STUDY-REVEAL-JITTER: the tile grows in the task of the active frame's message, with the frame,
  // not at React's later commit: no rendering update shows the answer cut off at the old height.
  it("grows the card host in the task of the active frame's drawn, before React commits", async () => {
    await mount();
    const frame = activeFrame();
    const win = frame?.contentWindow;
    if (!win) throw new Error("no active frame");
    const sent = vi.spyOn(win, "postMessage");
    const post = (data: unknown) => {
      window.dispatchEvent(new MessageEvent("message", { data, source: win }));
    };
    const lastSeq = () =>
      sent.mock.calls
        .map((c) => c[0] as { type: string; payload?: { seq: number } })
        .filter((m) => m.type === "render")
        .at(-1)?.payload?.seq;
    const host = frame.closest<HTMLElement>("[data-card-host]");
    act(() => {
      post({ v: 1, type: "ready" });
    });
    act(() => {
      post({ v: 1, type: "drawn", seq: lastSeq(), height: 33, answerTop: null });
    });
    expect(host?.style.height).toBe("33px");
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    const inTask: (string | undefined)[] = [];
    act(() => {
      post({ v: 1, type: "drawn", seq: lastSeq(), height: 89, answerTop: 40 });
      inTask.push(host?.style.height, frame.style.height);
      post({ v: 1, type: "resize", height: 120, answerTop: 40 });
      inTask.push(host?.style.height, frame.style.height);
    });
    expect(inTask).toEqual(["89px", "89px", "120px", "120px"]);
    expect(host?.style.height).toBe("120px");
  });

  // Review round 1: the leaving frame's handlers are refreshed in a passive effect, so its late
  // resize can still look "active"; the tile must keep the new card's height.
  it("a late resize from the frame that just left does not change the card host's height", async () => {
    const f = fakeApi(3);
    const session = new StudySession(f.api);
    const from: { win: Window | null; height: number } = { win: null, height: 500 };
    let seen: string | undefined;
    const onSent = (hostHeight: string | undefined) => {
      seen = hostHeight;
    };
    renderThemed(
      <>
        <Reviewer session={session} deckName="Spanish::Verbs" onExit={vi.fn()} />
        <LateResize session={session} from={from} onSent={onSent} />
      </>,
    );
    await act(() => session.start());
    await flush();
    const frameOf = (role: string) => {
      const frame = document.querySelector<HTMLIFrameElement>(`[data-slot-role="${role}"] iframe`);
      const win = frame?.contentWindow;
      if (!frame || !win) throw new Error(`no ${role} frame`);
      const sent = vi.spyOn(win, "postMessage");
      const seq = () =>
        sent.mock.calls
          .map((c) => c[0] as { type: string; payload?: { seq: number } })
          .filter((m) => m.type === "render")
          .at(-1)?.payload?.seq;
      const post = (data: object) => {
        act(() => {
          window.dispatchEvent(new MessageEvent("message", { data, source: win }));
        });
      };
      return { frame, win, seq, post };
    };
    const active = frameOf("active");
    const next = frameOf("next");
    const host = active.frame.closest<HTMLElement>("[data-card-host]");
    active.post({ v: 1, type: "ready" });
    active.post({ v: 1, type: "drawn", seq: active.seq(), height: 89, answerTop: null });
    next.post({ v: 1, type: "ready" });
    next.post({ v: 1, type: "drawn", seq: next.seq(), height: 89, answerTop: null });
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    active.post({ v: 1, type: "drawn", seq: active.seq(), height: 89, answerTop: 40 });
    expect(host?.style.height).toBe("89px");
    from.win = active.win;
    fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
    await flush();
    expect(next.frame.closest("[data-slot-role]")).toHaveAttribute("data-slot-role", "active");
    // Not written at all (the gate), not just repaired by the next commit (the re-assert).
    expect(seen).toBe("89px");
    expect(host?.style.height).toBe("89px");
  });

  // Review round 2: a direct write lands before its default-lane `heights` update; a more urgent
  // commit in between (a key, a menu) must not put the stale height back (one clipped frame).
  it("an urgent commit before the heights state updates keeps the height the frame reported", async () => {
    await mount();
    const frameOf = (role: string) => {
      const frame = document.querySelector<HTMLIFrameElement>(`[data-slot-role="${role}"] iframe`);
      const win = frame?.contentWindow;
      if (!frame || !win) throw new Error(`no ${role} frame`);
      const sent = vi.spyOn(win, "postMessage");
      const seq = () =>
        sent.mock.calls
          .map((c) => c[0] as { type: string; payload?: { seq: number } })
          .filter((m) => m.type === "render")
          .at(-1)?.payload?.seq;
      const message = (data: object) => {
        window.dispatchEvent(new MessageEvent("message", { data, source: win }));
      };
      return { frame, seq, message };
    };
    const active = frameOf("active");
    const next = frameOf("next");
    const host = active.frame.closest<HTMLElement>("[data-card-host]");
    act(() => {
      active.message({ v: 1, type: "ready" });
    });
    act(() => {
      active.message({ v: 1, type: "drawn", seq: active.seq(), height: 89, answerTop: null });
      next.message({ v: 1, type: "ready" });
    });
    expect(host?.style.height).toBe("89px");
    // Outside act, so React schedules the default-lane update as the app would (a later task).
    const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
    const wasAct = actEnv.IS_REACT_ACT_ENVIRONMENT;
    actEnv.IS_REACT_ACT_ENVIRONMENT = false;
    let afterUrgent: string | undefined;
    try {
      // The answer grows: direct write now, the `heights` update in a lane below the urgent one
      // (a transition here; a default-lane message update in the app).
      startTransition(() => {
        active.message({ v: 1, type: "resize", height: 300, answerTop: null });
      });
      expect(host?.style.height).toBe("300px");
      // An urgent commit (sync lane) of the same stage, before the default-lane update renders.
      flushSync(() => {
        next.message({ v: 1, type: "resize", height: 40, answerTop: null });
      });
      afterUrgent = host?.style.height;
    } finally {
      actEnv.IS_REACT_ACT_ENVIRONMENT = wasAct;
    }
    expect(afterUrgent).toBe("300px");
    // And once the lower-priority update commits, the height stays.
    await waitFor(() => {
      expect(host?.style.height).toBe("300px");
    });
  });

  it("the card area resolves the --study-answer-margin token as its scroll padding", async () => {
    await mount();
    const area = screen.getByRole("region", { name: "Card area" });
    expect(area.className.split(/\s+/)).toContain("scroll-pt-(--study-answer-margin)");
  });

  describe("scroll to #answer in the card area's coordinates (AW-REF-c1)", () => {
    // The card area is 800 tall and starts at 100; the card's host (inside the tile's padding)
    // starts 400 below the card area's top, where the anchor padding put it.
    async function reveal(answerTop: number, prepare?: (area: HTMLElement) => void) {
      await mount();
      const frame = activeFrame();
      const win = frame?.contentWindow;
      if (!win) throw new Error("no active frame");
      const sent = vi.spyOn(win, "postMessage");
      const fromFrame = (data: unknown) => {
        act(() => {
          window.dispatchEvent(new MessageEvent("message", { data, source: win }));
        });
      };
      const lastSeq = () =>
        sent.mock.calls
          .map((c) => c[0] as { type: string; payload?: { seq: number } })
          .filter((m) => m.type === "render")
          .at(-1)?.payload?.seq;
      const area = screen.getByRole("region", { name: "Card area" });
      const host = frame.closest("[data-slot-role]")?.parentElement;
      if (!host) throw new Error("no card host");
      let top = 0;
      const scrolls: number[] = [];
      Object.defineProperty(area, "scrollTop", {
        configurable: true,
        get: () => top,
        set: (v: number) => {
          top = v;
          scrolls.push(v);
        },
      });
      Object.defineProperty(area, "clientHeight", { configurable: true, value: 800 });
      area.getBoundingClientRect = () =>
        DOMRect.fromRect({ x: 0, y: 100, width: 600, height: 800 });
      host.getBoundingClientRect = () =>
        DOMRect.fromRect({ x: 0, y: 500 - top, width: 552, height: 2000 });
      fromFrame({ v: 1, type: "ready" });
      fromFrame({ v: 1, type: "drawn", seq: lastSeq(), height: 300, answerTop: null });
      scrolls.length = 0;
      prepare?.(area);
      fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
      fromFrame({ v: 1, type: "drawn", seq: lastSeq(), height: 2000, answerTop });
      return scrolls;
    }

    it("scrolls when #answer is below 60 % of the view, and lands it 8 below the top", async () => {
      // #answer at 400 + 300 = 700 in the view (> 480): scroll by 700 − 8.
      expect(await reveal(300)).toEqual([692]);
    });

    // AW-REF-c1 r2: the margin is the --study-answer-margin token as the browser resolves it on
    // the card area (its scroll-padding-top), read when the scroll is computed; 8 without CSS.
    it("lands #answer the card area's resolved --study-answer-margin below the top", async () => {
      const scrolls = await reveal(300, (area) => {
        area.style.setProperty("scroll-padding-top", "20px");
      });
      expect(scrolls).toEqual([680]);
    });

    it("does not scroll when #answer is already in the upper 60 % of the view", async () => {
      // #answer at 400 + 50 = 450 in the view (≤ 480).
      expect(await reveal(50)).toEqual([]);
    });
  });

  // Budget unchanged (p95 < 50 ms) with the full 40 samples; only the test timeout is longer so
  // a loaded gate machine doesn't hit the 5 s default (FIX-UI-1). Two limits over the same span:
  // - CPU time < 50 ms catches work added between the marks (a slower render or commit). It leaves
  //   out the time this thread waits for a core, which alone pushed wall time past 50 ms on a
  //   loaded machine.
  // - Wall time < 200 ms catches a long wait that holds up the commit without using CPU.
  // A second mark moved into a timer is caught by the sample count instead: the loop doesn't wait
  // for it, so the last answers have no measure yet.
  it(
    "records answer → next card measures under the 50 ms budget",
    { timeout: 120_000 },
    async () => {
      await mount(60);
      const cpu = recordAnswerCpu();
      const user = userEvent.setup();
      for (let i = 0; i < 40; i += 1) {
        await user.keyboard(" ");
        await user.keyboard(" ");
        await flush();
      }
      const durations = answerToNextDurations();
      expect(durations.length).toBeGreaterThanOrEqual(40);
      expect(performance.getEntriesByName(ANSWER_TO_NEXT_MEASURE).length).toBe(durations.length);
      expect(cpu.length).toBe(durations.length);
      const summary = (values: readonly number[]) =>
        [50, 95, 100].map((p) => percentile(values, p).toFixed(1)).join(" / ");
      const timings = `p50 / p95 / max in ms: CPU ${summary(cpu)}, wall ${summary(durations)}`;
      expect(percentile(cpu, 95), timings).toBeLessThan(50);
      expect(percentile(durations, 95), timings).toBeLessThan(200);
    },
  );

  it("card area is focusable for keyboard scrolling but keeps Space/Enter for the reviewer", async () => {
    const t = await mount(3);
    const user = userEvent.setup();
    const area = screen.getByRole("region", { name: "Card area" });
    expect(area).toHaveAttribute("tabindex", "0");
    area.focus();
    expect(area).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByRole("group", { name: "Answer" })).toBeInTheDocument();
    expect(area).toHaveFocus();
    await user.keyboard("{Enter}");
    await flush();
    expect(t.answers.at(-1)?.rating).toBe("good");
  });

  it("shows the done state with a way back", async () => {
    const t = await mount(0);
    expect(screen.getByRole("heading", { name: "All caught up" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to Decks" }));
    expect(t.onExit).toHaveBeenCalled();
  });

  it("shows an error with retry", { timeout: 15_000 }, async () => {
    const f = fakeApi(2);
    f.api.fail.queue = true;
    const session = new StudySession(f.api);
    renderThemed(<Reviewer session={session} deckName="Default" />);
    await act(() => session.start());
    expect(
      screen.getByRole("heading", { name: "Couldn’t load the next card" }),
    ).toBeInTheDocument();
    f.api.fail.queue = false;
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    // Retry reloads asynchronously (loading → question); wait for it instead of a fixed flush.
    expect(
      await screen.findByRole("button", { name: /Show Answer/ }, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  // PASS-C: what the error screen says, and what it lets the keyboard do.
  describe("the error screen", () => {
    const FULL = "database or disk is full";
    const DB =
      "Your collection couldn’t be read or saved. Close other programs using it and try again.";
    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
    });
    // An answer that showed no next card leaves its performance pair open for the next test.
    afterEach(() => {
      markAnswer();
      markNextShown();
    });
    const good = (t: Awaited<ReturnType<typeof mount>>) => {
      act(() => {
        t.session.reveal();
        t.session.answer("good");
      });
    };
    const lose = async (answers: number) => {
      const t = await mount(4);
      const sent = vi.fn(() => Promise.reject(new CommandError({ kind: "Db", message: FULL })));
      t.api.answer = sent;
      for (let i = 0; i < answers; i += 1) good(t);
      await flush();
      return { ...t, sent };
    };
    const alert = () => within(screen.getByRole("alert"));

    it.each([
      [1, "Your last answer wasn’t saved"],
      [2, "Your last 2 answers weren’t saved"],
    ])("%i lost: the title says so, in an alert with the sentence", async (lost, title) => {
      const t = await lose(lost);
      expect(t.sent).toHaveBeenCalledTimes(1);
      expect(alert().getByRole("heading", { name: title })).toBeInTheDocument();
      expect(alert().getByText(DB)).toBeInTheDocument();
      expect(alert().getByText(FULL)).toBeInTheDocument();
    });

    it("a saved answer whose refresh failed is not called lost", async () => {
      const t = await mount(4);
      t.api.fail.queue = true;
      good(t);
      await flush();
      expect(t.answers).toHaveLength(1);
      expect(
        alert().getByRole("heading", { name: "Couldn’t load the next card" }),
      ).toBeInTheDocument();
      expect(alert().getByText("queue failed")).toBeInTheDocument();
    });

    it("Try Again takes the focus the undo chip had", async () => {
      const t = await mount(4);
      t.api.answer = () => Promise.reject(new CommandError({ kind: "Db", message: FULL }));
      good(t);
      act(() => {
        screen.getByRole("button", { name: "Undo Good" }).focus();
      });
      await flush();
      expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
      expect(document.querySelectorAll("[data-screen-action]")).toHaveLength(1);
    });

    it.each([
      [
        "goes to the message, one Tab before Try Again, when the card area that had it is gone",
        "[data-screen-scroller]",
        true,
      ],
      ["stays on another control that has it", "header button", false],
    ])("the focus %s (G35)", async (_, from, moves) => {
      const t = await mount(4);
      t.api.answer = () => Promise.reject(new CommandError({ kind: "Db", message: FULL }));
      const had = document.querySelector<HTMLElement>(from);
      good(t);
      act(() => {
        had?.focus();
      });
      expect(had).toHaveFocus();
      await flush();
      expect(moves ? screen.getByRole("alert") : had).toHaveFocus();
      if (!moves) return;
      // The next Space of someone grading fast doesn't press Try Again unread.
      const user = userEvent.setup();
      await user.keyboard(" ");
      expect(screen.getByRole("alert")).toHaveFocus();
      await user.tab();
      expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
    });

    it("Space and Enter on Details and Copy stay theirs: no grade, reveal or reload", async () => {
      const t = await lose(1);
      const user = userEvent.setup();
      const reads = t.calls.queuedCards;
      const taken: boolean[] = [];
      const after = (e: KeyboardEvent) => taken.push(e.defaultPrevented);
      window.addEventListener("keydown", after);
      try {
        for (const el of [
          screen.getByText("Details"),
          screen.getByRole("button", { name: "Copy", hidden: true }),
        ]) {
          act(() => {
            el.focus();
          });
          expect(el).toHaveFocus();
          await user.keyboard(" {Enter}");
        }
      } finally {
        window.removeEventListener("keydown", after);
      }
      await flush();
      // Not prevented, so the browser's own press opens Details and presses Copy.
      expect(taken).toEqual([false, false, false, false]);
      expect(await navigator.clipboard.readText()).toBe(FULL);
      expect(t.session.getSnapshot().phase).toBe("error");
      expect(t.sent).toHaveBeenCalledTimes(1);
      expect(t.calls.queuedCards).toBe(reads);
    });
  });

  it("pauses the answer timer while the document is hidden", async () => {
    const t = await mount();
    const spy = vi.spyOn(t.session, "setHidden");
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(spy).toHaveBeenLastCalledWith(true);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(spy).toHaveBeenLastCalledWith(false);
  });
});

describe("the reviewer bar (§5.3 Bar)", () => {
  it("leaves the session from a round End Session button", async () => {
    const t = await mount();
    fireEvent.click(screen.getByRole("button", { name: "End Session" }));
    expect(t.onExit).toHaveBeenCalledTimes(1);
  });

  it("names a short path by itself, with nothing hidden", async () => {
    await mount();
    const heading = screen.getByRole("heading", { level: 2, name: "Spanish › Verbs" });
    expect(heading.querySelector(".sr-only")).toBeNull();
  });

  it("has no leave button when there is nowhere to go", async () => {
    const session = new StudySession(fakeApi(2).api);
    renderThemed(<Reviewer session={session} deckName="Spanish" />);
    await act(() => session.start());
    expect(screen.queryByRole("button", { name: "End Session" })).toBeNull();
  });

  it("shows the last two parts of the deck path, isolated, with the whole path in a tooltip", async () => {
    const session = new StudySession(fakeApi(2).api);
    renderThemed(<Reviewer session={session} deckName="Languages::Spanish::Vocabulary" />);
    await act(() => session.start());
    // Screen readers hear the whole path; the visible text is its end (label in name, 2.5.3).
    const heading = screen.getByRole("heading", {
      level: 2,
      name: "Languages › Spanish › Vocabulary",
    });
    const hidden = heading.querySelector(".sr-only");
    expect(hidden).toHaveTextContent(/^Languages ›$/);
    expect(heading.querySelector("[data-deck-path-shown]")).toHaveTextContent(
      /^Spanish › Vocabulary$/,
    );
    expect(heading.querySelector("bdi")).toHaveTextContent(/^Languages › Spanish › Vocabulary$/);
    expect(heading).toHaveClass("truncate");
    await userEvent.setup().hover(heading);
    expect(
      await screen.findByText("Languages › Spanish › Vocabulary", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it("shows session progress after the counts are known, its end in the last answer's colour", async () => {
    const t = await mount(3);
    const bar = screen.getByRole("progressbar", { name: "Session progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(document.querySelector("[data-session-cap]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Hard/ }));
    await flush();
    // One answered, two left.
    expect(bar).toHaveAttribute("aria-valuenow", "33");
    expect(document.querySelector("[data-session-cap]")).toHaveClass("bg-hard");
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Easy/ }));
    await flush();
    expect(bar).toHaveAttribute("aria-valuenow", "67");
    expect(document.querySelector("[data-session-cap]")).toHaveClass("bg-easy");
    expect(t.answers.map((a) => a.rating)).toEqual(["hard", "easy"]);
  });

  // AW-REF-c1 r2: the reviewer takes focus only from code (the undo chip's last fallback); a click
  // on empty bar space must not focus it (and draw its focus ring).
  it("a click on empty bar space does not focus the reviewer", async () => {
    await mount();
    const region = screen.getByRole("region", { name: "Study" });
    const header = region.querySelector("header");
    if (!header) throw new Error("no bar");
    await userEvent.setup().click(header);
    expect(region).not.toHaveFocus();
  });

  // AW-REF-c1 r3: the guard is for keyboard focus only. After a mouse pick in the ••• menu, the
  // menu hands focus back to its trigger; Space must then reveal, not reopen the menu.
  // (Here, not in ReviewerActions.test.tsx: a menu click there fails to open after that file's
  // fake-timer tests, with or without this fix.)
  it("after a mouse pick in the ••• menu, Space reveals and Enter grades", async () => {
    const f = fakeApi(3);
    const session = new StudySession(f.api);
    renderThemed(<Reviewer session={session} deckName="Spanish" onCardInfo={vi.fn()} />);
    await act(() => session.start());
    await flush();
    const t = { session, answers: f.answers, user: userEvent.setup() };
    const trigger = screen.getByRole("button", { name: "More actions" });
    await t.user.click(trigger);
    const menu = await screen.findByRole("menu", { name: "More actions" });
    await t.user.click(within(menu).getByRole("menuitem", { name: /Card Info/ }));
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    expect(trigger).toHaveFocus();
    await t.user.keyboard(" ");
    expect(t.session.getSnapshot().phase).toBe("answer");
    expect(screen.queryByRole("menu")).toBeNull();
    await t.user.keyboard("{Enter}");
    await act(() => t.session.idle());
    expect(t.answers.map((a) => a.rating)).toEqual(["good"]);
  });

  it("hides the session bar until the counts are known", () => {
    const session = new StudySession(fakeApi(2).api);
    renderThemed(<Reviewer session={session} deckName="Spanish" />);
    expect(screen.queryByRole("progressbar", { name: "Session progress" })).toBeNull();
  });

  // WCAG 2.1.1 and 1.4.13: the full path and the count names are reachable by keyboard; focus
  // shows the tooltip and Escape dismisses it.
  it("Tab reaches the deck path and each count; focus opens its tooltip, Escape closes it", async () => {
    const session = new StudySession(fakeApi(3, (i) => (i === 0 ? "new" : "review")).api);
    renderThemed(
      <Reviewer session={session} deckName="Languages::Spanish::Vocabulary" onExit={vi.fn()} />,
    );
    await act(() => session.start());
    await flush();
    const user = userEvent.setup();
    const heading = screen.getByRole("heading", {
      level: 2,
      name: "Languages › Spanish › Vocabulary",
    });
    const counts = within(screen.getByRole("group", { name: "Cards left" }));
    const trigger = (text: string) => counts.getByText(text).parentElement;
    const stops: [HTMLElement | null, string][] = [
      [heading, "Languages › Spanish › Vocabulary"],
      [trigger("1"), "1 new"],
      [trigger("0"), "0 learning"],
      [trigger("2"), "2 to review"],
    ];
    await user.tab(); // End Session
    for (const [stop, tip] of stops) {
      await user.tab();
      // jsdom has no `inert`: Tab would stop on the hidden undo chip, which a browser skips.
      if (document.activeElement?.closest("[data-undo-chip]")) await user.tab();
      expect(stop).toHaveFocus();
      expect(await screen.findByText(tip, {}, { timeout: 3000 })).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByText(tip)).toBeNull();
      });
      expect(stop).toHaveFocus();
    }
  });

  it("Space and 1–4 still grade the card while a bar tooltip's trigger has focus", async () => {
    const t = await mount(3, (i) => (i === 0 ? "new" : "review"));
    const user = userEvent.setup();
    for (const stop of [
      screen.getByRole("heading", { level: 2, name: "Spanish › Verbs" }),
      within(screen.getByRole("group", { name: "Cards left" })).getByText("2").parentElement,
    ]) {
      if (!stop) throw new Error("no trigger");
      act(() => {
        stop.focus();
      });
      expect(stop).toHaveFocus();
      await user.keyboard(" ");
      await flush();
      expect(screen.getByRole("group", { name: "Answer" })).toBeInTheDocument();
      await user.keyboard("2");
      await flush();
    }
    expect(t.answers.map((a) => a.rating)).toEqual(["hard", "hard"]);
  });

  it("gives each count a tooltip with its kind", async () => {
    await mount(3, (i) => (i === 0 ? "new" : "review"));
    const counts = screen.getByRole("group", { name: "Cards left" });
    const review = within(counts).getByText("2");
    expect(review).toHaveClass("font-semibold", "tabular-nums");
    await userEvent.setup().hover(review);
    expect(await screen.findByText("2 to review", {}, { timeout: 3000 })).toBeInTheDocument();
  });
});

// P15.04g: focus never drops to the page when its half of the answer bar hides (WCAG 2.4.3), the
// reveal and the next card are announced (§7, WCAG 4.1.3), and each count's focus stop has a role
// and a name (WCAG 4.1.2).
describe("reviewer accessibility (P15.04g)", () => {
  const showAnswer = () => screen.getByRole("button", { name: /Show Answer/ });
  // Asked for while the answer is shown (the hidden half is aria-hidden); `hidden` finds a grade
  // that is about to leave too.
  const grade = (name: string) =>
    screen.getByRole("button", { name: new RegExp(`^${name}`), hidden: true });
  const pressFocused = (button: HTMLElement) => {
    act(() => {
      button.focus();
    });
    fireEvent.click(button);
  };
  const focusInInert = () => document.activeElement?.closest("[inert]") ?? null;

  it("Show Answer that had focus hands it to Good on reveal, never to the page", async () => {
    await mount(3);
    pressFocused(showAnswer());
    expect(grade("Good")).toHaveFocus();
    expect(focusInInert()).toBeNull();
  });

  it("a grade that had focus hands it to the next card's Show Answer", async () => {
    await mount(3);
    fireEvent.click(showAnswer());
    pressFocused(grade("Hard"));
    expect(showAnswer()).toHaveFocus();
    expect(focusInInert()).toBeNull();
  });

  it("while the next card loads, focus waits on the card area, then goes to Show Answer", async () => {
    const t = await mount(3);
    fireEvent.click(showAnswer());
    // Answered before the refresh prefetched card 3: the second answer leaves the session loading.
    fireEvent.click(grade("Good"));
    fireEvent.click(showAnswer());
    pressFocused(grade("Good"));
    expect(t.session.getSnapshot().phase).toBe("loading");
    expect(screen.getByRole("region", { name: "Card area" })).toHaveFocus();
    await flush();
    expect(t.session.getSnapshot().phase).toBe("question");
    expect(showAnswer()).toHaveFocus();
  });

  it("a held Enter on Show Answer reveals but does not also grade the card", async () => {
    const t = await mount(3);
    act(() => {
      showAnswer().focus();
    });
    await userEvent.setup().keyboard("{Enter>3/}");
    await flush();
    expect(t.session.getSnapshot().phase).toBe("answer");
    expect(t.answers).toHaveLength(0);
  });

  it("announces the reveal and the next card, with the answer given, in one polite region", async () => {
    await mount(3);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    fireEvent.click(showAnswer());
    expect(status).toHaveTextContent("Answer shown");
    fireEvent.click(grade("Hard"));
    expect(status).toHaveTextContent("Hard. Next card");
    await flush();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(status).toHaveTextContent("Hard. Next card");
  });

  it("gives each count's focus stop a role and a name", async () => {
    await mount(3, (i) => (i === 0 ? "new" : "review"));
    const counts = within(screen.getByRole("group", { name: "Cards left" }));
    for (const name of ["1 new, current card", "0 learning", "2 to review"])
      expect(counts.getByRole("img", { name })).toHaveAttribute("tabindex", "0");
  });
});

// Once the undo chip has gone, only the session bar's cap says what the last answer was, by colour.
// The chip's slot then names it in words until the next answer (WCAG 1.4.1).
describe("the last answer's name in the undo chip's slot (PROGRESS-LAST-RATING-TEXT)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Testing Library drains on the fake clock only when it sees Jest's timers (FLAKE-UNDER-LOAD).
    vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const answer = async (session: StudySession, rating: "again" | "good") => {
    act(() => {
      session.reveal();
      session.answer(rating);
    });
    await wait(0);
  };
  const chip = () => document.querySelector<HTMLElement>("[data-undo-chip]");
  const name = () => document.querySelector<HTMLElement>("[data-last-rating]");
  /** The name on screen: null when there is none, or it is faded out. */
  const shownName = () => {
    const el = name();
    return el && !el.classList.contains("opacity-0") ? el.textContent : null;
  };
  const cap = () => document.querySelector("[data-session-cap]");

  it("shows nothing while the chip is live, and the answer's name once it has gone", async () => {
    const t = await mount();
    await answer(t.session, "good");
    await wait(4999);
    expect(chip()).not.toHaveAttribute("inert");
    expect(shownName()).toBeNull();
    await wait(1);
    expect(shownName()).toBe("Good");
    // The chip itself is as before: hidden, inert and unclickable, and the name is not inside it.
    expect(chip()).toHaveAttribute("inert");
    expect(chip()).toHaveAttribute("aria-hidden", "true");
    expect(chip()).toHaveClass("opacity-0", "pointer-events-none");
    expect(chip()?.contains(name())).toBe(false);
  });

  it("gives way to the next answer's chip, then names that answer", async () => {
    const t = await mount();
    await answer(t.session, "good");
    await wait(5000);
    expect(shownName()).toBe("Good");
    await answer(t.session, "again");
    expect(shownName()).toBeNull();
    await wait(5000);
    expect(shownName()).toBe("Again");
    expect(cap()).toHaveClass("bg-again");
  });

  it("is not there before any answer, nor after an undo, like the session bar's cap", async () => {
    const undo: Partial<ReviewerActionsApi> = {
      collectionUndo: () =>
        Promise.resolve({
          status: "ok",
          data: { output: null, op: "answerCard", changes: changes("cards"), undoStep: null },
        }),
    };
    const t = await mount(3, undefined, undefined, { actionsApi: undo as ReviewerActionsApi });
    await wait(5000);
    expect(name()).toBeNull();
    expect(cap()).toBeNull();
    await answer(t.session, "good");
    await wait(5000);
    expect(shownName()).toBe("Good");
    expect(cap()).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "z", code: "KeyZ" });
    await wait(0);
    await wait(0);
    expect(name()).toBeNull();
    expect(cap()).toBeNull();
  });

  it("is hidden from screen readers, which the status region already told", async () => {
    const t = await mount();
    await answer(t.session, "good");
    expect(screen.getByRole("status")).toHaveTextContent("Good. Next card");
    await wait(5000);
    expect(name()).toHaveAttribute("aria-hidden", "true");
  });

  it("is out of the flow at the slot's inline start and only fades, as the chip does", async () => {
    const t = await mount();
    await answer(t.session, "good");
    // There before it shows, so it can fade in.
    expect(name()).toHaveTextContent("Good");
    expect(name()).toHaveClass("absolute", "inset-y-0", "start-0", "pointer-events-none");
    expect(name()).toHaveClass("transition-opacity", "duration-(--motion-dur-micro)", "ease-fade");
    expect(name()?.parentElement).toBe(chip()?.parentElement);
    expect(name()?.parentElement).toHaveClass("relative");
  });
});
