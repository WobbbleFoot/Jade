/**
 * AW-MOTION-b review round 1, item 1 (DESIGN_SYSTEM §2.5): the first screen change after launch
 * starts loading the frame-time probe and is not timed, even when the probe has loaded by the
 * time that change's update callback runs. Its own file: AppFrame keeps the loaded probe at module
 * level, so the test needs a frame that has never loaded it.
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

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

afterEach(() => {
  Reflect.deleteProperty(document, "startViewTransition");
  vi.unstubAllGlobals();
});

it("doesn't time the first change, even if the probe loads before its update callback runs", async () => {
  /** The update callback, held until the test lets it run; `end` finishes the transition. */
  let update: (() => Promise<void> | void) | undefined;
  let end: () => void = () => undefined;
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (callback: () => Promise<void> | void) => {
      update = callback;
      return {
        skipTransition: () => {
          end();
        },
        finished: new Promise<void>((resolve) => {
          end = resolve;
        }),
      };
    },
  });
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frame = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  const user = userEvent.setup();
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
  await user.click(screen.getByRole("treeitem", { name: "Decks" }));
  // The change has started (and with it the probe's import); the probe is in before the update.
  expect(update).toBeDefined();
  const probe = await import("../design/frame-probe");
  await tick();
  await act(async () => {
    await update?.();
  });
  await screen.findByRole("heading", { level: 1, name: "Decks screen" });
  for (const t of [0, 16, 40]) frame?.(t);
  end();
  await tick();
  expect(probe.motionState().last).toBeNull();
  expect(info).not.toHaveBeenCalled();
});
