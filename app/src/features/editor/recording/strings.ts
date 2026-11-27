/** Every label of the audio recorder (P12.06). English only until i18n lands (P15.05). */
export const RECORDING_STRINGS = {
  record: (name: string) => `Record audio into ${name}`,
  title: "Record Audio",
  titleVoice: "Record Your Voice",
  starting: "Waiting for the microphone…",
  recording: "Recording",
  level: "Microphone level",
  elapsed: (s: string) => `Elapsed ${s}`,
  stop: "Stop",
  cancel: "Cancel",
  close: "Close",
  review: "Listen before you insert it.",
  reviewVoice: "Compare your voice with the card audio.",
  playback: "Recording playback",
  playCard: "Play Card Audio",
  insert: "Insert",
  discard: "Discard",
  retry: "Record Again",
  tryAgain: "Try Again",
  saving: "Saving…",
  denied: {
    title: "Microphone access is off",
    body: "Allow microphone access for this app in your system’s privacy settings, then try again.",
  },
  unavailable: {
    title: "No microphone available",
    body: "Connect a microphone, or this system can’t record audio here.",
  },
  failed: {
    title: "Recording failed",
    body: "Something went wrong while using the microphone. Try again.",
  },
  saveFailed: "The recording couldn’t be saved. Try again.",
} as const;

/** `m:ss` for a duration in milliseconds. */
export function formatElapsed(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
