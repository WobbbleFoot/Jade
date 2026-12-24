/**
 * Plays a card's `[sound:]` file in the app page, for a Linux engine that can't play it in the card
 * frame (SOUND-UBUNTU): WebKitGTK before 2.54.5 gives its media player only http, https and blob
 * addresses. The page gets the bytes from the shell and plays a blob of them. The card learns only
 * whether it played: its scripts must not read sounds (ADR-0006).
 */
import { commands } from "../ipc/bindings";
import type { Player } from "./audio-player";

export interface HostSound {
  /** Plays `filename` instead of whatever plays; `done` says whether it played, unless stopped. */
  play(filename: string, done: (played: boolean) => void): void;
  stop(): void;
}

export function createHostSound(
  open: (url: string) => Player = (url) => new Audio(url),
): HostSound {
  let run = 0;
  let player: Player | null = null;
  let url: string | null = null;
  /** One file is read at a time: a card can ask again and again, and only the last one counts. */
  let reading: Promise<void> = Promise.resolve();
  const stop = () => {
    run += 1;
    player?.pause();
    player = null;
    if (url !== null) URL.revokeObjectURL(url);
    url = null;
  };
  return {
    play(filename, done) {
      stop();
      const mine = run;
      const settle = (played: boolean) => () => {
        if (mine !== run) return;
        stop();
        done(played);
      };
      reading = reading.then(async () => {
        if (mine !== run) return;
        const sound = await commands.renderCardSound(filename).catch(() => null);
        if (mine !== run) return;
        if (sound?.status !== "ok") {
          settle(false)();
          return;
        }
        const { mime, data } = sound.data;
        url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mime }));
        player = open(url);
        player.onended = settle(true);
        player.onerror = settle(false);
        player.play().catch(settle(false));
      });
    },
    stop,
  };
}
