/**
 * AW-MOTION-b b3 in the frame (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade ladder"): the
 * probe and the ladder load on the first screen change, which runs at full motion, untimed. From
 * then on each change runs at the device's ladder level and an animated one is timed.
 */
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { AppFrame } from "./AppFrame";
import type { ScreenRegistry } from "./screens";

const registry: ScreenRegistry = {
  today: () => <h1>Today screen</h1>,
  decks: () => <h1>Decks screen</h1>,
};

/** Each transition started, with `end` to finish it. */
let runs: { end: () => void }[] = [];

beforeEach(() => {
  runs = [];
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => Promise<void> | void) => {
      let end: () => void = () => undefined;
      const finished = new Promise<void>((resolve) => {
        end = resolve;
      });
      void Promise.resolve().then(update);
      runs.push({ end });
      return { skipTransition: end, finished };
    },
  });
});

afterEach(async () => {
  Reflect.deleteProperty(document, "startViewTransition");
  vi.unstubAllGlobals();
  (await import("../design/frame-probe")).resetLadder();
});

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function renderFrame() {
  renderThemed(
    <AppFrame
      platform="linux"
      tauri={false}
      storage={null}
      screens={registry}
      overlays={{}}
      insightsEnabled={false}
    />,
    { platform: "linux" },
  );
}

describe("the degrade ladder in the frame", () => {
  it("runs the first change at full motion, then each change at the device's level", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const user = userEvent.setup();
    renderFrame();
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await screen.findByRole("heading", { level: 1, name: "Decks screen" });
    expect(runs).toHaveLength(1);
    runs[0]?.end();
    // The probe has loaded by now; this device's changes then miss until it is at the instant swap.
    const { ladder } = await import("../design/frame-probe");
    await tick();
    while (ladder.level > 0) ladder.record({ worst: 60, median: 30 });
    await user.click(screen.getByRole("treeitem", { name: "Today" }));
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    expect(runs).toHaveLength(1);
  });

  it("times an animated change for the motion lab, from the screen on show to the new one", async () => {
    const probe = await import("../design/frame-probe");
    probe.resetLadder();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const user = userEvent.setup();
    renderFrame();
    // The first change loads the probe.
    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    await screen.findByRole("heading", { level: 1, name: "Decks screen" });
    runs[0]?.end();
    await tick();
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    await user.click(screen.getByRole("treeitem", { name: "Today" }));
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    await tick();
    for (const t of [0, 16, 40]) frame?.(t);
    runs[1]?.end();
    await tick();
    expect(probe.motionState().last).toMatchObject({
      from: "decks",
      to: "today",
      worst: 24,
      median: 20,
      frames: 2,
      level: 3,
    });
  });
});
