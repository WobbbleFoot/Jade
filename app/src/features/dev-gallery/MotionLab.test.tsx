/**
 * AW-MOTION-b b3: the motion lab's frame-time panel shows the last screen change's worst and
 * median frame time, its frame count and the device's ladder level, and resets the ladder.
 */
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ladder, probeScreen, resetLadder } from "../../design/frame-probe";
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
});
