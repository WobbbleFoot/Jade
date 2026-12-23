// Study's card changes and the frame probe (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade
// ladder", §5.3 "Next card"; AW-MOTION-c-m2): each next-card fade is timed, and at card level 0 the
// next card swaps in at once, untimed. The probe module is faked; frames are fake (no real time).
import { act, fireEvent, screen } from "@testing-library/react";
import { renderThemed } from "../../design/testing";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let state = { cardLevel: 1 };
  /** Each probe started, with the `ran` of every call to its stop. */
  const probes: boolean[][] = [];
  /** The fade length (ms) each stop was given. */
  const fades: (number | undefined)[] = [];
  return {
    probes,
    fades,
    setCardLevel(cardLevel: number) {
      state = { cardLevel };
      for (const listener of listeners) listener();
    },
    module: {
      probeCard: () => {
        const calls: boolean[] = [];
        probes.push(calls);
        return (ran: boolean, fadeMs?: number) => {
          calls.push(ran);
          fades.push(fadeMs);
        };
      },
      motionState: () => state,
      onMotionState: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
});

vi.mock("../../design/frame-probe", () => fake.module);

/** A fake animation-frame clock: `frame()` runs the callbacks waiting for the next frame. */
function fakeFrames() {
  let waiting = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    waiting.set(++id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    waiting.delete(handle);
  });
  return {
    frame(t = 0) {
      const now = waiting;
      waiting = new Map();
      for (const cb of now.values()) cb(t);
    },
    /** How many callbacks wait for the next frame. */
    get waiting() {
      return waiting.size;
    },
  };
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

async function mount(count = 4) {
  const f = fakeApi(count);
  const session = new StudySession(f.api);
  const utils = renderThemed(<Reviewer session={session} deckName="Spanish::Verbs" />);
  await act(() => session.start());
  await flush();
  return { ...f, session, ...utils };
}

const slot = (role: string) => {
  const el = document.querySelector<HTMLElement>(`[data-slot-role="${role}"]`);
  if (!el) throw new Error(`no ${role} slot`);
  return el;
};

/** The frame in a slot says its card is drawn (as the REVIEWER-SHOT-STABLE tests do). */
function draw(role: string) {
  const frame = slot(role).querySelector("iframe");
  const win = frame?.contentWindow;
  if (!win) throw new Error(`no ${role} frame`);
  const sent = vi.spyOn(win, "postMessage");
  const post = (data: object) => {
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data, source: win }));
    });
  };
  post({ v: 1, type: "ready" });
  const seq = sent.mock.calls
    .map((c) => c[0] as { type: string; payload?: { seq: number } })
    .filter((m) => m.type === "render")
    .at(-1)?.payload?.seq;
  post({ v: 1, type: "drawn", seq, height: 89, answerTop: null });
}

/** Reveal, then Good: the active slot switches to the next card. */
async function answerGood() {
  fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
  await flush();
}

/** The active slot's opacity transition ends (or is cancelled). */
function transition(type: "transitionend" | "transitioncancel", el = slot("active")) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: "opacity" });
  act(() => {
    el.dispatchEvent(event);
  });
}

/** jsdom's own `getComputedStyle`, before any spy. */
const realComputedStyle = window.getComputedStyle.bind(window);

/** `getComputedStyle`, with `el` computing `transitionDuration` as `duration` when given. */
function computedDuration(pick: (el: Element) => string | null) {
  vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
    const style = realComputedStyle(el, pseudo);
    const duration = pick(el);
    if (duration === null) return style;
    return new Proxy(style, {
      get: (target, key) =>
        key === "transitionDuration" ? duration : (Reflect.get(target, key) as unknown),
    });
  });
}

beforeEach(() => {
  fake.probes.splice(0);
  fake.fades.splice(0);
  fake.setCardLevel(1);
  // jsdom has no stylesheet, so every element computes "0s": a slot with the fade class computes
  // the card duration (`--motion-dur-card`, 100 ms) as the browser does.
  computedDuration((el) =>
    el instanceof HTMLElement &&
    el.hasAttribute("data-slot-role") &&
    el.className.includes("duration-(--motion-dur-card)")
      ? "0.1s"
      : null,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Study's card changes and the frame probe", () => {
  it("times one probe per card switch, stopped once with ran=true a frame after the fade ends", async () => {
    await mount();
    draw("active");
    draw("next");
    expect(fake.probes).toHaveLength(0);
    await answerGood();
    expect(fake.probes).toEqual([[]]);
    const frames = fakeFrames();
    // Another property's transition, or a bubbled one from inside the slot, is not the fade.
    const other = new Event("transitionend", { bubbles: true });
    Object.defineProperty(other, "propertyName", { value: "transform" });
    act(() => {
      slot("active").dispatchEvent(other);
    });
    transition("transitionend", slot("active").querySelector("iframe") ?? slot("active"));
    frames.frame();
    expect(fake.probes).toEqual([[]]);
    transition("transitionend");
    // Not yet: the probe takes one more frame after the fade.
    expect(fake.probes).toEqual([[]]);
    frames.frame();
    expect(fake.probes).toEqual([[true]]);
    transition("transitionend");
    frames.frame();
    expect(fake.probes).toEqual([[true]]);
  });

  it("a fade that ended gives the probe its length, for one no frame showed", async () => {
    await mount();
    draw("active");
    draw("next");
    await answerGood();
    const frames = fakeFrames();
    transition("transitionend");
    frames.frame();
    expect(fake.fades).toEqual([100]);
  });

  it("a second switch before the fade ends stops the first uncounted and times the new card", async () => {
    await mount();
    draw("active");
    draw("next");
    await answerGood();
    await answerGood();
    expect(fake.probes).toEqual([[false], []]);
  });

  it("unmounting mid-fade stops the probe uncounted", async () => {
    const t = await mount();
    draw("active");
    draw("next");
    await answerGood();
    t.unmount();
    expect(fake.probes).toEqual([[false]]);
  });

  it("a cancelled fade stops the probe uncounted", async () => {
    await mount();
    draw("active");
    draw("next");
    await answerGood();
    transition("transitioncancel");
    expect(fake.probes).toEqual([[false]]);
  });

  it("a card still behind the placeholder when its fade ends is not counted", async () => {
    await mount();
    draw("active");
    // The next card's frame never says drawn: the placeholder shows through the fade.
    await answerGood();
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    const frames = fakeFrames();
    transition("transitionend");
    frames.frame();
    expect(fake.probes).toEqual([[false]]);
  });

  it("at card level 0 the next card swaps in at once (no fade class) and nothing is timed", async () => {
    fake.setCardLevel(0);
    await mount();
    draw("active");
    draw("next");
    expect(slot("active").className.split(/\s+/)).toContain("transition-none");
    expect(slot("active").className).not.toMatch(/transition-opacity|duration-|ease-fade/);
    expect(slot("active").style.opacity).toBe("1");
    await answerGood();
    expect(slot("active").className.split(/\s+/)).toContain("transition-none");
    expect(slot("active").className).not.toMatch(/transition-opacity|duration-|ease-fade/);
    expect(fake.probes).toHaveLength(0);
  });

  it("a drop to card level 0 takes the fade off the active slot", async () => {
    await mount();
    expect(slot("active").className).toMatch(/transition-opacity/);
    act(() => {
      fake.setCardLevel(0);
    });
    expect(slot("active").className).not.toMatch(/transition-opacity/);
    expect(slot("active").className.split(/\s+/)).toContain("transition-none");
  });

  describe("a hidden window and the cap (round 2)", () => {
    /** The switch's timers are fake: the cap fires only when advanced. */
    const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    /** A transition event on the active slot. */
    const fire = (type: string) => {
      const event = new Event(type, { bubbles: true });
      Object.defineProperty(event, "propertyName", { value: "opacity" });
      act(() => {
        slot("active").dispatchEvent(event);
      });
    };
    /** The next slot (active after the switch) computes this transition duration. */
    const nextDuration = (duration: string) => {
      const next = slot("next");
      computedDuration((el) => (el === next ? duration : null));
    };
    let visibility: DocumentVisibilityState = "visible";
    beforeEach(() => {
      visibility = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visibility,
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(document, "visibilityState");
    });

    it("a hidden window ends the change at once, uncounted; a late transitionend changes nothing", async () => {
      await mount();
      draw("active");
      draw("next");
      await answerGood();
      expect(fake.probes).toEqual([[]]);
      act(() => {
        visibility = "hidden";
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(fake.probes).toEqual([[false]]);
      const frames = fakeFrames();
      transition("transitionend");
      frames.frame();
      expect(fake.probes).toEqual([[false]]);
      expect(frames.waiting).toBe(0);
    });

    it.each([
      ["visible all along: the change counts", false, true],
      ["hidden at any point: it is untimed", true, false],
    ])("no transition events at all, the page %s", async (_, hides, counted) => {
      await mount();
      draw("active");
      draw("next");
      const frames = fakeFrames();
      fakeTimers();
      await answerGood();
      expect(fake.probes).toEqual([[]]);
      if (hides)
        for (const state of ["hidden", "visible"] as const)
          act(() => {
            visibility = state;
            document.dispatchEvent(new Event("visibilitychange"));
          });
      // 10 × the 100 ms card fade.
      act(() => {
        vi.advanceTimersByTime(999);
      });
      expect(fake.probes).toEqual(hides ? [[false]] : [[]]);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(fake.probes).toEqual([[counted]]);
      expect(frames.waiting).toBe(0);
    });

    it("a fade that started but never ended is timed at the cap when the card shows", async () => {
      await mount();
      draw("active");
      draw("next");
      fakeTimers();
      await answerGood();
      fire("transitionrun");
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(fake.probes).toEqual([[true]]);
      // With its length: a whole second may have had no second frame to time.
      expect(fake.fades).toEqual([100]);
    });

    it("the cap is 10 × the slot's longest computed duration", async () => {
      await mount();
      draw("active");
      draw("next");
      nextDuration("0.1s, 300ms");
      fakeTimers();
      await answerGood();
      fire("transitionstart");
      act(() => {
        vi.advanceTimersByTime(2999);
      });
      expect(fake.probes).toEqual([[]]);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(fake.probes).toEqual([[true]]);
    });

    it("a duration that can't be read caps at 10 × --motion-dur-card, else 1 s", async () => {
      await mount();
      draw("active");
      draw("next");
      nextDuration("");
      fakeTimers();
      await answerGood();
      act(() => {
        vi.advanceTimersByTime(999);
      });
      expect(fake.probes).toEqual([[]]);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(fake.probes).toEqual([[true]]);
    });

    it("a slot whose computed duration is 0 starts no probe", async () => {
      await mount();
      draw("active");
      draw("next");
      nextDuration("0s");
      await answerGood();
      expect(fake.probes).toHaveLength(0);
    });

    it("a normal transitionend before the cap stops once, and the cap is cleared", async () => {
      await mount();
      draw("active");
      draw("next");
      const frames = fakeFrames();
      fakeTimers();
      await answerGood();
      // The cap is one of the timers waiting (the undo chip's 5 s is another).
      const timers = vi.getTimerCount();
      transition("transitionend");
      frames.frame();
      expect(fake.probes).toEqual([[true]]);
      expect(vi.getTimerCount()).toBe(timers - 1);
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(fake.probes).toEqual([[true]]);
    });
  });
});
