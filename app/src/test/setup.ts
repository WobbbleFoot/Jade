import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { options } from "preact";
import { afterEach, beforeAll } from "vitest";

// Preact trial (SIZE-2): Preact runs effects after the next animation frame (up to ~35 ms later)
// when a render happens outside `act`, e.g. when a lazy component resolves during `findBy…`. The
// testing library is written for React, which has flushed effects by the time such a wait
// returns; a test that then presses Escape or hovers at once would act before the component had
// attached its listeners. Run those effects in a microtask instead, so "the element is there"
// means "the component is ready", as it does under React. Inside `act` Preact's test utilities
// take over, as before. In a browser the gap is real but far below human reaction time.
options.requestAnimationFrame = (flush) => {
  queueMicrotask(flush);
};

// Lazy popups (SIZE-2, design/primitives/lazy-popup.ts): load the tooltip, menu, dialog and palette chunks before a
// file's tests run, so components render the real Base UI popups from their first render, as they
// do in the app once it has painted. The stand-in path has its own tests (lazy-popup.test.tsx,
// lazy-gates.test.tsx).
beforeAll(async () => {
  if (typeof document === "undefined") return;
  const [{ tooltipPopup }, { menuPopup }, { dialogPopup }, { commandPalette }] = await Promise.all([
    import("../design/primitives/Tooltip"),
    import("../design/primitives/Menu"),
    import("../design/primitives/Dialog"),
    import("../app-frame/palette-chunk"),
  ]);
  await Promise.all([
    tooltipPopup.load(),
    menuPopup.load(),
    dialogPopup.load(),
    commandPalette.load(),
  ]);
});

afterEach(() => {
  cleanup();
});
