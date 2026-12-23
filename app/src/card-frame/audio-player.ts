/** Plays the card's `[sound:]` files, one at a time, for the audio queue. */
import type { AudioBackend } from "./audio-queue";

/** The parts of `HTMLAudioElement` used here (tests pass a fake). */
export type Player = Pick<HTMLAudioElement, "onended" | "onerror" | "play" | "pause">;

/**
 * Each `play()` reports one outcome, once: a file that can't load raises `error` and also rejects
 * the element's `play()`. A sound that was stopped or replaced reports nothing, though pausing
 * it rejects a `play()` still pending.
 */
export function createAudioBackend(open: (filename: string) => Player): AudioBackend {
  let current: Player | null = null;
  const stop = () => {
    const player = current;
    current = null;
    player?.pause();
  };
  return {
    play(filename, onEnd, onError) {
      stop();
      const player = open(filename);
      current = player;
      const settle = (report: () => void) => () => {
        if (current !== player) return;
        current = null;
        report();
      };
      player.onended = settle(onEnd);
      player.onerror = settle(onError);
      player.play().catch(settle(onError));
    },
    stop,
  };
}
