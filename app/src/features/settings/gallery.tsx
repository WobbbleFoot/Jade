/**
 * Gallery entries for the Settings window (P11.15). Registration in `dev-gallery/registry.ts` is
 * master-owned: add `...SETTINGS_SECTIONS` there. Uses the mock backend; error, slow and
 * worst-case variants inject a custom api / theme adapter.
 */
import type { ReactNode } from "react";
import type { GallerySection } from "../dev-gallery/layout";
import { commands } from "../../ipc/bindings";
import type { SettingsApi } from "./api";
import { type SettingsTab, SettingsWindow } from "./SettingsWindow";
import type { ThemeAdapter } from "./themes";

const failing: SettingsApi = new Proxy<SettingsApi>(commands, {
  get: () => () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
});

const never: SettingsApi = new Proxy<SettingsApi>(commands, {
  get: () => () => new Promise(() => undefined),
});

const manyBackups: SettingsApi = {
  ...commands,
  exportListBackups: () =>
    Promise.resolve({
      status: "ok",
      data: Array.from({ length: 60 }, (_, i) => ({
        path: `/a/very/long/profile/path/backups/backup-${String(i)}.colpkg`,
        created: 1_795_000_000 - i * 86_400,
        sizeBytes: 900_000_000 + i * 1_000_000,
      })),
    }),
};

const themes: ThemeAdapter = {
  available: true,
  userThemes: () => [
    { id: "1", name: "Sepia" },
    { id: "2", name: "A theme with an extraordinarily long name that must truncate gracefully" },
  ],
  importTheme: () =>
    Promise.resolve({
      status: "ok",
      theme: { id: "3", name: "Low contrast" },
      warnings: [
        { pair: "label on window", ratio: 3.1, required: 4.5 },
        { pair: "accent-fg on accent", ratio: 2.4, required: 4.5 },
      ],
    }),
  exportTheme: () => Promise.resolve("{}"),
};

const frame = (node: ReactNode) => (
  <div className="flex h-[36rem] w-full max-w-3xl overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

const section = (id: string, title: string, render: () => ReactNode): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render,
});

const tab = (t: SettingsTab, api?: SettingsApi) => () =>
  frame(api ? <SettingsWindow initialTab={t} api={api} /> : <SettingsWindow initialTab={t} />);

export const SETTINGS_SECTIONS: GallerySection[] = [
  section("settings", "Settings — general", tab("general")),
  section("settings-study", "Settings — study", tab("study")),
  section("settings-appearance", "Settings — appearance", () =>
    frame(<SettingsWindow initialTab="appearance" themeAdapter={themes} />),
  ),
  section("settings-backups-worst", "Settings — backups worst case", tab("backups", manyBackups)),
  section("settings-advanced", "Settings — advanced", tab("advanced")),
  section("settings-loading", "Settings — loading", tab("study", never)),
  section("settings-error", "Settings — error", tab("general", failing)),
];
