/**
 * AW-MOTION-b b3: the motion lab's frame-time panel shows the last screen change's worst and
 * median frame time, its frame count and the device's ladder level, and resets the ladder.
 */
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ladder, probeCard, probeScreen, resetLadder } from "../../design/frame-probe";
import { renderThemed } from "../../design/testing";
import { MotionLab } from "./MotionLab";

/** One timed screen change with these frame times (ms). */
function screenChange(times: number[]) {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frame = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  const stop = probeScreen("today", "deck");
  for (const t of times) frame?.(t);
  stop(true);
  vi.unstubAllGlobals();
}

/** One timed card change with these frame times (ms). */
function cardChange(times: number[]) {
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frame = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  const stop = probeCard();
  for (const t of times) frame?.(t);
  stop(true);
  vi.unstubAllGlobals();
}

const cardPanel = () => within(screen.getByRole("region", { name: "Card-change probe" }));
const panel = () => within(screen.getByRole("region", { name: "Frame-time probe" }));

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  resetLadder();
});

describe("the motion lab's frame-time panel", () => {
  it("shows the last screen change's numbers and the level as they come", () => {
    renderThemed(<MotionLab />);
    act(() => {
      screenChange([0, 16, 32, 53]);
    });
    const p = panel();
    expect(p.getByText("today → deck")).toBeInTheDocument();
    expect(p.getByText("Worst").nextElementSibling).toHaveTextContent("21 ms");
    expect(p.getByText("Median").nextElementSibling).toHaveTextContent("16 ms");
    expect(p.getByText("Frames").nextElementSibling).toHaveTextContent("3");
    expect(p.getByText("Level").nextElementSibling).toHaveTextContent("3");
  });

  it("Reset brings the ladder back to full motion", async () => {
    const user = userEvent.setup();
    act(() => {
      for (let i = 0; i < 3; i++) screenChange([0, 50, 100]);
    });
    renderThemed(<MotionLab />);
    expect(panel().getByText("Level").nextElementSibling).toHaveTextContent("2");
    await user.click(panel().getByRole("button", { name: "Reset ladder" }));
    expect(ladder.level).toBe(3);
    expect(panel().getByText("Level").nextElementSibling).toHaveTextContent("3");
  });

  it("shows the last card change beside the last screen change", () => {
    renderThemed(<MotionLab />);
    const screenBefore = panel().getByText("Worst").nextElementSibling?.textContent;
    expect(cardPanel().getByText("Level").nextElementSibling).toHaveTextContent("1");
    act(() => {
      cardChange([0, 16, 32, 53]);
    });
    const c = cardPanel();
    expect(c.getByText("Next card")).toBeInTheDocument();
    expect(c.getByText("Worst").nextElementSibling).toHaveTextContent("21 ms");
    expect(c.getByText("Median").nextElementSibling).toHaveTextContent("16 ms");
    expect(c.getByText("Frames").nextElementSibling).toHaveTextContent("3");
    expect(c.getByText("Level").nextElementSibling).toHaveTextContent("1");
    // The screen readout is untouched by a card change.
    expect(panel().getByText("Worst").nextElementSibling).toHaveTextContent(String(screenBefore));
    expect(panel().getByText("Level").nextElementSibling).toHaveTextContent("3");
  });

  it("Reset brings both ladders back", async () => {
    const user = userEvent.setup();
    act(() => {
      for (let i = 0; i < 3; i++) screenChange([0, 50, 100]);
      for (let i = 0; i < 3; i++) cardChange([0, 50, 100]);
    });
    renderThemed(<MotionLab />);
    expect(panel().getByText("Level").nextElementSibling).toHaveTextContent("2");
    expect(cardPanel().getByText("Level").nextElementSibling).toHaveTextContent("0");
    await user.click(panel().getByRole("button", { name: "Reset ladder" }));
    expect([ladder.level, ladder.card]).toEqual([3, 1]);
    expect(panel().getByText("Level").nextElementSibling).toHaveTextContent("3");
    expect(cardPanel().getByText("Level").nextElementSibling).toHaveTextContent("1");
  });

  it("shows the blur state: on, a trial on Linux, off once the trial passed", () => {
    const root = document.documentElement;
    root.classList.add("platform-linux");
    try {
      renderThemed(<MotionLab />);
      const blur = () => panel().getByText("Blur").nextElementSibling;
      expect(blur()).toHaveTextContent("on");
      act(() => {
        for (let i = 0; i < 3; i++) screenChange([0, 50, 100]);
      });
      expect(blur()).toHaveTextContent("trial");
      act(() => {
        for (let i = 0; i < 5; i++) screenChange([0, 16, 32]);
      });
      expect(blur()).toHaveTextContent("off");
      expect(panel().getByText("Level").nextElementSibling).toHaveTextContent("3");
      // The card readout has no blur item.
      expect(cardPanel().queryByText("Blur")).toBeNull();
    } finally {
      root.classList.remove("platform-linux");
    }
  });
});
