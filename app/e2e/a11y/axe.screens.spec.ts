import { expect, test } from "../impact";
import {
  AXE_APP_THEMES,
  type ScreenKey,
  SCREEN_TITLES,
  axeViolations,
  goTo,
  openApp,
} from "./helpers";

/**
 * P15.04a: axe on every main-window screen and window of the mock app, in light, dark and
 * increased contrast (light and dark). One test per screen and theme; 0 violations. The insights grid on the
 * Statistics screen is a known load flake (R-axe-50k): a timeout there is not a finding.
 */
const SCREENS = Object.keys(SCREEN_TITLES) as ScreenKey[];
const WINDOWS = [
  "about",
  "add",
  "browse",
  "note-types",
  "settings",
  "card-info",
  "deck-options",
  "stats",
];

for (const theme of AXE_APP_THEMES) {
  test.describe(`app axe ${theme}`, { tag: "@a11y" }, () => {
    for (const screen of SCREENS) {
      test(`screen ${screen}`, async ({ page }) => {
        test.setTimeout(90_000);
        await openApp(page, { theme });
        await goTo(page, screen);
        expect(await axeViolations(page)).toEqual([]);
      });
    }
    for (const win of WINDOWS) {
      test(`window ${win}`, async ({ page }) => {
        await openApp(page, { theme, query: `window=${win}` });
        expect(await axeViolations(page)).toEqual([]);
      });
    }
  });
}
