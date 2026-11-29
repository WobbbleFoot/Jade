// ANALYSIS §14 card rendering environment; ARCHITECTURE §6 steps 2–3.
import type { AudioBackend } from "./audio-queue";
import { AudioQueue } from "./audio-queue";
import type { FrameToHost, RenderPayload } from "./protocol";
import { classesFor, createFrameRuntime, withReplayButtons } from "./runtime";

const base: RenderPayload = {
  html: "<p>Front</p>",
  css: ".card { font-family: serif; }",
  side: "question",
  ord: 1,
  theme: "light",
  platform: "mac",
  fontScale: 1,
  avTags: [],
  autoplay: false,
  mediaBase: "/media/",
  seq: 1,
};

function fakeAudio() {
  const played: string[] = [];
  let pending: { end: () => void; error: () => void } | null = null;
  const backend: AudioBackend = {
    play(filename, onEnd, onError) {
      played.push(filename);
      pending = { end: onEnd, error: onError };
    },
    stop() {
      pending = null;
    },
  };
  return {
    backend,
    played,
    finish: () => {
      pending?.end();
    },
    fail: () => {
      pending?.error();
    },
  };
}

function setup() {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  const posted: FrameToHost[] = [];
  const keys: FrameToHost[] = [];
  const audio = fakeAudio();
  let trusted = false;
  const rt = createFrameRuntime({
    doc: document,
    post: (m) => posted.push(m),
    postKey: (m) => keys.push(m),
    isTrusted: () => trusted,
    audio: audio.backend,
  });
  const render = (p: Partial<RenderPayload>) => {
    rt.receive({ v: 1, type: "render", payload: { ...base, ...p } });
  };
  return {
    rt,
    posted,
    keys,
    setTrusted: (t: boolean) => (trusted = t),
    audio,
    render,
    qa: () => document.getElementById("qa"),
  };
}

describe("card classes", () => {
  it("applies card, cardN, platform and night mode on .card", () => {
    expect(classesFor(base)).toBe("card card2 mac");
    expect(classesFor({ ...base, ord: 0, theme: "dark", platform: "win" })).toBe(
      "card card1 win nightMode night_mode",
    );
  });
});

describe("frame runtime", () => {
  it("renders html and notetype css, then reports it drawn with its size", () => {
    const { posted, render, qa } = setup();
    render({ theme: "dark" });
    expect(qa()?.innerHTML).toBe("<p>Front</p>");
    expect(qa()?.className).toBe("card card2 mac nightMode night_mode");
    expect(document.getElementById("athena-notetype-css")?.textContent).toBe(base.css);
    expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 1, answerTop: null });
  });

  it("sets the colour scheme so the frame stays transparent in dark mode (P11.04)", () => {
    const { render } = setup();
    render({ theme: "dark" });
    expect(document.documentElement.style.colorScheme).toBe("dark");
    render({ theme: "light" });
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("ignores invalid messages", () => {
    const { render, rt, qa } = setup();
    render({});
    rt.receive({ v: 1, type: "render", payload: { ...base, html: "<i>x</i>", side: "back" } });
    expect(qa()?.innerHTML).toBe("<p>Front</p>");
  });

  it("runs card scripts in document order", () => {
    const { render } = setup();
    render({
      html: '<script>document.title += "1"</script><b>x</b><script>document.title += "2"</script>',
    });
    expect(document.title).toBe("12");
  });

  it("turns play markers into labelled replay buttons and plays the referenced item", () => {
    expect(withReplayButtons("a [anki:play:q:0] b")).toContain('data-athena-play="q:0"');
    const { render, audio } = setup();
    render({
      html: "[anki:play:q:0][anki:play:q:1]",
      avTags: [
        { kind: "sound", filename: "one.mp3" },
        { kind: "sound", filename: "two.mp3" },
      ],
    });
    const buttons = document.querySelectorAll<HTMLButtonElement>("button[data-athena-play]");
    expect(buttons).toHaveLength(2);
    expect(buttons[1]?.getAttribute("aria-label")).toBe("Replay audio");
    buttons[1]?.click();
    expect(audio.played).toEqual(["two.mp3"]);
  });

  it("autoplays the playlist in order", () => {
    const { render, audio, posted } = setup();
    render({
      autoplay: true,
      avTags: [
        { kind: "sound", filename: "a.mp3" },
        { kind: "sound", filename: "b.mp3" },
      ],
    });
    expect(audio.played).toEqual(["a.mp3"]);
    audio.finish();
    expect(audio.played).toEqual(["a.mp3", "b.mp3"]);
    audio.finish();
    expect(posted.filter((m) => m.type.startsWith("audio:")).map((m) => m.type)).toEqual([
      "audio:start",
      "audio:start",
      "audio:end",
    ]);
  });

  it("forwards safe link clicks to the host and blocks navigation", () => {
    const { render, posted } = setup();
    render({ html: '<a href="https://example.org/x">x</a><a href="javascript:void 0">y</a>' });
    const [safe, unsafe] = Array.from(document.querySelectorAll("a"));
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    safe?.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    unsafe?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(posted.filter((m) => m.type === "link:open")).toEqual([
      { v: 1, type: "link:open", url: "https://example.org/x" },
    ]);
  });

  it("posts the type-in answer on input and on Enter", () => {
    const { render, posted } = setup();
    render({ html: '<input id="typeans">' });
    const input = document.getElementById("typeans") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    input.value = "perro";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(posted.filter((m) => m.type === "typeAnswer")).toEqual([
      { v: 1, type: "typeAnswer", value: "perro", submit: false },
      { v: 1, type: "typeAnswer", value: "perro", submit: true },
    ]);
  });

  it("drops scripted (untrusted) key events: card JS cannot reveal by dispatching keys (F4)", () => {
    const { render, keys, posted } = setup();
    render({ html: '<p id="p">x</p>' });
    document
      .getElementById("p")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(keys).toEqual([]);
    expect(posted.filter((m) => m.type === "key")).toEqual([]);
  });

  it("forwards trusted keys on the private key channel unless typing in a field", () => {
    const { render, posted, keys, setTrusted } = setup();
    setTrusted(true);
    render({ html: '<p id="p">x</p><input id="typeans">' });
    document
      .getElementById("p")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    document
      .getElementById("typeans")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true }));
    expect(keys).toEqual([
      {
        v: 1,
        type: "key",
        key: " ",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
      },
    ]);
    expect(posted.filter((m) => m.type === "key")).toEqual([]);
  });

  it("reports the #answer offset on the answer side", () => {
    const { render, posted } = setup();
    render({ side: "answer", html: 'front<hr id="answer">back' });
    expect(posted.at(-1)).toMatchObject({ type: "drawn", answerTop: 0 });
  });

  it("typesets with MathJax before reporting size when available", async () => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    const posted: FrameToHost[] = [];
    const typesetPromise = vi.fn(() => Promise.resolve());
    const rt = createFrameRuntime({
      doc: document,
      post: (m) => posted.push(m),
      postKey: () => undefined,
      audio: fakeAudio().backend,
      mathJax: () => ({ typesetPromise }),
    });
    rt.receive({ v: 1, type: "render", payload: { ...base, html: "\\(x^2\\)" } });
    expect(typesetPromise).toHaveBeenCalledOnce();
    expect(posted.some((m) => m.type === "drawn")).toBe(false);
    await vi.waitFor(() => {
      expect(posted.some((m) => m.type === "drawn")).toBe(true);
    });
  });
});

describe("drawn (REVIEWER-SHOT-STABLE: the one honest 'this card is drawn' signal)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
  });

  const drawn = (posted: FrameToHost[]) => posted.filter((m) => m.type === "drawn");

  it("acks each render once, with the host's seq, and sends no separate resize for it", () => {
    const { render, posted } = setup();
    render({ seq: 4 });
    render({ seq: 5, html: "<p>Next</p>" });
    expect(drawn(posted).map((m) => (m as { seq: number }).seq)).toEqual([4, 5]);
    expect(posted.some((m) => m.type === "resize")).toBe(false);
  });

  it("waits for images that are still loading, then acks", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const { render, posted, qa } = setup();
    render({ html: '<img src="a.png"><img src="b.png">' });
    expect(drawn(posted)).toEqual([]);
    const [a, b] = Array.from(qa()?.querySelectorAll("img") ?? []);
    a?.dispatchEvent(new Event("load"));
    expect(drawn(posted)).toEqual([]);
    b?.dispatchEvent(new Event("error")); // a broken image is settled too
    await vi.waitFor(() => {
      expect(drawn(posted)).toHaveLength(1);
    });
  });

  it("gives up on an image that never settles, so the card is not hidden forever", async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const { render, posted } = setup();
    render({ html: '<img src="slow.png">' });
    expect(drawn(posted)).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(drawn(posted)).toHaveLength(1);
  });

  it("does not ack a render that a newer one replaced while it was settling", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const { render, posted, qa } = setup();
    render({ seq: 1, html: '<img src="a.png">' });
    const old = qa()?.querySelector("img");
    render({ seq: 2, html: "<p>text</p>" });
    vi.restoreAllMocks();
    old?.dispatchEvent(new Event("load"));
    await vi.waitFor(() => {
      expect(drawn(posted).map((m) => (m as { seq: number }).seq)).toEqual([2]);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(drawn(posted)).toHaveLength(1);
  });

  it("measures nothing while the frame has no width, and acks once it has one", () => {
    Object.defineProperty(window, "innerWidth", { value: 0, configurable: true });
    const { render, posted, rt } = setup();
    render({ seq: 3 });
    // Zero width (hidden, collapsed or dragged to nothing) wraps every word: not a real size.
    expect(posted.filter((m) => m.type === "drawn" || m.type === "resize")).toEqual([]);
    Object.defineProperty(window, "innerWidth", { value: 600, configurable: true });
    rt.reportSize();
    expect(drawn(posted).map((m) => (m as { seq: number }).seq)).toEqual([3]);
  });

  it("reports later size changes as resize, only when the height changed", () => {
    const { render, posted, rt } = setup();
    render({});
    rt.reportSize();
    expect(posted.filter((m) => m.type === "resize")).toEqual([]);
    Object.defineProperty(document.body, "scrollHeight", { value: 300, configurable: true });
    rt.reportSize();
    expect(posted.at(-1)).toMatchObject({ type: "resize", height: 300 });
    delete (document.body as unknown as { scrollHeight?: number }).scrollHeight;
  });
});

describe("audio queue", () => {
  it("delegates tts to the host and waits for ttsDone; errors skip ahead", () => {
    const audio = fakeAudio();
    const posted: FrameToHost[] = [];
    const q = new AudioQueue(audio.backend, (m) => posted.push(m));
    q.play([
      { kind: "sound", filename: "a.mp3" },
      { kind: "tts", text: "hi", lang: "en_US", voices: [], speed: null },
      { kind: "sound", filename: "c.mp3" },
    ]);
    audio.fail();
    expect(posted.map((m) => m.type)).toEqual([
      "audio:start",
      "audio:error",
      "audio:start",
      "audio:tts",
    ]);
    expect(audio.played).toEqual(["a.mp3"]);
    q.ttsDone();
    expect(audio.played).toEqual(["a.mp3", "c.mp3"]);
    audio.finish();
    expect(posted.at(-1)).toEqual({ v: 1, type: "audio:end" });
  });

  it("ignores callbacks from a cancelled playlist", () => {
    const audio = fakeAudio();
    let staleEnd: (() => void) | undefined;
    const spy: AudioBackend = {
      play: (f, end, err) => {
        staleEnd ??= end;
        audio.backend.play(f, end, err);
      },
      stop: () => {
        audio.backend.stop();
      },
    };
    const q2 = new AudioQueue(spy, () => undefined);
    q2.play([
      { kind: "sound", filename: "a.mp3" },
      { kind: "sound", filename: "b.mp3" },
    ]);
    q2.stop();
    staleEnd?.();
    expect(audio.played).toEqual(["a.mp3"]);
  });
});
