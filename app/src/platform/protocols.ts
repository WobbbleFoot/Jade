// URLs of the custom protocols (P09.04, ADR-0006). Mirrors app/src-tauri/src/protocols/csp.rs:
// WebView2 (Windows) and Android use `http://<scheme>.frame.localhost/`, WebKit uses
// `<scheme>://localhost/`. The `frame` label keeps the host out of the hosts Tauri treats as local
// to the app, so Tauri's access control refuses every command from these documents (SEC-S01a).
// With the top-frame-only command bootstrap (SEC-S01b) frames face two barriers on every OS; the
// real-WebView2 proof follows in SEC-S01b2.

export const MEDIA_SCHEME = "jade-media";
export const CARD_SCHEME = "jade-card";
export const PLUGIN_SCHEME = "jade-plugin";

/** Dev-server fallbacks (Vite serves the frame; media is mocked). */
export const DEV_CARD_FRAME_URL = "/src/card-frame/frame.html";
export const DEV_MEDIA_BASE = "/media/";

export interface ProtocolEnv {
  /** Running inside the Tauri webview. */
  tauri: boolean;
  /** A production build (embedded assets; the dev server is not running). */
  production: boolean;
  userAgent: string;
}

export function currentEnv(): ProtocolEnv {
  return {
    tauri: typeof window !== "undefined" && "__TAURI_INTERNALS__" in window,
    production: import.meta.env.PROD,
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
  };
}

export function usesHttpLocalhostForm(userAgent: string): boolean {
  return /Windows|Android/i.test(userAgent);
}

/** Base URL (trailing slash) of `scheme` in the running webview. */
export function schemeBase(scheme: string, userAgent: string): string {
  return usesHttpLocalhostForm(userAgent)
    ? `http://${scheme}.frame.localhost/`
    : `${scheme}://localhost/`;
}

/** Where the card frame document lives: the CSP-protected protocol in production builds. */
export function cardFrameUrl(env: ProtocolEnv = currentEnv()): string {
  return env.tauri && env.production
    ? `${schemeBase(CARD_SCHEME, env.userAgent)}frame.html`
    : DEV_CARD_FRAME_URL;
}

/** Where a plugin's sandbox frame document lives (P14.01). `id` must be a valid plugin id. */
export function pluginFrameUrl(id: string, env: ProtocolEnv = currentEnv()): string {
  return `${schemeBase(PLUGIN_SCHEME, env.userAgent)}${encodeURIComponent(id)}/__frame.html`;
}

/** Prefix for media file URLs (filenames must be passed through `encodeURIComponent`). */
export function mediaBase(env: ProtocolEnv = currentEnv()): string {
  return env.tauri ? schemeBase(MEDIA_SCHEME, env.userAgent) : DEV_MEDIA_BASE;
}
