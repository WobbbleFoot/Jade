/**
 * The card's audio playlist (ANALYSIS §14): items play one after another in template order.
 * `[sound:]` files play inside the frame; `{{tts}}` items are delegated to the host (P12.05) and
 * the queue waits for `ttsDone`. On Linux a file the frame can't play goes to the host as well:
 * WebKitGTK before 2.54.5 plays nothing from an app's own protocol in any page (SOUND-UBUNTU).
 * Starting a new playlist or stopping cancels the current one;
 * callbacks from a cancelled run are ignored (generation counter).
 */
import type { FrameAvTag, FrameToHost } from "./protocol";

export interface AudioBackend {
  /** Plays a media file; must call exactly one of `onEnd`/`onError`, unless `stop()` runs first. */
  play(filename: string, onEnd: () => void, onError: () => void): void;
  stop(): void;
}

export class AudioQueue {
  private items: FrameAvTag[] = [];
  private index = 0;
  private generation = 0;
  private waitingForTts = false;
  /** Whether the host may play files (Linux). */
  hostPlays = false;
  /** The host played one the frame couldn't: ask it first from now on. */
  private hostFirst = false;
  private hostRequest = 0;
  private hostAnswer: ((played: boolean) => void) | null = null;

  constructor(
    private readonly backend: AudioBackend,
    private readonly post: (msg: FrameToHost) => void,
  ) {}

  /** Replaces the playlist and plays it from `start`. */
  play(items: readonly FrameAvTag[], start = 0): void {
    this.stop();
    this.items = [...items];
    this.index = start;
    this.next(this.generation);
  }

  stop(): void {
    this.generation += 1;
    this.waitingForTts = false;
    this.backend.stop();
    if (this.hostAnswer) {
      this.hostAnswer = null;
      this.post({ v: 1, type: "audio:hostStop" });
    }
  }

  /** How the host's playing of request `id` ended. */
  hostDone(id: number, played: boolean): void {
    if (id !== this.hostRequest) return;
    const answer = this.hostAnswer;
    this.hostAnswer = null;
    answer?.(played);
  }

  /** Host signal that the current TTS item finished. */
  ttsDone(): void {
    if (!this.waitingForTts) return;
    this.waitingForTts = false;
    this.index += 1;
    this.next(this.generation);
  }

  private next(gen: number): void {
    if (gen !== this.generation) return;
    const item = this.items[this.index];
    if (!item) {
      if (this.items.length > 0) this.post({ v: 1, type: "audio:end" });
      return;
    }
    const index = this.index;
    this.post({ v: 1, type: "audio:start", index });
    if (item.kind === "tts") {
      this.waitingForTts = true;
      this.post({
        v: 1,
        type: "audio:tts",
        index,
        text: item.text,
        lang: item.lang,
        voices: item.voices,
        speed: item.speed,
      });
      return;
    }
    const advance = () => {
      if (gen !== this.generation) return;
      this.index += 1;
      this.next(gen);
    };
    const failed = () => {
      if (gen !== this.generation) return;
      this.post({ v: 1, type: "audio:error", index });
      advance();
    };
    const askHost = () => {
      if (gen !== this.generation) return;
      this.hostRequest += 1;
      this.hostAnswer = (played) => {
        if (played) this.hostFirst = true;
        (played ? advance : failed)();
      };
      this.post({ v: 1, type: "audio:host", id: this.hostRequest, filename: item.filename });
    };
    if (this.hostPlays && this.hostFirst) askHost();
    else this.backend.play(item.filename, advance, this.hostPlays ? askHost : failed);
  }
}
