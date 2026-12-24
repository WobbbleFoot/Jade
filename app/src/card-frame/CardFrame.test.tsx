import { clearMocks } from "@tauri-apps/api/mocks";
import { act, render, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { mockCommands, type MockCommandHandlers, type RenderedCard } from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import {
  CARD_SANDBOX,
  CardFrame,
  type CardFrameHandle,
  buildRenderPayload,
  cardFrameUrl,
  toFrameAvTags,
} from "./CardFrame";
import type { RenderPayload } from "./protocol";
import { connectKeyPort } from "./test-key-port";
import type { TtsEngine } from "./tts";
import { USER_GESTURE_EVENT } from "./user-gesture";
import {
  createMemoryAppearanceStorage,
  DEFAULT_APPEARANCE,
  ThemeProvider,
  useAppearance,
} from "../design/theme";
import { staticSystem } from "../design/testing";

/** Lets one test swap a message for hostile text (a translation is data, not markup). */
const messageOverride = vi.hoisted(() => ({ key: "", text: "" }));
vi.mock(import("../i18n/ns/study"), async (importActual) => {
  const actual = await importActual();
  const t: typeof actual.t = (key, ...rest) =>
    key === messageOverride.key ? messageOverride.text : actual.t(key, ...rest);
  return { ...actual, t };
});

const card: RenderedCard = {
  questionHtml: "<div>Q</div>",
  answerHtml: '<div>Q</div><hr id="answer"><div>A</div>',
  css: ".card { text-align: center; }",
  questionAvTags: [{ sound: { filename: "q.mp3" } }],
  answerAvTags: [],
  notetypeKind: "normal",
  ord: 0,
  templateName: "Card 1",
  latexMissing: false,
};

function mount(props: Partial<Parameters<typeof CardFrame>[0]> = {}) {
  const utils = render(
    <CardFrame card={card} side="question" theme="light" platform="mac" {...props} />,
  );
  const iframe = utils.container.querySelector("iframe");
  if (!iframe?.contentWindow) throw new Error("no iframe");
  const win = iframe.contentWindow;
  const sent = vi.spyOn(win, "postMessage");
  const fromFrame = (data: unknown, source: MessageEventSource | null = win) => {
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data, source }));
    });
  };
  return { ...utils, iframe, sent, fromFrame, win };
}

describe("CardFrame", () => {
  it("is sandboxed to scripts only and loads the frame entry", () => {
    const { iframe } = mount();
    expect(iframe.getAttribute("sandbox")).toBe(CARD_SANDBOX);
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe.getAttribute("src")).toBe(cardFrameUrl());
    expect(iframe).toHaveAttribute("title", "Card");
  });

  it("sends the chosen side after ready and re-sends on side change", () => {
    const { sent, fromFrame, rerender } = mount();
    expect(sent).not.toHaveBeenCalled();
    fromFrame({ v: 1, type: "ready" });
    expect(sent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        v: 1,
        type: "render",
        payload: expect.objectContaining({
          html: "<div>Q</div>",
          side: "question",
          avTags: [{ kind: "sound", filename: "q.mp3" }],
        }) as unknown,
      }),
      "*",
    );
    rerender(<CardFrame card={card} side="answer" theme="dark" platform="mac" />);
    expect(sent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ side: "answer", theme: "dark" }) as unknown,
      }),
      "*",
    );
  });

  describe("drawn (REVIEWER-SHOT-STABLE): data-ready means the card is on screen at its size", () => {
    const seqOf = (sent: { mock: { calls: unknown[][] } }): number => {
      const renders = sent.mock.calls
        .map((c) => c[0] as { type: string; payload?: { seq: number } })
        .filter((m) => m.type === "render");
      return renders.at(-1)?.payload?.seq ?? -1;
    };

    it("is false after the frame boots and while it is still drawing, true on drawn", () => {
      const onHeight = vi.fn();
      const onDrawn = vi.fn();
      const { iframe, sent, fromFrame } = mount({ onHeight, onDrawn });
      expect(iframe).toHaveAttribute("data-ready", "false");
      fromFrame({ v: 1, type: "ready" });
      expect(iframe).toHaveAttribute("data-ready", "false");
      // A size report before the card is drawn does not make it ready (the old race).
      fromFrame({ v: 1, type: "resize", height: 50, answerTop: null });
      expect(iframe).toHaveAttribute("data-ready", "false");
      fromFrame({ v: 1, type: "drawn", seq: seqOf(sent), height: 240, answerTop: 80 });
      expect(iframe).toHaveAttribute("data-ready", "true");
      expect(iframe.style.height).toBe("240px");
      expect(onHeight).toHaveBeenLastCalledWith(240, 80);
      expect(onDrawn).toHaveBeenCalledExactlyOnceWith(card);
    });

    it("ignores a drawn for an older render and goes back to false when the inputs change", () => {
      const { iframe, sent, fromFrame, rerender } = mount();
      fromFrame({ v: 1, type: "ready" });
      const first = seqOf(sent);
      fromFrame({ v: 1, type: "drawn", seq: first, height: 100, answerTop: null });
      expect(iframe).toHaveAttribute("data-ready", "true");
      rerender(<CardFrame card={card} side="answer" theme="light" platform="mac" />);
      expect(iframe).toHaveAttribute("data-ready", "false");
      fromFrame({ v: 1, type: "drawn", seq: first, height: 100, answerTop: null });
      expect(iframe).toHaveAttribute("data-ready", "false");
      fromFrame({ v: 1, type: "drawn", seq: seqOf(sent), height: 160, answerTop: 40 });
      expect(iframe).toHaveAttribute("data-ready", "true");
    });

    it("hides the previous card's pixels until the new card is drawn, but not on a side change", () => {
      const { iframe, sent, fromFrame, rerender } = mount();
      fromFrame({ v: 1, type: "ready" });
      expect(iframe.style.opacity).toBe("0");
      fromFrame({ v: 1, type: "drawn", seq: seqOf(sent), height: 100, answerTop: null });
      expect(iframe.style.opacity).toBe("");
      rerender(<CardFrame card={card} side="answer" theme="light" platform="mac" />);
      expect(iframe.style.opacity).toBe("");
      const other = { ...card, questionHtml: "<div>Other</div>" };
      rerender(<CardFrame card={other} side="question" theme="light" platform="mac" />);
      expect(iframe.style.opacity).toBe("0");
      fromFrame({ v: 1, type: "drawn", seq: seqOf(sent), height: 90, answerTop: null });
      expect(iframe.style.opacity).toBe("");
    });

    it("with keepPrevious the card before stays on screen until the new one is drawn", () => {
      const { iframe, sent, fromFrame, rerender } = mount();
      fromFrame({ v: 1, type: "ready" });
      const show = (html: string) => {
        const next = { ...card, questionHtml: html };
        rerender(
          <CardFrame card={next} side="question" theme="light" platform="mac" keepPrevious />,
        );
      };
      show("one");
      expect(iframe.style.opacity).toBe("0");
      fromFrame({ v: 1, type: "drawn", seq: seqOf(sent), height: 100, answerTop: null });
      show("two");
      expect(iframe.style.opacity).toBe("");
      expect(iframe).toHaveAttribute("data-ready", "false");
    });

    it("a card with the same content in a new object stays visible", () => {
      const { iframe, sent, fromFrame, rerender } = mount();
      fromFrame({ v: 1, type: "ready" });
      fromFrame({ v: 1, type: "drawn", seq: seqOf(sent), height: 100, answerTop: null });
      rerender(<CardFrame card={{ ...card }} side="question" theme="light" platform="mac" />);
      expect(iframe.style.opacity).toBe("");
    });
  });

  it("reports height and resizes itself", () => {
    const onHeight = vi.fn();
    const { iframe, fromFrame } = mount({ onHeight });
    fromFrame({ v: 1, type: "resize", height: 240, answerTop: 80 });
    expect(onHeight).toHaveBeenCalledWith(240, 80);
    expect(iframe.style.height).toBe(`${String(240)}px`);
  });

  // STUDY-REVEAL-JITTER: the frame grows in the message's own task, not at React's later commit,
  // so no rendering update shows the new content clipped at the old height.
  it("sets its height in the task of the drawn or resize message, before React commits", () => {
    const { iframe, sent, fromFrame, win } = mount();
    fromFrame({ v: 1, type: "ready" });
    const seq = sent.mock.calls
      .map((c) => c[0] as { type: string; payload?: { seq: number } })
      .filter((m) => m.type === "render")
      .at(-1)?.payload?.seq;
    const inTask: string[] = [];
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { v: 1, type: "drawn", seq, height: 89, answerTop: 40 },
          source: win,
        }),
      );
      inTask.push(iframe.style.height);
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { v: 1, type: "resize", height: 120, answerTop: 40 },
          source: win,
        }),
      );
      inTask.push(iframe.style.height);
    });
    expect(inTask).toEqual(["89px", "120px"]);
    // React's commit writes the same value.
    expect(iframe.style.height).toBe("120px");
  });

  it("surfaces type-in, and ignores links, messages from other sources and invalid ones", () => {
    const onTypeAnswer = vi.fn();
    const onLinkOpen = vi.fn();
    const onHeight = vi.fn();
    const { fromFrame } = mount({ onTypeAnswer, onLinkOpen, onHeight });
    fromFrame({ v: 1, type: "typeAnswer", value: "dog", submit: true });
    // STUDY-WIRE B: card JS can post this on the window, so it never opens anything.
    fromFrame({ v: 1, type: "link:open", url: "https://example.org" });
    fromFrame({ v: 1, type: "resize", height: 10, answerTop: null }, window);
    fromFrame({ v: 1, type: "resize", height: "10" });
    // T1: `submit` on the window is forgeable by card JS: only the text counts.
    expect(onTypeAnswer).toHaveBeenCalledExactlyOnceWith("dog", false);
    expect(onLinkOpen).not.toHaveBeenCalled();
    expect(onHeight).not.toHaveBeenCalled();
  });

  it("takes ↩ in the type-in box from the private key port, and no plain text there (T1)", () => {
    const onTypeAnswer = vi.fn();
    const { container } = render(
      <CardFrame
        card={card}
        side="question"
        theme="light"
        platform="mac"
        onTypeAnswer={onTypeAnswer}
      />,
    );
    connectKeyPort(container.querySelector("iframe")).submit("dog");
    expect(onTypeAnswer).toHaveBeenCalledExactlyOnceWith("dog", true);
  });

  // STUDY-WIRE A2: the filled-in answer comes beside the card, so the card's identity (and with it
  // the frame's "is this still the same card") never changes at the reveal.
  describe("type in the answer (STUDY-WIRE)", () => {
    interface Sent {
      type: string;
      payload?: RenderPayload;
    }
    const renders = (sent: { mock: { calls: unknown[][] } }) =>
      sent.mock.calls
        .map((c) => c[0] as Sent)
        .flatMap((m) => (m.type === "render" && m.payload ? [m.payload] : []));
    const filled = '<div>Q</div><hr id="answer"><code id="typeans">dog</code>';

    it("shows answerHtml on the answer side in one render, with the frame kept visible", () => {
      const { iframe, sent, fromFrame, rerender } = mount();
      fromFrame({ v: 1, type: "ready" });
      fromFrame({
        v: 1,
        type: "drawn",
        seq: renders(sent).at(-1)?.seq,
        height: 100,
        answerTop: null,
      });
      const before = renders(sent).length;
      rerender(
        <CardFrame card={card} answerHtml={filled} side="answer" theme="light" platform="mac" />,
      );
      expect(renders(sent)).toHaveLength(before + 1);
      expect(renders(sent).at(-1)).toMatchObject({ side: "answer", html: filled });
      expect(iframe.style.opacity).toBe("");
    });

    it("never puts answerHtml on the question side", () => {
      const { sent, fromFrame } = mount({ answerHtml: filled });
      fromFrame({ v: 1, type: "ready" });
      expect(renders(sent).at(-1)?.html).toBe(card.questionHtml);
    });

    it("tells the frame to keep the typed text only for the same card and side", () => {
      const typed = { ...card, questionHtml: '<div>Q</div><input id="typeans">' };
      const same = { side: "question", platform: "mac", autoplay: false } as const;
      const { sent, fromFrame, rerender } = mount({ card: typed, autoplay: false });
      const keep = () => renders(sent).at(-1)?.keepTyped;
      fromFrame({ v: 1, type: "ready" });
      expect(keep()).toBeUndefined();
      rerender(<CardFrame card={typed} theme="dark" {...same} />);
      expect(keep()).toBe(true);
      rerender(<CardFrame card={{ ...typed }} theme="dark" fontScale={1.5} {...same} />);
      expect(keep()).toBe(true);
      const edited = { ...typed, questionHtml: '<div>Q2</div><input id="typeans">' };
      rerender(<CardFrame card={edited} theme="dark" fontScale={1.5} {...same} />);
      expect(keep()).toBeUndefined();
    });

    it("keeps the typed text on the same card with other text, never on another card", () => {
      const typed = { ...card, questionHtml: '<div>Q</div><input id="typeans">' };
      const same = { side: "question", platform: "mac", theme: "dark" } as const;
      const { sent, fromFrame, rerender } = mount({ card: typed, cardId: 1 });
      fromFrame({ v: 1, type: "ready" });
      const edited = { ...typed, questionHtml: '<div>Q2</div><input id="typeans">' };
      rerender(<CardFrame card={edited} cardId={1} {...same} />);
      expect(renders(sent).at(-1)?.keepTyped).toBe(true);
      rerender(<CardFrame card={{ ...typed }} cardId={2} {...same} />);
      expect(renders(sent).at(-1)?.keepTyped).toBeUndefined();
    });

    it("sends an ordinary card exactly what it always did", () => {
      // Linux adds `hostPlays` (SOUND-UBUNTU).
      const agent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
      const { sent, fromFrame, rerender } = mount({ autoplay: false });
      fromFrame({ v: 1, type: "ready" });
      rerender(
        <CardFrame card={card} side="question" theme="dark" platform="mac" autoplay={false} />,
      );
      rerender(
        <CardFrame card={card} side="answer" theme="dark" platform="mac" autoplay={false} />,
      );
      expect(renders(sent)).toHaveLength(3);
      const known = "html css side ord theme platform fontScale avTags autoplay mediaBase seq";
      for (const p of renders(sent))
        expect(
          Object.keys(p)
            .filter((k) => k !== "colors" && k !== "lookOnly")
            .sort(),
        ).toEqual(known.split(" ").sort());
      expect(renders(sent).at(-1)?.html).toBe(card.answerHtml);
      agent.mockRestore();
    });

    it("focusTypeBox moves focus to the frame, then asks it to focus the box", () => {
      const handle = createRef<CardFrameHandle>();
      const { iframe, sent, fromFrame } = mount({ ref: handle });
      fromFrame({ v: 1, type: "ready" });
      act(() => handle.current?.focusTypeBox());
      expect(document.activeElement).toBe(iframe);
      expect(sent).toHaveBeenLastCalledWith({ v: 1, type: "focus" }, "*");
    });

    describe("a refused focus (TYPE-FOCUS)", () => {
      const refused = { v: 1, type: "focusRefused" };
      const typed = { ...card, questionHtml: '<div>Q</div><input id="typeans">' };
      const start = (shown = typed) => {
        const handle = createRef<CardFrameHandle>();
        const askUserGesture = vi.fn(() => Promise.resolve());
        const t = mount({ ref: handle, askUserGesture, card: shown, cardId: 1 });
        t.fromFrame({ v: 1, type: "ready" });
        const asks = () =>
          t.sent.mock.calls.filter(([m]) => (m as { type: string }).type === "focus").length;
        return {
          ...t,
          askUserGesture,
          asks,
          focusBox: () => {
            act(() => handle.current?.focusTypeBox());
          },
        };
      };
      const gesture = () => window.dispatchEvent(new Event(USER_GESTURE_EVENT));

      it("is asked for once more, inside the user gesture", () => {
        const t = start();
        t.focusBox();
        t.fromFrame(refused);
        expect(t.askUserGesture).toHaveBeenCalledOnce();
        expect(t.asks()).toBe(1);
        gesture();
        expect(t.asks()).toBe(2);
        expect(t.askUserGesture).toHaveBeenCalledWith();
      });

      it("at most once per card, however often the app or the card asks", () => {
        const t = start();
        for (let i = 0; i < 3; i++) {
          t.focusBox();
          t.fromFrame(refused);
          t.fromFrame(refused);
          gesture();
        }
        expect(t.askUserGesture).toHaveBeenCalledOnce();
      });

      it("never for a card without a type-in box", () => {
        const t = start(card);
        t.focusBox();
        t.fromFrame(refused);
        expect(t.askUserGesture).not.toHaveBeenCalled();
      });

      it("not while the window has no focus, neither to ask nor when the answer comes", () => {
        const t = start();
        const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
        t.focusBox();
        t.fromFrame(refused);
        expect(t.askUserGesture).not.toHaveBeenCalled();
        hasFocus.mockReturnValue(true);
        t.focusBox();
        t.fromFrame(refused);
        expect(t.askUserGesture).toHaveBeenCalledOnce();
        const asks = t.asks();
        hasFocus.mockReturnValue(false);
        gesture();
        expect(t.asks()).toBe(asks);
        hasFocus.mockRestore();
      });

      it.each(["a focus event", "none, as when it lands in the frame"])(
        "refused while the window had no focus, it is asked for once the user is back (%s)",
        (how) => {
          vi.useFakeTimers();
          const t = start();
          const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
          t.focusBox();
          t.fromFrame(refused);
          t.fromFrame(refused);
          vi.advanceTimersByTime(5000);
          expect(t.askUserGesture).not.toHaveBeenCalled();
          hasFocus.mockReturnValue(true);
          const back = () => {
            if (how === "a focus event") window.dispatchEvent(new Event("focus"));
            else vi.advanceTimersByTime(300);
          };
          back();
          expect(t.askUserGesture).toHaveBeenCalledOnce();
          gesture();
          expect(t.asks()).toBe(2);
          back();
          expect(t.askUserGesture).toHaveBeenCalledOnce();
          hasFocus.mockRestore();
          vi.useRealTimers();
        },
      );

      it.each(["shows its answer", "has left"])("but not if the card %s by then", (how) => {
        const t = start();
        const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
        t.focusBox();
        t.fromFrame(refused);
        if (how === "has left") t.unmount();
        else
          t.rerender(
            <CardFrame card={typed} cardId={1} side="answer" theme="light" platform="mac" />,
          );
        hasFocus.mockReturnValue(true);
        window.dispatchEvent(new Event("focus"));
        expect(t.askUserGesture).not.toHaveBeenCalled();
        hasFocus.mockRestore();
      });

      it("a card's script can't ask for it by itself", () => {
        const t = start();
        t.fromFrame(refused);
        expect(t.askUserGesture).not.toHaveBeenCalled();
      });

      it("the focus stays where the user has gone meanwhile", () => {
        const t = start();
        const field = document.createElement("input");
        document.body.append(field);
        t.focusBox();
        t.fromFrame(refused);
        field.focus();
        gesture();
        expect(t.asks()).toBe(1);
        expect(document.activeElement).toBe(field);
        field.remove();
      });
    });
  });

  it("speaks {{tts}} on the host and answers ttsDone to the frame (P12.05)", () => {
    let finish: ((o: "spoken") => void) | undefined;
    const speak = vi.fn<TtsEngine["speak"]>((_req, done) => {
      finish = done;
    });
    const stop = vi.fn<TtsEngine["stop"]>();
    const tts: TtsEngine = { speak, stop };
    const onAudio = vi.fn();
    const { sent, fromFrame, unmount } = mount({ tts, onAudio });
    fromFrame({ v: 1, type: "ready" });
    fromFrame({
      v: 1,
      type: "audio:tts",
      index: 0,
      text: "hola",
      lang: "es_ES",
      voices: ["Monica"],
      speed: 0.9,
    });
    expect(speak).toHaveBeenCalledWith(
      { text: "hola", lang: "es_ES", voices: ["Monica"], speed: 0.9 },
      expect.any(Function),
    );
    expect(onAudio).toHaveBeenCalledWith(expect.objectContaining({ type: "audio:tts" }));
    expect(sent).not.toHaveBeenCalledWith({ v: 1, type: "audio:ttsDone" }, "*");
    act(() => {
      finish?.("spoken");
    });
    expect(sent).toHaveBeenLastCalledWith({ v: 1, type: "audio:ttsDone" }, "*");
    unmount();
    expect(stop).toHaveBeenCalled();
  });

  describe("sounds the frame hands over (SOUND-UBUNTU)", () => {
    const players: { url: string; onended?: () => void; pause: () => void }[] = [];
    const read = vi.fn<MockCommandHandlers["renderCardSound"]>();
    const made = vi.fn<(sound: Blob) => string>(() => "blob:sound");
    const system = (name: string) =>
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(`Mozilla/5.0 (${name})`);
    beforeEach(() => {
      players.length = 0;
      read.mockReset();
      read.mockReturnValue(new Uint8Array([1, 2, 3]).buffer);
      system("X11; Linux x86_64");
      mockCommands({ ...buildMockHandlers("typical").handlers, renderCardSound: read });
      vi.stubGlobal(
        "Audio",
        class {
          pause = vi.fn();
          constructor(readonly url: string) {
            players.push(this);
          }
          play = () => Promise.resolve();
        },
      );
      made.mockClear();
      URL.createObjectURL = made;
      URL.revokeObjectURL = vi.fn();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      clearMocks();
    });
    const ask = (id: number, filename: string) => ({ v: 1, type: "audio:host", id, filename });
    const playing = (n: number) =>
      waitFor(() => {
        expect(players).toHaveLength(n);
      });

    it("plays the file in the page and answers only whether it played", async () => {
      const { sent, fromFrame } = mount({ platform: "linux" });
      fromFrame({ v: 1, type: "ready" });
      fromFrame(ask(4, "a.mp3"));
      // At once, so the frame doesn't give up on a long sound.
      expect(sent).toHaveBeenLastCalledWith({ v: 1, type: "audio:hostHeard", id: 4 }, "*");
      await playing(1);
      expect(read).toHaveBeenCalledWith({ filename: "a.mp3" });
      expect(players[0]?.url).toBe("blob:sound");
      expect(made.mock.calls[0]?.[0].size).toBe(3);
      players[0]?.onended?.();
      expect(sent).toHaveBeenLastCalledWith(
        { v: 1, type: "audio:hostDone", id: 4, played: true },
        "*",
      );
    });

    it("reads and plays nothing for a card that is not on stage", async () => {
      const { sent, fromFrame } = mount({ platform: "linux", onStage: false });
      fromFrame({ v: 1, type: "ready" });
      const before = sent.mock.calls.length;
      fromFrame(ask(1, "a.mp3"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(read).not.toHaveBeenCalled();
      expect(sent.mock.calls).toHaveLength(before);
    });

    it("says so when there is no such sound", async () => {
      read.mockImplementation(() => {
        throw new Error("gone");
      });
      const { sent, fromFrame } = mount({ platform: "linux" });
      fromFrame({ v: 1, type: "ready" });
      fromFrame(ask(1, "gone.mp3"));
      await waitFor(() => {
        expect(sent).toHaveBeenLastCalledWith(
          { v: 1, type: "audio:hostDone", id: 1, played: false },
          "*",
        );
      });
    });

    it("stops with the frame's word, a new card and the end of the page", async () => {
      const { fromFrame, rerender, unmount } = mount({ platform: "linux" });
      fromFrame({ v: 1, type: "ready" });
      const next = async (n: number) => {
        fromFrame(ask(n, "a.mp3"));
        await playing(n);
        expect(players[n - 1]?.pause).not.toHaveBeenCalled();
      };
      await next(1);
      fromFrame({ v: 1, type: "audio:hostStop" });
      expect(players[0]?.pause).toHaveBeenCalled();
      await next(2);
      rerender(<CardFrame card={card} side="answer" theme="light" platform="linux" />);
      expect(players[1]?.pause).toHaveBeenCalled();
      await next(3);
      unmount();
      expect(players[2]?.pause).toHaveBeenCalled();
    });

    it("a card that asks a hundred times makes the page read two files at most", async () => {
      const { fromFrame } = mount({ platform: "linux" });
      fromFrame({ v: 1, type: "ready" });
      for (let id = 1; id <= 100; id += 1) fromFrame(ask(id, `${String(id)}.mp3`));
      await playing(1);
      expect(read.mock.calls.length).toBeLessThanOrEqual(2);
      expect(read).toHaveBeenLastCalledWith({ filename: "100.mp3" });
    });

    it("a card that never stops asking gets one file at a time, with a pause between two", async () => {
      vi.useFakeTimers();
      let now = 0;
      let most = 0;
      read.mockImplementation(async () => {
        most = Math.max(most, (now += 1));
        await new Promise((resolve) => setTimeout(resolve, 50));
        now -= 1;
        return new ArrayBuffer(8);
      });
      const { fromFrame } = mount({ platform: "linux" });
      fromFrame({ v: 1, type: "ready" });
      for (let id = 1; id <= 350; id += 1) {
        fromFrame(ask(id, "big.wav"));
        await vi.advanceTimersByTimeAsync(10);
      }
      // 3.5 s of asking, each read taking 50 ms and then 300 ms of rest.
      expect(read.mock.calls.length).toBeGreaterThan(5);
      expect(read.mock.calls.length).toBeLessThanOrEqual(11);
      expect(most).toBe(1);
    });

    it.each(["Windows NT 10.0; Win64; x64", "Macintosh; Intel Mac OS X 10_15_7"])(
      "is never obeyed on %s, whatever the platform the card is drawn for",
      async (name) => {
        system(name);
        const { sent, fromFrame } = mount({ platform: "linux" });
        fromFrame({ v: 1, type: "ready" });
        expect((sent.mock.calls.at(-1)?.[0] as { payload: object }).payload).not.toHaveProperty(
          "hostPlays",
        );
        fromFrame(ask(1, "a.mp3"));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(read).not.toHaveBeenCalled();
      },
    );

    it("on Linux the frame is told that it may ask, whatever the platform the card is drawn for", () => {
      const { sent, fromFrame } = mount({ platform: "mac" });
      fromFrame({ v: 1, type: "ready" });
      expect(sent.mock.calls.at(-1)?.[0]).toMatchObject({ payload: { hostPlays: true } });
    });

    it("answers for a name as long as the frame takes, so the next sound gets its turn", async () => {
      const { sent, fromFrame } = mount({ platform: "linux" });
      read.mockImplementation(() => {
        throw new Error("gone");
      });
      fromFrame({ v: 1, type: "ready" });
      fromFrame(ask(1, "x".repeat(4096)));
      await waitFor(() => {
        expect(sent).toHaveBeenLastCalledWith(
          { v: 1, type: "audio:hostDone", id: 1, played: false },
          "*",
        );
      });
    });

    it("the same card with other text and the same audio leaves the sound playing", async () => {
      const { fromFrame, rerender } = mount({ platform: "linux", cardId: 7 });
      fromFrame({ v: 1, type: "ready" });
      fromFrame(ask(1, "q.mp3"));
      await playing(1);
      const show = (c: RenderedCard, cardId: number) => {
        rerender(
          <CardFrame card={c} cardId={cardId} side="question" theme="light" platform="linux" />,
        );
      };
      const edited = { ...card, questionHtml: "<div>edited</div>" };
      show(edited, 7);
      expect(players[0]?.pause).not.toHaveBeenCalled();
      show({ ...card, questionHtml: "<div>another card</div>" }, 8);
      expect(players[0]?.pause).toHaveBeenCalled();
    });
  });

  it("leaves speech to the caller with tts={null}", () => {
    const { sent, fromFrame } = mount({ tts: null });
    fromFrame({ v: 1, type: "ready" });
    fromFrame({
      v: 1,
      type: "audio:tts",
      index: 0,
      text: "a",
      lang: "en",
      voices: [],
      speed: null,
    });
    expect(sent).not.toHaveBeenCalledWith({ v: 1, type: "audio:ttsDone" }, "*");
  });

  it("maps bindings AvTags to frame tags", () => {
    expect(
      toFrameAvTags([
        { sound: { filename: "a.mp3" } },
        { tts: { text: "hi", lang: "en_US", voices: ["x"], speed: 1 } },
      ]),
    ).toEqual([
      { kind: "sound", filename: "a.mp3" },
      { kind: "tts", text: "hi", lang: "en_US", voices: ["x"], speed: 1 },
    ]);
  });

  describe("key channel (F4: scripted messages cannot reveal)", () => {
    const key = {
      key: " ",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
    };
    interface FakePort {
      onmessage: ((e: { data: unknown }) => void) | null;
      close: () => void;
    }
    /** A `ready` message that transfers the frame's private key port. */
    const readyWithPort = (iframe: HTMLIFrameElement): FakePort => {
      const port: FakePort = { onmessage: null, close: () => undefined };
      const ev = new MessageEvent("message", {
        data: { v: 1, type: "ready" },
        source: iframe.contentWindow,
      });
      Object.defineProperty(ev, "ports", { value: [port] });
      act(() => {
        window.dispatchEvent(ev);
      });
      return port;
    };

    it("ignores a key message posted on the window (forgeable by card JS)", () => {
      const onKey = vi.fn();
      const onAudio = vi.fn();
      const { fromFrame } = mount({ onKey, onAudio });
      fromFrame({ v: 1, type: "key", ...key });
      expect(onKey).not.toHaveBeenCalled();
      expect(onAudio).not.toHaveBeenCalled();
    });

    it("surfaces keys from the private port, not onAudio (P11.04)", () => {
      const onKey = vi.fn();
      const onAudio = vi.fn();
      const { iframe } = mount({ onKey, onAudio });
      const port = readyWithPort(iframe);
      act(() => port.onmessage?.({ data: { v: 1, type: "key", ...key } }));
      expect(onKey).toHaveBeenCalledWith({ v: 1, type: "key", ...key });
      expect(onAudio).not.toHaveBeenCalled();
    });

    it("accepts only validated key and link messages on the port", () => {
      const onKey = vi.fn();
      const onLinkOpen = vi.fn();
      const { iframe } = mount({ onKey, onLinkOpen });
      const port = readyWithPort(iframe);
      const send = (data: object) => {
        act(() => port.onmessage?.({ data: { v: 1, ...data } }));
      };
      send({ type: "link:open", url: "javascript:alert(1)" });
      send({ type: "link:open", url: "file:///etc/passwd" });
      send({ type: "key", key: 1 });
      expect(onKey).not.toHaveBeenCalled();
      expect(onLinkOpen).not.toHaveBeenCalled();
      send({ type: "link:open", url: "https://x.test" });
      expect(onLinkOpen).toHaveBeenCalledExactlyOnceWith("https://x.test");
    });

    it("a second ready means the frame reloaded itself: it is blanked and ignored (key port fail-closed)", () => {
      const onKey = vi.fn();
      const onAudio = vi.fn();
      const onLinkOpen = vi.fn();
      const { iframe, fromFrame, container } = mount({ onKey, onAudio, onLinkOpen });
      const first = readyWithPort(iframe);
      fromFrame({ v: 1, type: "drawn", seq: 1, height: 20, answerTop: null });
      expect(iframe).toHaveAttribute("data-ready", "true");
      const forged = readyWithPort(iframe);
      // The forged port is never adopted and the first one is closed: no key can arrive.
      expect(forged.onmessage).toBeNull();
      act(() => first.onmessage?.({ data: { v: 1, type: "key", ...key } }));
      expect(onKey).not.toHaveBeenCalled();
      // The compromised element is replaced by a blank frame; nothing it sent is acted on.
      const blank = container.querySelector("iframe");
      expect(blank).not.toBe(iframe);
      expect(blank).toHaveAttribute("src", "about:blank");
      expect(blank).toHaveAttribute("data-ready", "false");
      fromFrame({ v: 1, type: "link:open", url: "https://x.test" });
      fromFrame({ v: 1, type: "audio:replay" });
      expect(onLinkOpen).not.toHaveBeenCalled();
      expect(onAudio).not.toHaveBeenCalled();
    });

    it("loads a fresh frame (new key port) when the next card arrives after a compromise", () => {
      const onKey = vi.fn();
      const { iframe, container, rerender } = mount({ onKey });
      readyWithPort(iframe);
      readyWithPort(iframe);
      expect(container.querySelector("iframe")).toHaveAttribute("src", "about:blank");
      rerender(
        <CardFrame card={{ ...card }} side="question" theme="light" platform="mac" onKey={onKey} />,
      );
      const fresh = container.querySelector<HTMLIFrameElement>("iframe");
      if (!fresh) throw new Error("no frame");
      expect(fresh).not.toBe(iframe);
      expect(fresh).toHaveAttribute("src", cardFrameUrl());
      const port = readyWithPort(fresh);
      act(() => port.onmessage?.({ data: { v: 1, type: "key", ...key } }));
      expect(onKey).toHaveBeenCalledTimes(1);
    });
  });
});

// The core writes the type-in box centred, in its field's font and size (TYPED-PARITY; its
// typed_answer_tests.rs). The payload adds nothing, and reads no deck's HTML with a pattern (G1).
describe("buildRenderPayload: a card's own HTML", () => {
  const opts = {
    theme: "light",
    platform: "mac",
    fontScale: 1,
    autoplay: true,
    mediaBase: "/media/",
    seq: 1,
  } as const;

  it("goes out as the core wrote it", () => {
    const questionHtml =
      'Dog?<center><input type="text" id="typeans" style="font-size: 20px;"></center>';
    const answerHtml =
      '<code id="typeans" data-expected="x" data-font="Arial" data-size="28"></code>';
    const typed = { ...card, questionHtml, answerHtml };
    expect(buildRenderPayload(typed, "question", opts).html).toBe(questionHtml);
    expect(buildRenderPayload(typed, "answer", opts).html).toBe(answerHtml);
  });

  it("a hostile 1 MB answer costs next to nothing, on either side", () => {
    const part = '<code id="typeans" data-font="';
    const hostile = { ...card, answerHtml: part.repeat(Math.ceil(1_000_000 / part.length)) };
    const from = performance.now();
    buildRenderPayload(hostile, "question", opts);
    buildRenderPayload(hostile, "answer", opts);
    expect(performance.now() - from).toBeLessThan(250);
  });
});

describe("buildRenderPayload: empty cards (RENDER-EMPTY-FRONT-MSG, Anki template.rs:623-647)", () => {
  const opts = {
    theme: "light" as const,
    platform: "mac" as const,
    fontScale: 1,
    autoplay: false,
    mediaBase: "/media/",
    seq: 1,
  };
  afterEach(() => {
    messageOverride.key = "";
    messageOverride.text = "";
  });

  it("adds the empty-front message after the question and as the whole answer", () => {
    const empty: RenderedCard = {
      ...card,
      questionHtml: "<div class=q></div>",
      answerHtml: "",
      empty: "emptyFront",
    };
    const q = buildRenderPayload(empty, "question", opts).html;
    const a = buildRenderPayload(empty, "answer", opts).html;
    expect(q.startsWith("<div class=q></div>")).toBe(true);
    for (const html of [q, a]) {
      expect(html).toContain("The front of this card is blank.");
      expect(html).toContain("Edit the note, or delete blank cards with Empty Cards.");
      expect(html).toContain('class="empty-card"');
      expect(html).not.toContain("<a ");
    }
    expect(a.startsWith('<div class="empty-card"')).toBe(true);
  });

  it("names the missing cloze number", () => {
    const html = buildRenderPayload(
      { ...card, answerHtml: "", empty: { missingCloze: { number: 3 } } },
      "answer",
      opts,
    ).html;
    expect(html).toContain("This card has no cloze 3.");
    expect(html).toContain("Edit the note, or delete blank cards with Empty Cards.");
    expect(html).not.toContain("The front of this card is blank.");
  });

  it("escapes the localised text", () => {
    messageOverride.key = "study.emptyCard.hint";
    messageOverride.text = `<img src=x onerror="alert(1)"> & co`;
    const html = buildRenderPayload({ ...card, empty: "emptyFront" }, "question", opts).html;
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; co");
    expect(html).not.toContain("<img");
  });

  it("adds nothing when the card is not empty", () => {
    expect(buildRenderPayload(card, "question", opts).html).toBe(card.questionHtml);
    expect(buildRenderPayload(card, "answer", opts).html).toBe(card.answerHtml);
    expect(buildRenderPayload({ ...card, empty: null }, "answer", opts).html).toBe(card.answerHtml);
  });
});

describe("buildRenderPayload: formulas (MATHJAX)", () => {
  const opts = {
    theme: "light",
    platform: "linux",
    fontScale: 1,
    autoplay: false,
    mediaBase: "/media/",
    seq: 1,
  } as const;
  const math = { ...card, answerHtml: "\\(x\\)" };

  it("announces a formula on the answer while the question shows, and only then", () => {
    expect(buildRenderPayload(math, "question", opts).mathAhead).toBe(true);
    expect(buildRenderPayload(math, "answer", opts)).not.toHaveProperty("mathAhead");
    expect(buildRenderPayload(card, "question", opts)).not.toHaveProperty("mathAhead");
  });
});

describe("app colours (STUDY-CARD-THEME)", () => {
  const TOKENS = {
    "--label": "fg",
    "--bg-content": "bg",
    "--label-2": "muted",
    "--separator": "hairline",
    "--accent-text": "accent",
  } as const;
  type Palette = Record<(typeof TOKENS)[keyof typeof TOKENS], string>;
  const dark: Palette = {
    fg: "rgba(255, 255, 255, 0.92)",
    bg: "#1d1d1f",
    muted: "rgba(235, 235, 245, 0.76)",
    hairline: "rgba(84, 84, 88, 0.55)",
    accent: "#0a84ff",
  };
  const light: Palette = {
    fg: "rgba(0, 0, 0, 0.88)",
    bg: "#ffffff",
    muted: "rgba(60, 60, 67, 0.84)",
    hairline: "rgba(60, 60, 67, 0.14)",
    accent: "#0066cc",
  };
  /** Stands in for tokens.css + the theme classes ThemeProvider writes on <html>. */
  const paint = (p: Palette) => {
    for (const [token, key] of Object.entries(TOKENS))
      document.documentElement.style.setProperty(token, ` ${p[key]} `);
  };
  afterEach(() => {
    for (const token of Object.keys(TOKENS)) document.documentElement.style.removeProperty(token);
  });
  const lastColors = (sent: { mock: { calls: unknown[][] } }) =>
    sent.mock.calls
      .map((c) => c[0] as { type: string; payload?: { colors?: Palette } })
      .filter((m) => m.type === "render")
      .at(-1)?.payload?.colors;

  it("sends the app's colours, trimmed, and new ones after a theme change (dark → light)", () => {
    paint(dark);
    const { sent, fromFrame, rerender } = mount({ theme: "dark" });
    fromFrame({ v: 1, type: "ready" });
    expect(lastColors(sent)).toEqual(dark);
    paint(light);
    rerender(<CardFrame card={card} side="question" theme="light" platform="mac" />);
    expect(lastColors(sent)).toEqual(light);
  });

  it("re-renders with new colours when the accent changes under ThemeProvider", () => {
    paint(light);
    let setAccent: (accent: "green") => void = () => undefined;
    function Harness() {
      const { setPreferences } = useAppearance();
      setAccent = (accent) => {
        setPreferences({ accent });
      };
      return <CardFrame card={card} side="question" theme="light" platform="mac" />;
    }
    const { container } = render(
      <ThemeProvider
        storage={createMemoryAppearanceStorage({ ...DEFAULT_APPEARANCE })}
        source={staticSystem()}
        platform="linux"
        root={null}
      >
        <Harness />
      </ThemeProvider>,
    );
    const win = container.querySelector("iframe")?.contentWindow;
    if (!win) throw new Error("no iframe");
    const sent = vi.spyOn(win, "postMessage");
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { v: 1, type: "ready" }, source: win }),
      );
    });
    expect(lastColors(sent)).toEqual(light);
    const green = { ...light, accent: "#248a3d" };
    paint(green);
    act(() => {
      setAccent("green");
    });
    expect(lastColors(sent)).toEqual(green);
  });

  it("sends no colours when one token is unusable", () => {
    paint({ ...dark, accent: "var(--system-glaukos-text)" });
    const { sent, fromFrame } = mount({ theme: "dark" });
    fromFrame({ v: 1, type: "ready" });
    const msg = sent.mock.calls.at(-1)?.[0] as { payload: object };
    expect("colors" in msg.payload).toBe(false);
  });
});

describe("a look-only re-render keeps the card's audio (STUDY-CARD-THEME)", () => {
  const renders = (sent: { mock: { calls: unknown[][] } }) =>
    sent.mock.calls
      .map((c) => c[0] as { type: string; payload?: { autoplay: boolean; lookOnly?: boolean } })
      .filter((m) => m.type === "render");

  it("dark → light on the same card sends autoplay false and leaves speech alone", () => {
    const stop = vi.fn<TtsEngine["stop"]>();
    const tts: TtsEngine = { speak: vi.fn<TtsEngine["speak"]>(), stop };
    const { sent, fromFrame, rerender } = mount({ theme: "dark", tts });
    fromFrame({ v: 1, type: "ready" });
    expect(renders(sent).at(-1)?.payload?.autoplay).toBe(true);
    stop.mockClear();
    rerender(<CardFrame card={card} side="question" theme="light" platform="mac" tts={tts} />);
    expect(renders(sent)).toHaveLength(2);
    expect(renders(sent).at(-1)?.payload?.autoplay).toBe(false);
    expect(renders(sent).at(-1)?.payload?.lookOnly).toBe(true);
    expect(renders(sent)[0]?.payload?.lookOnly).toBeUndefined();
    expect(stop).not.toHaveBeenCalled();
  });

  it("an edited card plays again only when its audio on this side changed", () => {
    const { sent, fromFrame, rerender } = mount({ cardId: 1, theme: "dark" });
    fromFrame({ v: 1, type: "ready" });
    const plays = () => renders(sent).at(-1)?.payload?.autoplay;
    expect(plays()).toBe(true);
    const base = { side: "question", platform: "mac", theme: "dark", cardId: 1 } as const;
    const edited = { ...card, questionHtml: "<div>Edited</div>" };
    rerender(<CardFrame card={edited} {...base} />);
    expect(renders(sent)).toHaveLength(2);
    expect(plays()).toBe(false);
    const heard = { ...edited, questionAvTags: [{ sound: { filename: "new.mp3" } }] };
    rerender(<CardFrame card={heard} {...base} />);
    expect(plays()).toBe(true);
    // The answer side has not been heard yet.
    rerender(<CardFrame card={heard} {...base} side="answer" />);
    expect(plays()).toBe(true);
  });

  it("zoom and an edit leave the audio that is playing alone; new audio stops it", () => {
    const stop = vi.fn<TtsEngine["stop"]>();
    const tts: TtsEngine = { speak: vi.fn<TtsEngine["speak"]>(), stop };
    const { sent, fromFrame, rerender } = mount({ cardId: 1, theme: "dark", tts });
    fromFrame({ v: 1, type: "ready" });
    stop.mockClear();
    const base = { side: "question", platform: "mac", theme: "dark", cardId: 1, tts } as const;
    const last = () => renders(sent).at(-1)?.payload;
    rerender(<CardFrame card={card} {...base} fontScale={1.5} />);
    expect(last()).toMatchObject({ keepAudio: true, autoplay: false });
    const edited = { ...card, questionHtml: "<div>Edited</div>" };
    rerender(<CardFrame card={edited} {...base} fontScale={1.5} />);
    expect(last()).toMatchObject({ keepAudio: true, autoplay: false });
    expect(stop).not.toHaveBeenCalled();
    const heard = { ...edited, questionAvTags: [{ sound: { filename: "new.mp3" } }] };
    rerender(<CardFrame card={heard} {...base} fontScale={1.5} />);
    expect(last()).toMatchObject({ autoplay: true });
    expect(last()).not.toHaveProperty("keepAudio");
    expect(stop).toHaveBeenCalled();
  });

  it("a card that leaves (autoplay turned off) keeps no audio, nor any that is still to come", () => {
    const { sent, fromFrame, rerender } = mount({ cardId: 1, theme: "dark" });
    fromFrame({ v: 1, type: "ready" });
    const base = { side: "question", platform: "mac", theme: "dark", cardId: 1 } as const;
    rerender(<CardFrame card={card} {...base} autoplay={false} />);
    expect(renders(sent)).toHaveLength(2);
    expect(renders(sent).at(-1)?.payload).toMatchObject({ autoplay: false });
    expect(renders(sent).at(-1)?.payload).not.toHaveProperty("keepAudio");
    // Off and still off: what the user replays by hand goes on.
    rerender(<CardFrame card={card} {...base} autoplay={false} fontScale={1.5} />);
    expect(renders(sent).at(-1)?.payload).toMatchObject({ keepAudio: true });
  });

  it("a card loaded silently ahead plays when it comes up", () => {
    const { sent, fromFrame, rerender } = mount({ cardId: 1, theme: "dark", autoplay: false });
    fromFrame({ v: 1, type: "ready" });
    rerender(<CardFrame card={card} cardId={1} side="question" theme="dark" platform="mac" />);
    expect(renders(sent).at(-1)?.payload?.autoplay).toBe(true);
  });

  it("a new card after a look change autoplays and stops the old speech", () => {
    const stop = vi.fn<TtsEngine["stop"]>();
    const tts: TtsEngine = { speak: vi.fn<TtsEngine["speak"]>(), stop };
    const { sent, fromFrame, rerender } = mount({ theme: "dark", tts });
    fromFrame({ v: 1, type: "ready" });
    rerender(<CardFrame card={card} side="question" theme="light" platform="mac" tts={tts} />);
    stop.mockClear();
    const next = { ...card, questionHtml: "<div>Next</div>" };
    rerender(<CardFrame card={next} side="question" theme="light" platform="mac" tts={tts} />);
    expect(renders(sent).at(-1)?.payload?.autoplay).toBe(true);
    expect(renders(sent).at(-1)?.payload?.lookOnly).toBeUndefined();
    expect(stop).toHaveBeenCalled();
    rerender(<CardFrame card={next} side="answer" theme="light" platform="mac" tts={tts} />);
    expect(renders(sent).at(-1)?.payload?.autoplay).toBe(true);
  });
});
