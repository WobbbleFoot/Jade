/*
 * First paint (WINDOW-BACKGROUND): index.html runs this classic, parser-blocking script before the
 * module entry, so the window shows the theme's page colour instead of white while the app loads.
 * It mirrors design/theme (storage.ts, resolve.ts → applyAppearance) for the page colour only:
 *  - <html> gets the classes and data-theme that ThemeProvider would set (theme-light/theme-dark,
 *    contrast-more, data-theme), so once tokens.css loads `--bg-window` is the right token and not
 *    the :root light one. ThemeProvider's applyAppearance is idempotent and takes over from here.
 *  - <html>'s background becomes `var(--bg-window, <hex>)`: the hex until the stylesheet loads,
 *    the token after it.
 *  - On Linux, `materials-opaque` when the frame-time probe turned blur off on this device
 *    (design/frame-probe.ts, `jade.motion-ladder.v1`), so materials are opaque from the first
 *    paint rather than from the first screen change, when the probe loads. Only a fresh save counts,
 *    by the probe's rules (MOTION-LADDER-RESET): its `build` equals index.html's
 *    <meta name="jade-build"> (vite.config.ts) and its `savedAt` is at most 14 days old and not in
 *    the future. Any other save waits for the probe, which measures the device again.
 *
 * Kept a separate file on purpose: Tauri's release build gives every <style> a nonce (and every
 * inline <script> a hash), and a nonce in style-src turns 'unsafe-inline' off, which would block
 * ThemeProvider's runtime <style id="jade-user-theme">. Setting a style through the CSSOM is not
 * subject to the CSP.
 *
 * Raw hex outside tokens.css (a recorded exception: no stylesheet exists yet at this point): the
 * table is pinned to tokens.css --bg-window per built-in theme by
 * app/src/design/window-background.test.ts, so a changed token or a new built-in theme fails CI
 * until the table follows. An imported user theme starts on the default colours until
 * ThemeProvider applies it.
 *
 * Linux limit (follow-up LINUX-SCHEME-BOOT): in System mode this reads `prefers-color-scheme`,
 * which WebKitGTK may not take from the desktop theme. ThemeProvider uses Tauri's window theme, so
 * a light desktop could see the dark colour here, then light once the app runs.
 */
(function () {
  "use strict";
  const BG = {
    default: { light: "#f5f5f7", dark: "#000000" },
    "deep-jade": { light: "#d5e2d8", lightMore: "#eef3ef", dark: "#020a07" },
    graphite: { light: "#f3f4f6", dark: "#0d0f11" },
    paper: { light: "#f8f5ee", dark: "#12100d" },
  };

  function media(query) {
    try {
      return window.matchMedia(query).matches;
    } catch {
      return false;
    }
  }

  function stored() {
    try {
      const storage = window.localStorage;
      const raw = storage.getItem("jade.appearance.v2") || storage.getItem("athena.appearance.v1");
      const value = raw ? JSON.parse(raw) : null;
      return value !== null && typeof value === "object" ? value : {};
    } catch {
      return {};
    }
  }

  // The probe's LADDER_MAX_AGE_MS (app/src/design/frame-budget.ts); window-background.test.ts
  // checks that the two numbers are equal.
  const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

  function opaque() {
    try {
      if (/Mac|iPhone|iPad|Win/i.test(window.navigator.userAgent)) return false;
      const value = JSON.parse(window.localStorage.getItem("jade.motion-ladder.v1"));
      if (value === null || typeof value !== "object" || value.opaque !== true) return false;
      const meta = document.querySelector('meta[name="jade-build"]');
      const build = meta ? meta.getAttribute("content") : null;
      if (build === null || value.build !== build) return false;
      if (typeof value.savedAt !== "number") return false;
      const age = Date.now() - value.savedAt;
      return age >= 0 && age <= MAX_AGE_MS;
    } catch {
      return false;
    }
  }

  const p = stored();
  const dark =
    p.colorScheme === "dark" ||
    (p.colorScheme !== "light" && media("(prefers-color-scheme: dark)"));
  const more =
    p.increaseContrast === "on" ||
    (p.increaseContrast !== "off" && media("(prefers-contrast: more)"));
  const id = Object.prototype.hasOwnProperty.call(BG, p.theme) ? p.theme : "default";
  const theme = BG[id];
  const colour = dark ? theme.dark : (more && theme.lightMore) || theme.light;

  const root = document.documentElement;
  root.classList.toggle("theme-dark", dark);
  root.classList.toggle("theme-light", !dark);
  root.classList.toggle("contrast-more", more);
  root.classList.toggle("materials-opaque", opaque());
  root.dataset.theme = id;
  root.style.backgroundColor = "var(--bg-window, " + colour + ")";
})();
