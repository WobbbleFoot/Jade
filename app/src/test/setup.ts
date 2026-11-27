import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll } from "vitest";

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
