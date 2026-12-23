/**
 * Text-to-speech for `{{tts …}}` items (P12.05, ANALYSIS §10 `tts` filter). The card frame never
 * speaks: its audio queue posts `audio:tts` to the host, which speaks through the platform's Web
 * Speech API (the webview's `speechSynthesis`) and answers `audio:ttsDone` so the playlist goes on.
 *
 * Tag options, following the reference implementation:
 *   lang    `en_US` (underscore form) → BCP 47 `en-US`; matched case-insensitively.
 *   voices  comma-separated preference list; the first installed voice whose name matches wins,
 *           otherwise any voice for the language (exact region first, then the base language).
 *   speed   rate multiplier (default 1.0), clamped to the Web Speech range 0.1–10.
 * On Windows only local voices are used: the WebView2 arguments that block WebRTC send the webview's
 * traffic to a dead proxy (`shell/webrtc.rs`), so an online voice (`localService: false`) can't
 * speak. Whether WebView2 lists online voices at all is unverified (SEC-CARD-NET r3).
 * No synthesiser or no voice for the language: the item is skipped (the playlist continues) and
 * `onUnavailable` reports it once, so the UI can say so instead of failing silently.
 */

import { detectPlatform, type Platform } from "../design/theme/system";

export interface TtsRequest {
  text: string;
  lang: string;
  voices: readonly string[];
  speed: number | null;
}

export type TtsOutcome = "spoken" | "unavailable" | "error" | "cancelled";

export interface TtsEngine {
  /** Speaks `req`; calls `done` exactly once (also when skipped), unless `stop()` runs first. */
  speak(req: TtsRequest, done: (outcome: TtsOutcome) => void): void;
  /** Cancels anything speaking or queued. */
  stop(): void;
}

/** The parts of `SpeechSynthesisVoice` we use (tests pass plain objects). */
export interface VoiceLike {
  name: string;
  lang: string;
  default?: boolean;
  localService?: boolean;
}

/** The parts of `SpeechSynthesis` we use. */
export interface SynthLike {
  getVoices(): VoiceLike[];
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  /** Chromium loads voices lazily and fires `voiceschanged`. */
  addEventListener?(type: "voiceschanged", listener: () => void): void;
  removeEventListener?(type: "voiceschanged", listener: () => void): void;
}

/** How long to wait for a lazily loaded voice list before giving up. */
export const VOICES_WAIT_MS = 1000;

/** `en_US` / `en-us` → `en-US`; `ja` stays `ja`. */
export function toBcp47(lang: string): string {
  const [base = "", region, ...rest] = lang.trim().replace(/_/g, "-").split("-");
  const parts = [base.toLowerCase()];
  if (region) parts.push(region.length === 2 ? region.toUpperCase() : region);
  return [...parts, ...rest].join("-");
}

const baseOf = (bcp47: string) => bcp47.split("-")[0]?.toLowerCase() ?? "";

/**
 * Picks the voice for a request: a preferred name (in order) whose language fits, then a voice
 * for the exact language (default/local first), then one for the base language. null = none.
 */
export function pickVoice<V extends VoiceLike>(
  voices: readonly V[],
  lang: string,
  preferred: readonly string[] = [],
): V | null {
  const want = toBcp47(lang).toLowerCase();
  const base = baseOf(want);
  const norm = (v: VoiceLike) => toBcp47(v.lang).toLowerCase();
  const fitsBase = (v: VoiceLike) => baseOf(norm(v)) === base;
  for (const name of preferred) {
    const n = name.trim().toLowerCase();
    if (!n) continue;
    const hit = voices.find((v) => v.name.toLowerCase() === n && (!base || fitsBase(v)));
    if (hit) return hit;
  }
  const rank = (v: VoiceLike) => (v.default ? 0 : v.localService ? 1 : 2);
  const sorted = [...voices].sort((a, b) => rank(a) - rank(b));
  return sorted.find((v) => norm(v) === want) ?? (base ? sorted.find(fitsBase) : undefined) ?? null;
}

/** Web Speech `rate` from the tag's `speed` (null = 1). */
export function rateFor(speed: number | null): number {
  if (speed === null || !Number.isFinite(speed) || speed <= 0) return 1;
  return Math.min(10, Math.max(0.1, speed));
}

/** Installed voices grouped by BCP 47 language, sorted (for the Settings voice list). */
export function voicesByLanguage<V extends VoiceLike>(voices: readonly V[]): Map<string, V[]> {
  const out = new Map<string, V[]>();
  for (const v of [...voices].sort((a, b) => a.name.localeCompare(b.name))) {
    const key = toBcp47(v.lang);
    out.set(key, [...(out.get(key) ?? []), v]);
  }
  return new Map([...out.entries()].sort((a, b) => a[0].localeCompare(b[0])));
}

/** The webview's synthesiser, or null where the platform has none. */
export function systemSynth(): SynthLike | null {
  return typeof window !== "undefined" && "speechSynthesis" in window
    ? window.speechSynthesis
    : null;
}

export interface WebSpeechOptions {
  synth?: SynthLike | null;
  /** Builds an utterance (tests inject a fake). */
  utterance?: (text: string) => SpeechSynthesisUtterance;
  /** The host platform (tests pass one). */
  platform?: Platform;
  /** Called when an item can't be spoken (no synthesiser or no voice for `lang`). */
  onUnavailable?: (req: TtsRequest) => void;
}

export function createWebSpeechTts(options: WebSpeechOptions = {}): TtsEngine {
  const synth = options.synth === undefined ? systemSynth() : options.synth;
  const makeUtterance = options.utterance ?? ((text: string) => new SpeechSynthesisUtterance(text));
  const localOnly = (options.platform ?? detectPlatform()) === "win";
  let generation = 0;

  return {
    speak(req, done) {
      const gen = ++generation;
      let finished = false;
      const finish = (outcome: TtsOutcome) => {
        if (finished || gen !== generation) return;
        finished = true;
        done(outcome);
      };
      const text = req.text.trim();
      if (!text) {
        finish("spoken");
        return;
      }
      if (synth?.getVoices().length === 0 && synth.addEventListener) {
        // First use in Chromium: the list arrives with `voiceschanged`.
        const s = synth;
        const retry = () => {
          clearTimeout(timer);
          s.removeEventListener?.("voiceschanged", retry);
          if (gen === generation) speakWith(s, req, gen, finish);
        };
        const timer = setTimeout(retry, VOICES_WAIT_MS);
        s.addEventListener?.("voiceschanged", retry);
        return;
      }
      speakWith(synth, req, gen, finish);
    },
    stop() {
      generation += 1;
      synth?.cancel();
    },
  };

  function speakWith(
    s: SynthLike | null,
    req: TtsRequest,
    gen: number,
    finish: (o: TtsOutcome) => void,
  ) {
    if (gen !== generation) return;
    const text = req.text.trim();
    const voices = (s?.getVoices() ?? []).filter((v) => !localOnly || v.localService !== false);
    const voice = pickVoice(voices, req.lang, req.voices);
    if (!s || !voice) {
      options.onUnavailable?.(req);
      finish("unavailable");
      return;
    }
    const u = makeUtterance(text);
    u.lang = toBcp47(voice.lang);
    u.voice = voice as SpeechSynthesisVoice;
    u.rate = rateFor(req.speed);
    u.onend = () => {
      finish("spoken");
    };
    u.onerror = (event) => {
      finish(event.error === "canceled" || event.error === "interrupted" ? "cancelled" : "error");
    };
    try {
      s.speak(u);
    } catch {
      finish("error");
    }
  }
}
