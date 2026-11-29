// ADR-0006: the postMessage protocol is versioned and schema-validated on both sides.
import { parseFrameMessage, parseHostMessage, type RenderPayload } from "./protocol";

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

  it("strips extra fields from control messages", () => {
    expect(parseHostMessage({ v: 1, type: "audio:stop", extra: 1 })).toEqual({
      v: 1,
      type: "audio:stop",
    });
  });
});

describe("parseFrameMessage", () => {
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
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "athena://x", "nonsense"])
      expect(parseFrameMessage({ v: 1, type: "link:open", url })).toBeNull();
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
  });
});
