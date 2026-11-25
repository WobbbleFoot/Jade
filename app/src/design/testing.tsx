/**
 * Test helpers for design components (also usable by other agents' component tests):
 * render inside a ThemeProvider with an in-memory store and a fake OS, without touching <html>.
 */
import { render, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import {
  type AppearancePreferences,
  createMemoryAppearanceStorage,
  DEFAULT_APPEARANCE,
  NO_SYSTEM_PREFERENCES,
  type Platform,
  type SystemAppearance,
  type SystemAppearanceSource,
  ThemeProvider,
} from "./theme";

export interface ThemedRenderOptions {
  system?: Partial<SystemAppearance>;
  preferences?: Partial<AppearancePreferences>;
  platform?: Platform;
}

/** A fixed OS appearance. */
export function staticSystem(system: Partial<SystemAppearance> = {}): SystemAppearanceSource {
  const state: SystemAppearance = { ...NO_SYSTEM_PREFERENCES, ...system };
  return { get: () => state, subscribe: () => () => undefined };
}

export function renderThemed(ui: ReactElement, options: ThemedRenderOptions = {}): RenderResult {
  const storage = createMemoryAppearanceStorage({ ...DEFAULT_APPEARANCE, ...options.preferences });
  return render(
    <ThemeProvider
      storage={storage}
      source={staticSystem(options.system)}
      platform={options.platform ?? "linux"}
      root={null}
    >
      {ui}
    </ThemeProvider>,
  );
}
