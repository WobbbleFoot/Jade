import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { lazyModuleUrls } from "./lazy-modules";

/**
 * Node-only: the list global-setup imports to warm the dev server (WARMUP-SCREENS, R33). It is
 * read from the source, so a new lazy screen is warmed without anyone editing a list; these tests
 * pin the members that matter, so a scan that quietly stops finding them fails here. A rename in
 * a step that owns one of these files updates the list below in that step.
 */
const URLS = lazyModuleUrls();

const SCREENS_GLOB = [
  "features/home/TodayScreen.tsx",
  "features/home/DecksScreen.tsx",
  "features/study/StudyScreen.tsx",
  "features/stats/StatsScreen.tsx",
  "features/insights/InsightsRoute.tsx",
  "features/browser/Browser.tsx",
  "features/deck/DeckOverview.tsx",
  "features/notetypes/NotetypesManager.tsx",
  "features/settings/SettingsWindow.tsx",
  "features/import/ImportSheet.tsx",
  "features/import/ExportSheet.tsx",
  "features/card-info/CardInfo.tsx",
  "features/filtered/FilteredDeckSheet.tsx",
  "features/filtered/CustomStudyDialog.tsx",
];
const WINDOWS = [
  "app-frame/AboutWindow",
  "app-frame/WindowPlaceholder",
  "features/add/AddWindow",
  "features/options/DeckOptionsWindow",
];
const MOUNTS = [
  "app-frame/HeadlessMounts",
  "app-frame/SyncMount",
  "app-frame/SyncDialogs",
  "app-frame/ProfilesSheet",
  "features/onboarding/OnboardingHost",
  "features/plugins/PluginRuntime",
  "app-frame/CommandPalette",
];
const INSIDE_SCREENS = [
  "features/card-info/CardInfoSheet",
  "features/notetypes/TemplateCodeEditor",
  "features/editor/HtmlSourceEditor",
  "features/editor/occlusion/OcclusionNoteEditor",
  "features/editor/EditNoteSheet",
];

test("the list holds every routed screen of the screens glob", () => {
  for (const file of SCREENS_GLOB) expect(URLS).toContain(`/src/${file}`);
});

test("the list holds the windows, the frame mounts and the modules inside screens", () => {
  for (const name of [...WINDOWS, ...MOUNTS, ...INSIDE_SCREENS]) {
    expect(URLS.some((url) => url.startsWith(`/src/${name}.`))).toBe(true);
  }
});

test("the list has only app modules: no package, no Tauri API, no test, no gallery", () => {
  expect(URLS.length).toBeGreaterThan(30);
  for (const url of URLS) expect(url).toMatch(/^\/src\/.+\.tsx?$/);
  expect(URLS.filter((url) => /tauri|\.test\.|dev-gallery|\/test\//.test(url))).toEqual([]);
});

test("an import that points nowhere throws and names the path", () => {
  const root = mkdtempSync(join(tmpdir(), "lazy-modules-"));
  mkdirSync(join(root, "a"));
  writeFileSync(join(root, "a", "x.ts"), 'export const x = () => import("./missing");\n');
  expect(() => lazyModuleUrls(root)).toThrow(/a\/x\.ts imports \.\/missing/);
});
