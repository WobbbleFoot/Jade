// ADR-0006: the postMessage protocol is versioned and schema-validated on both sides.
import {
  MAX_FRAME_HEIGHT,
  hasMath,
  parseFrameMessage,
  parseHostMessage,
  sanitizeCardColors,
  type CardColors,
  type RenderPayload,
} from "./protocol";

const payload: RenderPayload = {
  html: "<b>hi</b>",
  css: ".card{}",
  side: "question",
  ord: 0,
  theme: "dark",
  platform: "linux",
  fontScale: 1,
  avTags: [
    { kind: "sound", filename: "a.mp3" },
    { kind: "tts", text: "hola", lang: "es_ES", voices: [], speed: null },
  ],
  autoplay: true,
  mediaBase: "/media/",
  seq: 7,
};

describe("parseHostMessage", () => {
  it("accepts a valid render message", () => {
    expect(parseHostMessage({ v: 1, type: "render", payload })).toEqual({
      v: 1,
      type: "render",
      payload,
    });
  });

  it("rejects other versions, unknown types and non-objects", () => {
    expect(parseHostMessage({ v: 2, type: "render", payload })).toBeNull();
    expect(parseHostMessage({ v: 1, type: "eval", code: "1" })).toBeNull();
    expect(parseHostMessage("render")).toBeNull();
    expect(parseHostMessage(null)).toBeNull();
  });

  it.each([
    ["side", { side: "back" }],
    ["theme", { theme: "sepia" }],
    ["ord", { ord: -1 }],
    ["fontScale", { fontScale: 0 }],
    ["fontScale NaN", { fontScale: Number.NaN }],
    ["avTags", { avTags: [{ kind: "video", filename: "x" }] }],
    ["html type", { html: 1 }],
    ["seq missing", { seq: undefined }],
    ["seq negative", { seq: -1 }],
    ["seq fractional", { seq: 1.5 }],
  ])("rejects a render payload with a bad %s", (_name, patch) => {
    expect(
      parseHostMessage({ v: 1, type: "render", payload: { ...payload, ...patch } }),
    ).toBeNull();
  });

  // STUDY-WIRE C1: Replay may carry the question's and the answer's audio together.
  it("audio:replay takes a valid playlist or none; a bad one drops the message", () => {
    const avTags = [{ kind: "sound", filename: "a.mp3" }];
    expect(parseHostMessage({ v: 1, type: "audio:replay" })).toEqual({
      v: 1,
      type: "audio:replay",
    });
    expect(parseHostMessage({ v: 1, type: "audio:replay", avTags, extra: 1 })).toEqual({
      v: 1,
      type: "audio:replay",
      avTags,
    });
    for (const bad of ["a.mp3", [{ kind: "sound" }], [{ kind: "video", filename: "a" }]])
      expect(parseHostMessage({ v: 1, type: "audio:replay", avTags: bad })).toBeNull();
  });

  it("strips extra fields from control messages", () => {
    expect(parseHostMessage({ v: 1, type: "audio:stop", extra: 1 })).toEqual({
      v: 1,
      type: "audio:stop",
    });
  });
});

// STUDY-CARD-THEME: the five app colours a built-in note type's card follows.
const colors: CardColors = {
  fg: "rgb(29, 29, 31)",
  bg: "#1d1d1f",
  muted: "color(srgb 0.1 0.1 0.1)",
  hairline: "rgba(84, 84, 88, 0.55)",
  accent: "#0a84ff",
};

describe("sanitizeCardColors (STUDY-CARD-THEME)", () => {
  it.each(["rgb(29, 29, 31)", "#1d1d1f", "color(srgb 0.1 0.1 0.1)"])("accepts %s", (value) => {
    expect(sanitizeCardColors({ ...colors, fg: value })).toEqual({ ...colors, fg: value });
  });

  it.each([
    "red;background:url(x)",
    "url(//x)",
    "var(--x)",
    "expression(1)",
    "image-set(x)",
    "URL(x)",
    "r".repeat(65),
    "",
    "red}body{color:red",
  ])("rejects %s", (value) => {
    expect(sanitizeCardColors({ ...colors, fg: value })).toBeUndefined();
  });

  it("accepts 64 characters and rejects a missing, extra-typed or non-object value", () => {
    expect(sanitizeCardColors({ ...colors, bg: "r".repeat(64) })).toBeDefined();
    expect(sanitizeCardColors({ ...colors, accent: undefined })).toBeUndefined();
    expect(sanitizeCardColors({ ...colors, muted: 1 })).toBeUndefined();
    expect(sanitizeCardColors("red")).toBeUndefined();
    expect(sanitizeCardColors(null)).toBeUndefined();
    expect(sanitizeCardColors(undefined)).toBeUndefined();
  });

  it("returns only the five keys", () => {
    expect(sanitizeCardColors({ ...colors, extra: "x" })).toEqual(colors);
  });
});

describe("render colours (STUDY-CARD-THEME)", () => {
  it("keeps valid colours on a render", () => {
    expect(parseHostMessage({ v: 1, type: "render", payload: { ...payload, colors } })).toEqual({
      v: 1,
      type: "render",
      payload: { ...payload, colors },
    });
  });

  it("drops bad colours but keeps the render", () => {
    const msg = parseHostMessage({
      v: 1,
      type: "render",
      payload: { ...payload, colors: { ...colors, fg: "url(//x)" } },
    });
    expect(msg).toEqual({ v: 1, type: "render", payload });
    expect(msg?.type === "render" && "colors" in msg.payload).toBe(false);
  });

  it("drops colours that are not an object but keeps the render", () => {
    const msg = parseHostMessage({ v: 1, type: "render", payload: { ...payload, colors: "red" } });
    expect(msg?.type === "render" && "colors" in msg.payload).toBe(false);
    expect(msg).toEqual({ v: 1, type: "render", payload });
  });
});

describe("type-in box (STUDY-WIRE)", () => {
  it("accepts a focus request and keeps nothing else from it", () => {
    expect(parseHostMessage({ v: 1, type: "focus", extra: "x" })).toEqual({ v: 1, type: "focus" });
  });

  it("is host to frame only: a card cannot ask the host for it", () => {
    expect(parseFrameMessage({ v: 1, type: "focus" })).toBeNull();
  });

  it("keeps a boolean keepTyped and drops anything else, never the render", () => {
    const keep = parseHostMessage({
      v: 1,
      type: "render",
      payload: { ...payload, keepTyped: true },
    });
    expect(keep).toEqual({ v: 1, type: "render", payload: { ...payload, keepTyped: true } });
    const bad = parseHostMessage({ v: 1, type: "render", payload: { ...payload, keepTyped: 1 } });
    expect(bad).toEqual({ v: 1, type: "render", payload });
  });
});

describe("formulas (MATHJAX)", () => {
  it.each([
    ["a \\(x^2\\) b", true],
    ["\\[x\ny\\]", true],
    ["\\) then \\(", false],
    ["\\(x\\]", false],
    ["f(x) [y] $z$", false],
    ["", false],
  ])("hasMath(%j) is %s", (html, expected) => {
    expect(hasMath(html)).toBe(expected);
  });

  it("stays fast on a card full of unclosed openers", () => {
    const start = performance.now();
    expect(hasMath("\\(\\[".repeat(250_000))).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("keeps a boolean mathAhead and drops anything else, never the render", () => {
    const read = (mathAhead: unknown) =>
      parseHostMessage({ v: 1, type: "render", payload: { ...payload, mathAhead } });
    expect(read(true)).toEqual({ v: 1, type: "render", payload: { ...payload, mathAhead: true } });
    expect(read("yes")).toEqual({ v: 1, type: "render", payload });
  });
});

it("hostPlays: a real boolean is kept, anything else dropped", () => {
  const read = (hostPlays: unknown) =>
    parseHostMessage({ v: 1, type: "render", payload: { ...payload, hostPlays } });
  expect(read(true)).toEqual({ v: 1, type: "render", payload: { ...payload, hostPlays: true } });
  expect(read("true")).toEqual({ v: 1, type: "render", payload });
});

it("audio:hostHeard needs the number of a request", () => {
  const heard = { v: 1, type: "audio:hostHeard", id: 3 };
  expect(parseHostMessage(heard)).toEqual(heard);
  expect(parseHostMessage({ ...heard, id: "3" })).toBeNull();
});

it("audio:host takes every sound name that a render takes", () => {
  const longest = (max: number) => {
    const avTags = [{ kind: "sound", filename: "x".repeat(max) }];
    return parseHostMessage({ v: 1, type: "render", payload: { ...payload, avTags } }) !== null;
  };
  const asked = (max: number) =>
    parseFrameMessage({ v: 1, type: "audio:host", id: 1, filename: "x".repeat(max) }) !== null;
  for (const n of [1024, 1025, 4096, 4097]) expect(asked(n)).toBe(longest(n));
  expect(asked(4096)).toBe(true);
});

it("keepAudio: a real boolean is kept, anything else dropped", () => {
  const read = (keepAudio: unknown) =>
    parseHostMessage({ v: 1, type: "render", payload: { ...payload, keepAudio } });
  expect(read(true)).toEqual({ v: 1, type: "render", payload: { ...payload, keepAudio: true } });
  expect(read("yes")).toEqual({ v: 1, type: "render", payload });
});

describe("lookOnly (STUDY-CARD-THEME)", () => {
  it("keeps a real boolean", () => {
    expect(
      parseHostMessage({ v: 1, type: "render", payload: { ...payload, lookOnly: true } }),
    ).toEqual({ v: 1, type: "render", payload: { ...payload, lookOnly: true } });
  });

  it.each([["yes"], [1], [null], [{}]])("drops %j but keeps the render", (lookOnly) => {
    const msg = parseHostMessage({ v: 1, type: "render", payload: { ...payload, lookOnly } });
    expect(msg).toEqual({ v: 1, type: "render", payload });
    expect(msg?.type === "render" && "lookOnly" in msg.payload).toBe(false);
  });
});

describe("parseFrameMessage", () => {
  it("accepts a refused focus, with nothing else in it", () => {
    expect(parseFrameMessage({ v: 1, type: "focusRefused", key: "x" })).toEqual({
      v: 1,
      type: "focusRefused",
    });
  });

  it("accepts ready, resize, typeAnswer and audio messages", () => {
    expect(parseFrameMessage({ v: 1, type: "ready" })).toEqual({ v: 1, type: "ready" });
    expect(parseFrameMessage({ v: 1, type: "resize", height: 120, answerTop: null })).toEqual({
      v: 1,
      type: "resize",
      height: 120,
      answerTop: null,
    });
    expect(parseFrameMessage({ v: 1, type: "typeAnswer", value: "x", submit: true })).toEqual({
      v: 1,
      type: "typeAnswer",
      value: "x",
      submit: true,
    });
    expect(parseFrameMessage({ v: 1, type: "audio:start", index: 2 })).toMatchObject({ index: 2 });
    expect(
      parseFrameMessage({
        v: 1,
        type: "audio:tts",
        index: 0,
        text: "t",
        lang: "en_US",
        voices: ["Alex"],
        speed: 1.2,
      }),
    ).toMatchObject({ type: "audio:tts", voices: ["Alex"] });
  });

  it("accepts a drawn message with the final size and echoes the render seq", () => {
    expect(parseFrameMessage({ v: 1, type: "drawn", seq: 7, height: 171, answerTop: 92 })).toEqual({
      v: 1,
      type: "drawn",
      seq: 7,
      height: 171,
      answerTop: 92,
    });
    expect(
      parseFrameMessage({ v: 1, type: "drawn", seq: 0, height: 0, answerTop: null }),
    ).toMatchObject({ type: "drawn", height: 0, answerTop: null });
    for (const bad of [
      { seq: -1, height: 1, answerTop: null },
      { seq: 1.5, height: 1, answerTop: null },
      { seq: 1, height: -1, answerTop: null },
      { seq: 1, height: "1", answerTop: null },
      { seq: 1, height: 1 },
      { height: 1, answerTop: null },
    ])
      expect(parseFrameMessage({ v: 1, type: "drawn", ...bad })).toBeNull();
  });

  it("only forwards http(s) and mailto links", () => {
    expect(parseFrameMessage({ v: 1, type: "link:open", url: "https://example.org/a" })).toEqual({
      v: 1,
      type: "link:open",
      url: "https://example.org/a",
    });
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "jade://x", "nonsense"])
      expect(parseFrameMessage({ v: 1, type: "link:open", url })).toBeNull();
  });

  // STUDY-WIRE B, security amendment 1(c): a link cannot carry a whole card away.
  it("takes a link of 2,048 characters and no longer", () => {
    const url = "https://x.test/?q=".padEnd(2048, "a");
    expect(parseFrameMessage({ v: 1, type: "link:open", url })).toEqual({
      v: 1,
      type: "link:open",
      url,
    });
    expect(parseFrameMessage({ v: 1, type: "link:open", url: `${url}a` })).toBeNull();
  });

  // SEC-CARD-NET (audit F8): card JS can forge sizes; a huge one must not reach layout.
  it("clamps forged frame heights and answer offsets to MAX_FRAME_HEIGHT", () => {
    expect(MAX_FRAME_HEIGHT).toBe(1_000_000);
    for (const type of ["resize", "drawn"] as const) {
      const extra = type === "drawn" ? { seq: 1 } : {};
      expect(
        parseFrameMessage({ v: 1, type, ...extra, height: 1e300, answerTop: 1e300 }),
      ).toMatchObject({ type, height: 1_000_000, answerTop: 1_000_000 });
      expect(parseFrameMessage({ v: 1, type, ...extra, height: 10, answerTop: -5 })).toMatchObject({
        height: 10,
        answerTop: 0,
      });
      expect(
        parseFrameMessage({ v: 1, type, ...extra, height: 640, answerTop: 320 }),
      ).toMatchObject({ height: 640, answerTop: 320 });
      expect(parseFrameMessage({ v: 1, type, ...extra, height: -1, answerTop: null })).toBeNull();
    }
  });

  it("rejects forged or malformed messages", () => {
    expect(parseFrameMessage({ v: 1, type: "invoke", cmd: "collection_close" })).toBeNull();
    expect(parseFrameMessage({ v: 1, type: "resize", height: -1, answerTop: null })).toBeNull();
    expect(parseFrameMessage({ v: 1, type: "resize", height: "9", answerTop: null })).toBeNull();
    expect(parseFrameMessage({ v: 1, type: "audio:start", index: 1.5 })).toBeNull();
    expect(
      parseFrameMessage({ v: 1, type: "typeAnswer", value: "x".repeat(10_001), submit: false }),
    ).toBeNull();
    expect(parseFrameMessage({ type: "ready" })).toBeNull();
  });

  it("accepts key forwards with bounded fields (P11.04: keyboard-complete reviewer)", () => {
    const key = {
      v: 1,
      type: "key",
      key: "3",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
    };
    expect(parseFrameMessage(key)).toEqual(key);
    expect(parseFrameMessage({ ...key, key: "x".repeat(33) })).toBeNull();
    expect(parseFrameMessage({ ...key, metaKey: "yes" })).toBeNull();
    expect(parseFrameMessage({ ...key, extra: 1 })).toEqual(key);
    // KEYS-GUARD: the physical key, optional within v1 and bounded like the rest.
    expect(parseFrameMessage({ ...key, code: "Digit3" })).toEqual({ ...key, code: "Digit3" });
    expect(parseFrameMessage({ ...key, code: "x".repeat(33) })).toBeNull();
    for (const code of [3, null, {}]) expect(parseFrameMessage({ ...key, code })).toBeNull();
    // TYPE-FOCUS: when it was pressed, optional too.
    expect(parseFrameMessage({ ...key, at: 1234.5 })).toEqual({ ...key, at: 1234.5 });
    for (const at of ["1", null, NaN, Infinity])
      expect(parseFrameMessage({ ...key, at })).toBeNull();
  });
});
