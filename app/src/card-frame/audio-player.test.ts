// ANALYSIS §14: the playlist plays in order; a sound that fails is skipped, and only that one.
import { createAudioBackend, type Player } from "./audio-player";
import { AudioQueue } from "./audio-queue";
import type { FrameToHost } from "./protocol";

/** A media element: `play()` stays pending until the test, or `pause()`, settles it. */
class FakePlayer {
  onended: Player["onended"] = null;
  onerror: Player["onerror"] = null;
  paused = false;
  private refuse: (reason: Error) => void = () => undefined;

  play(): Promise<void> {
    return new Promise((_resolve, reject) => {
      this.refuse = reject;
    });
  }
  /** As browsers do: pausing rejects a `play()` still pending. */
  pause(): void {
    this.paused = true;
    this.refuse(new DOMException("interrupted", "AbortError"));
  }
  end(): void {
    this.onended?.call(this as never, new Event("ended"));
  }
  /** A file that can't load: an `error` event, and `play()` rejects as well. */
  fail(): void {
    this.onerror?.call(this as never, new Event("error"));
    this.refuse(new DOMException("no source", "NotSupportedError"));
  }
}

function setup() {
  const players: Record<string, FakePlayer> = {};
  const opened: string[] = [];
  const backend = createAudioBackend((name) => {
    opened.push(name);
    const opening = new FakePlayer();
    players[name] = opening;
    return opening;
  });
  const player = (name: string) => {
    const found = players[name];
    if (!found) throw new Error(`${name} was not opened`);
    return found;
  };
  return { backend, opened, player };
}

/** Lets rejected `play()` promises reach their handlers. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("card sounds", () => {
  it("a missing sound counts once, and the next one plays to its end", async () => {
    const { backend, opened, player } = setup();
    const posted: FrameToHost[] = [];
    const queue = new AudioQueue(backend, (m) => posted.push(m));
    queue.play([
      { kind: "sound", filename: "missing.mp3" },
      { kind: "sound", filename: "good.mp3" },
      { kind: "sound", filename: "last.mp3" },
    ]);
    player("missing.mp3").fail();
    await settle();
    expect(opened).toEqual(["missing.mp3", "good.mp3"]);
    expect(player("good.mp3").paused).toBe(false);
    player("good.mp3").end();
    player("last.mp3").end();
    expect(posted.map((m) => m.type)).toEqual([
      "audio:start",
      "audio:error",
      "audio:start",
      "audio:start",
      "audio:end",
    ]);
  });

  it("a stopped sound reports nothing, though its pending play() rejects", async () => {
    const { backend, player } = setup();
    const outcome = vi.fn();
    backend.play("a.mp3", outcome, outcome);
    backend.stop();
    await settle();
    expect(player("a.mp3").paused).toBe(true);
    expect(outcome).not.toHaveBeenCalled();
  });

  it("a new play() silences the sound before it", async () => {
    const { backend, player } = setup();
    const [old, next] = [vi.fn(), vi.fn()];
    backend.play("a.mp3", old, old);
    backend.play("b.mp3", next, next);
    player("a.mp3").end();
    player("a.mp3").fail();
    await settle();
    expect(player("a.mp3").paused).toBe(true);
    expect(old).not.toHaveBeenCalled();
    player("b.mp3").end();
    player("b.mp3").end();
    expect(next).toHaveBeenCalledTimes(1);
  });
});
