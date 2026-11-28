// Reviewer UI (P11.04, DESIGN_SYSTEM §5.3).
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { connectKeyPort, forgeWindowKey } from "../../card-frame/test-key-port";
import { renderThemed } from "../../design/testing";
import { ANSWER_TO_NEXT_MEASURE, answerToNextDurations, percentile } from "./perf";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

async function mount(count = 3, kinds?: Parameters<typeof fakeApi>[1]) {
  const f = fakeApi(count, kinds);
  const session = new StudySession(f.api);
  const onExit = vi.fn();
  const utils = renderThemed(
    <Reviewer session={session} deckName="Spanish::Verbs" onExit={onExit} />,
  );
  await act(() => session.start());
  await flush();
  return { ...f, session, onExit, ...utils };
}

const activeFrame = () =>
  document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe');

describe("Reviewer", () => {
  beforeEach(() => {
    performance.clearMeasures();
    performance.clearMarks();
  });

  it("shows deck name, counts with the current kind underlined and Show Answer", async () => {
    await mount(3, (i) => (i === 0 ? "new" : "review"));
    expect(screen.getByText("Spanish::Verbs")).toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: /^Good, next in 8d\b/ })).toBeInTheDocument();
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
      /^Again, next in <1m\b/,
      /^Hard, next in 4d\b/,
      /^Good, next in 8d\b/,
      /^Easy, next in 12d\b/,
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
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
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

  it("forged window key messages cannot reveal or grade (F4)", async () => {
    const t = await mount();
    const frame = activeFrame();
    const clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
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

  // Budget unchanged (p95 < 50 ms) with the full 40 samples; only the test timeout is longer so
  // a loaded gate machine doesn't hit the 5 s default (FIX-UI-1).
  it(
    "records answer → next card measures under the 50 ms budget",
    { timeout: 120_000 },
    async () => {
      await mount(60);
      const user = userEvent.setup();
      for (let i = 0; i < 40; i += 1) {
        await user.keyboard(" ");
        await user.keyboard(" ");
        await flush();
      }
      const durations = answerToNextDurations();
      expect(durations.length).toBeGreaterThanOrEqual(40);
      expect(performance.getEntriesByName(ANSWER_TO_NEXT_MEASURE).length).toBe(durations.length);
      expect(percentile(durations, 95)).toBeLessThan(50);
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
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // Retry reloads asynchronously (loading → question); wait for it instead of a fixed flush.
    expect(
      await screen.findByRole("button", { name: /Show Answer/ }, { timeout: 5000 }),
    ).toBeInTheDocument();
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
