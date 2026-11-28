/** Every label of the audio recorder (P12.06). English only until i18n lands (P15.05). */
import { t } from "../../../i18n/ns/recording";
export const RECORDING_STRINGS = {
  record: (name: string) => t("recording.record", { name }),
  title: t("recording.title"),
  titleVoice: t("recording.titleVoice"),
  starting: t("recording.starting"),
  recording: t("recording.recording"),
  level: t("recording.level"),
  elapsed: (s: string) => t("recording.elapsed", { s }),
  stop: t("recording.stop"),
  cancel: t("recording.cancel"),
  close: t("recording.close"),
  review: t("recording.review"),
  reviewVoice: t("recording.reviewVoice"),
  playback: t("recording.playback"),
  playCard: t("recording.playCard"),
  insert: t("recording.insert"),
  discard: t("recording.discard"),
  retry: t("recording.retry"),
  tryAgain: t("recording.tryAgain"),
  saving: t("recording.saving"),
  denied: {
    title: t("recording.denied.title"),
    body: t("recording.denied.body"),
  },
  unavailable: {
    title: t("recording.unavailable.title"),
    body: t("recording.unavailable.body"),
  },
  failed: {
    title: t("recording.failed.title"),
    body: t("recording.failed.body"),
  },
  saveFailed: t("recording.saveFailed"),
} as const;

/** `m:ss` for a duration in milliseconds. */
export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
