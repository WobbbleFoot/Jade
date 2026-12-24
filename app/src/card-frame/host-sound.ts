/**
 * Plays a card's `[sound:]` file in the app page, for a Linux engine that can't play it in the card
 * frame (SOUND-UBUNTU): WebKitGTK before 2.54.5 gives its media player only http, https and blob
 * addresses. The page gets the bytes from the shell and plays a blob of them. The card learns only
 * whether it played: its scripts must not read sounds (ADR-0006). They can ask for one at any time,
 * so the files are read one by one with a rest between two, and of the requests that come meanwhile
 * only the last one counts.
 */
import { commands } from "../ipc/bindings";
import type { Player } from "./audio-player";

/**
 * The rest after each read. Hardly any sound is shorter, so it doesn't hold up a playlist, and it
 * is long enough that a card that never stops asking leaves the page time for everything else.
 */
const READ_GAP_MS = 300;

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
  let wanted: (() => Promise<void>) | null = null;
  let busy = false;
  const readAll = async () => {
    if (busy) return;
    busy = true;
    while (wanted) {
      const read = wanted;
      wanted = null;
      await read();
      await new Promise((resolve) => setTimeout(resolve, READ_GAP_MS));
    }
    busy = false;
  };
  const stop = () => {
    run += 1;
    wanted = null;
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
      wanted = async () => {
        const sound = await commands.renderCardSound(filename).catch(() => null);
        if (mine !== run) return;
        if (sound?.status !== "ok") {
          settle(false)();
          return;
        }
        // No type: the engine tells the kind of sound from its bytes.
        url = URL.createObjectURL(new Blob([sound.data]));
        player = open(url);
        player.onended = settle(true);
        player.onerror = settle(false);
        player.play().catch(settle(false));
      };
      void readAll();
    },
    stop,
  };
}
