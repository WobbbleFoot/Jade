/**
 * Adapter between the Appearance tab and the custom-theme API that P14.03 adds to ThemeProvider
 * (`userThemes` / `importTheme` / `exportTheme`). That step isn't on `main` yet, so the default
 * adapter reports "unavailable" and the UI shows the section disabled. At merge the master
 * replaces `useThemeAdapter()` with one that reads `useAppearance()` (see report P11.15).
 */

export interface UserThemeSummary {
  id: string;
  name: string;
}

/** A WCAG contrast problem found in an imported theme. */
export interface ContrastWarning {
  /** Token pair, e.g. `label on window`. */
  pair: string;
  ratio: number;
  required: number;
}

export type ThemeImportResult =
  | { status: "ok"; theme: UserThemeSummary; warnings: readonly ContrastWarning[] }
  | { status: "error"; message: string };

export interface ThemeAdapter {
  available: boolean;
  userThemes: () => readonly UserThemeSummary[];
  importTheme: (source: string) => Promise<ThemeImportResult>;
  /** Theme as a JSON string ready to save. */
  exportTheme: (id: string) => Promise<string | null>;
}

export const UNAVAILABLE_THEMES: ThemeAdapter = {
  available: false,
  userThemes: () => [],
  importTheme: () => Promise.resolve({ status: "error", message: "unavailable" }),
  exportTheme: () => Promise.resolve(null),
};

/** Integration point for P14.03. */
export function useThemeAdapter(): ThemeAdapter {
  return UNAVAILABLE_THEMES;
}
