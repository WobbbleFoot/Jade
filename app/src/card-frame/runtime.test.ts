// ANALYSIS §14 card rendering environment; ARCHITECTURE §6 steps 2–3.
import type { AudioBackend } from "./audio-queue";
import type * as Native from "./native";
import frameHtml from "./frame.html?raw";
import { AudioQueue } from "./audio-queue";
import { type FrameToHost, MAX_TYPED, parseFrameMessage, type RenderPayload } from "./protocol";
import { classesFor, createFrameRuntime, defaultFontFamily, withReplayButtons } from "./runtime";

/** While true the browser gives no element the focus (WebKit, with no user's act in this frame). */
const browser = vi.hoisted(() => ({ refusesFocus: false }));
vi.mock("./native", async (original) => {
  const native = await original<typeof Native>();
  return {
    ...native,
    focusElement: (...args: Parameters<typeof native.focusElement>) =>
      browser.refusesFocus ? undefined : native.focusElement(...args),
  };
});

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

/**
 * A runtime listens for as long as its document lives, and here every test shares one document:
 * without this, earlier runtimes, a test's own first one included, answer the keys too.
 */
let added: (() => void)[] = [];
const dropListeners = () => {
  for (const drop of added) drop();
  added = [];
};
beforeEach(() => {
  const spies = [document, window].map((target) => {
    const add = target.addEventListener.bind(target);
    return vi.spyOn(target, "addEventListener").mockImplementation(((
      type: string,
      fn: EventListener,
      options?: boolean,
    ) => {
      add(type, fn, options);
      added.push(() => {
        target.removeEventListener(type, fn, options);
      });
    }) as typeof add);
  });
  const later = window.setTimeout.bind(window);
  const timers: number[] = [];
  const timer = vi.spyOn(window, "setTimeout").mockImplementation(((
    ...args: Parameters<typeof later>
  ) => {
    const id = later(...args);
    timers.push(id);
    return id;
  }) as typeof window.setTimeout);
  return () => {
    dropListeners();
    for (const spy of spies) spy.mockRestore();
    timer.mockRestore();
    // A reveal's last timer would run after the test page is gone.
    for (const id of timers) window.clearTimeout(id);
  };
});

function setup() {
  dropListeners();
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
    expect(classesFor(base)).toBe("card card2 mac isMac");
    expect(classesFor({ ...base, ord: 0, theme: "dark", platform: "win" })).toBe(
      "card card1 win isWin nightMode night_mode",
    );
    expect(classesFor({ ...base, ord: 0, platform: "linux" })).toBe("card card1 linux isLin");
    expect(classesFor({ ...base, ord: 0, platform: "ios" })).toBe("card card1 ios");
  });
});

// CARD-FRAME-DEFAULT-FONT: the reference's standard_css sets `html { font-family }` per platform before the
// note's CSS (qt/aqt/webview.py:644-675, :688-695; stdHtml :722-725).
describe("default font (CARD-FRAME-DEFAULT-FONT)", () => {
  it("picks a family per platform", () => {
    expect(defaultFontFamily("win")).toBe('"Segoe UI", sans-serif');
    expect(defaultFontFamily("mac")).toBe("Helvetica, sans-serif");
    expect(defaultFontFamily("linux")).toBe("system-ui, sans-serif");
    expect(defaultFontFamily("ios")).toBe("system-ui, sans-serif");
    expect(defaultFontFamily("android")).toBe("system-ui, sans-serif");
  });

  it("writes it into #jade-default-font, before the note css", () => {
    const { render } = setup();
    render({ platform: "win" });
    const def = document.getElementById("jade-default-font");
    const note = document.getElementById("jade-notetype-css");
    expect(def?.textContent).toContain("Segoe UI");
    expect(def?.compareDocumentPosition(note as Node) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("lets the note's own font-family come after the default", () => {
    const { render } = setup();
    render({ platform: "win", css: ".card{font-family:serif}" });
    const sheets = [...document.head.querySelectorAll("style")].map((s) => s.id);
    expect(sheets.indexOf("jade-default-font")).toBeGreaterThanOrEqual(0);
    expect(sheets.indexOf("jade-default-font")).toBeLessThan(sheets.indexOf("jade-notetype-css"));
    expect(document.getElementById("jade-notetype-css")?.textContent).toBe(
      ".card{font-family:serif}",
    );
    expect(document.documentElement.style.fontFamily).toBe("");
  });

  it("rewrites it when the platform changes", () => {
    const { render } = setup();
    render({ platform: "win" });
    render({ platform: "mac" });
    const t = document.getElementById("jade-default-font")?.textContent ?? "";
    expect(t).toContain("Helvetica");
    expect(t).not.toContain("Segoe");
  });
});

describe("frame runtime", () => {
  it("renders html and notetype css, then reports it drawn with its size", () => {
    const { posted, render, qa } = setup();
    render({ theme: "dark" });
    expect(qa()?.innerHTML).toBe("<p>Front</p>");
    expect(document.body.className).toBe("card card2 mac isMac nightMode night_mode");
    expect(document.getElementById("jade-notetype-css")?.textContent).toBe(base.css);
    expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 1, answerTop: null });
  });

  // CARD-QA-CLASS: as the reference reviewer, `.card` is on <body> only and #qa is a bare
  // `<div id="qa" dir="auto">` (anki-ref qt/aqt/reviewer.py:338, :393-397; ts/reviewer/index.ts:238-241),
  // so a note's `.card` padding and max-width apply once, not twice.
  it("puts .card on body only and leaves #qa a bare dir=auto div (CARD-QA-CLASS)", () => {
    const { render, qa } = setup();
    render({ theme: "dark" });
    expect(qa()?.className).toBe("");
    expect(qa()?.getAttribute("dir")).toBe("auto");
    expect(document.body.className).toBe("card card2 mac isMac nightMode night_mode");
    expect(Array.from(document.querySelectorAll(".card"))).toEqual([document.body]);
    render({ theme: "light", ord: 0, seq: 2 });
    expect(qa()?.className).toBe("");
    expect(document.body.className).toBe("card card1 mac isMac");
  });

  it("applies a note's .card padding once, on body (CARD-QA-CLASS)", () => {
    const { render, qa } = setup();
    render({ css: ".card { padding: 24px 20px; max-width: 42em; }" });
    expect(getComputedStyle(document.body).paddingTop).toBe("24px");
    const el = qa();
    if (!el) throw new Error("no #qa");
    expect(getComputedStyle(el).paddingTop).not.toBe("24px");
    expect(getComputedStyle(el).maxWidth).not.toBe("42em");
  });

  it("toggles night-mode on <html> with the theme, as the reference webview (CARD-QA-CLASS)", () => {
    const { render } = setup();
    render({ theme: "dark" });
    expect(document.documentElement.classList.contains("night-mode")).toBe(true);
    render({ theme: "light", seq: 2 });
    expect(document.documentElement.classList.contains("night-mode")).toBe(false);
  });

  it("sets the colour scheme so the frame stays transparent in dark mode (P11.04)", () => {
    const { render } = setup();
    render({ theme: "dark" });
    expect(document.documentElement.style.colorScheme).toBe("dark");
    render({ theme: "light" });
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  describe("app colours (STUDY-CARD-THEME)", () => {
    const colors = {
      fg: "rgb(29, 29, 31)",
      bg: "#1d1d1f",
      muted: "rgba(235, 235, 245, 0.76)",
      hairline: "rgba(84, 84, 88, 0.55)",
      accent: "#0a84ff",
    };
    const root = () => document.documentElement.style;
    const VARS = ["fg", "bg", "muted", "hairline", "accent"] as const;
    afterEach(() => {
      for (const k of VARS) root().removeProperty(`--jade-card-${k}`);
    });

    it("sets the five --jade-card vars on <html> and removes them when a render has none", () => {
      const { render } = setup();
      render({ colors });
      for (const k of VARS) expect(root().getPropertyValue(`--jade-card-${k}`)).toBe(colors[k]);
      render({ seq: 2 });
      for (const k of VARS) expect(root().getPropertyValue(`--jade-card-${k}`)).toBe("");
    });

    it("leaves the vars unset when the colours are malicious, and still renders", () => {
      const { render, qa } = setup();
      render({ colors });
      expect(root().getPropertyValue("--jade-card-accent")).toBe(colors.accent);
      render({ colors: { ...colors, accent: "url(//x)" }, seq: 2 });
      for (const k of VARS) expect(root().getPropertyValue(`--jade-card-${k}`)).toBe("");
      expect(qa()?.innerHTML).toBe("<p>Front</p>");
    });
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
    expect(withReplayButtons("a [anki:play:q:0] b")).toContain('data-jade-play="q:0"');
    const { render, audio } = setup();
    render({
      html: "[anki:play:q:0][anki:play:q:1]",
      avTags: [
        { kind: "sound", filename: "one.mp3" },
        { kind: "sound", filename: "two.mp3" },
      ],
    });
    const buttons = document.querySelectorAll<HTMLButtonElement>("button[data-jade-play]");
    expect(buttons).toHaveLength(2);
    expect(buttons[1]?.getAttribute("aria-label")).toBe("Replay audio");
    buttons[1]?.click();
    expect(audio.played).toEqual(["two.mp3"]);
  });

  it("Replay plays the side shown, or the playlist it carries (STUDY-WIRE C1)", () => {
    const { rt, render, audio } = setup();
    render({ side: "answer", avTags: [{ kind: "sound", filename: "a.mp3" }] });
    rt.receive({ v: 1, type: "audio:replay" });
    expect(audio.played).toEqual(["a.mp3"]);
    rt.receive({
      v: 1,
      type: "audio:replay",
      avTags: [
        { kind: "sound", filename: "q.mp3" },
        { kind: "sound", filename: "a.mp3" },
      ],
    });
    audio.finish();
    expect(audio.played).toEqual(["a.mp3", "q.mp3", "a.mp3"]);
  });

  it("draws the replay icon's triangle on a disc, so it shows on a dark card", () => {
    const { render, qa } = setup();
    render({ html: "[anki:play:q:0]" });
    expect(qa()?.querySelector(".replay-button svg > circle + path")).not.toBeNull();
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

  describe("look-only render (STUDY-CARD-THEME): a theme change mid-card", () => {
    const avTags = [
      { kind: "sound", filename: "a.mp3" },
      { kind: "tts", text: "hola", lang: "es_ES", voices: [], speed: null },
      { kind: "sound", filename: "b.mp3" },
    ] as RenderPayload["avTags"];

    it("keeps a playing queue and the TTS handshake, and does not autoplay again", () => {
      const { render, rt, audio, posted } = setup();
      render({ autoplay: true, avTags });
      expect(audio.played).toEqual(["a.mp3"]);
      render({ seq: 2, theme: "dark", autoplay: true, lookOnly: true, avTags });
      expect(audio.played).toEqual(["a.mp3"]);
      expect(document.body.className).toContain("nightMode");
      expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 2 });
      audio.finish();
      expect(posted.at(-1)).toMatchObject({ type: "audio:tts", index: 1 });
      render({ seq: 3, theme: "light", lookOnly: true, avTags });
      rt.receive({ v: 1, type: "audio:ttsDone" });
      expect(audio.played).toEqual(["a.mp3", "b.mp3"]);
    });

    it("asks the host for a file only when the render says so, not by the platform", () => {
      const { render, audio, posted } = setup();
      const asked = () => posted.filter((m) => m.type === "audio:host").length;
      render({ platform: "linux", autoplay: true, avTags });
      audio.fail();
      expect(asked()).toBe(0);
      render({ seq: 2, platform: "win", hostPlays: true, autoplay: true, avTags });
      audio.fail();
      expect(asked()).toBe(1);
    });

    it("zoom or an edit with the same playlist (keepAudio) keeps it playing too", () => {
      const { render, rt, audio } = setup();
      render({ autoplay: true, avTags });
      render({ seq: 2, html: "edited", fontScale: 2, keepAudio: true, avTags });
      expect(audio.played).toEqual(["a.mp3"]);
      audio.finish();
      rt.receive({ v: 1, type: "audio:ttsDone" });
      expect(audio.played).toEqual(["a.mp3", "b.mp3"]);
    });

    it.each(["keepAudio", "lookOnly"] as const)(
      "a card replaced before it was drawn (%s) still plays, once",
      (keep) => {
        const { render, audio } = setup();
        render({ html: '<img src="slow.png">', autoplay: true, avTags });
        expect(audio.played).toEqual([]);
        render({ seq: 2, html: "drawn at once", [keep]: true, avTags });
        expect(audio.played).toEqual(["a.mp3"]);
        render({ seq: 3, html: "again", [keep]: true, avTags });
        expect(audio.played).toEqual(["a.mp3"]);
      },
    );

    it("a card told to be silent before it was drawn never plays", () => {
      const { render, rt, audio } = setup();
      render({ html: '<img src="slow.png">', autoplay: true, avTags });
      rt.receive({ v: 1, type: "audio:stop" });
      render({ seq: 2, html: "drawn at once", keepAudio: true, avTags });
      expect(audio.played).toEqual([]);
    });

    it("a normal render still stops the queue", () => {
      const { render, audio, posted } = setup();
      render({ autoplay: true, avTags });
      render({ seq: 2, theme: "dark", avTags });
      audio.finish();
      expect(audio.played).toEqual(["a.mp3"]);
      expect(posted.some((m) => m.type === "audio:tts")).toBe(false);
    });
  });

  it("forwards safe link clicks to the host and blocks navigation", () => {
    const { render, posted, keys, setTrusted } = setup();
    setTrusted(true);
    render({ html: '<a href="https://example.org/x">x</a><a href="javascript:void 0">y</a>' });
    const [safe, unsafe] = Array.from(document.querySelectorAll("a"));
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    safe?.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    unsafe?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(keys).toEqual([{ v: 1, type: "link:open", url: "https://example.org/x" }]);
    // The window channel is one a card script can post on, so no link ever travels there.
    expect(posted.some((m) => m.type === "link:open")).toBe(false);
  });

  // STUDY-WIRE B: a deck script must not open a page (it could carry the card's text away).
  describe("links open only by the user's own act (STUDY-WIRE B)", () => {
    const html =
      '<a id="one" href="https://one.test/">1</a><a id="two" href="https://two.test/">2</a>';
    const link = (id: string) => document.getElementById(id) as HTMLAnchorElement;
    const byId = (id: string): HTMLElement => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`no #${id}`);
      return el;
    };
    const click = (el: Element) => {
      const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev;
    };
    const key = (el: Element, type: "keydown" | "keypress" | "keyup", init: KeyboardEventInit) => {
      const ev = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
      el.dispatchEvent(ev);
      return ev;
    };
    /** A real Tab from the app onto `el`: the frame gets the focus, then `el`, then the keyup. */
    const tabTo = (el: HTMLElement) => {
      window.dispatchEvent(new FocusEvent("focus"));
      el.focus();
      key(document.activeElement ?? el, "keyup", { key: "Tab" });
    };
    /** A real Tab inside the card: the browser moves the focus once the keydown is over. */
    const tabWithin = (el: HTMLElement) => {
      const down = key(document.activeElement ?? document.body, "keydown", { key: "Tab" });
      if (!down.defaultPrevented) el.focus();
      key(document.activeElement ?? el, "keyup", { key: "Tab" });
    };
    /** The user's ↩ on whatever has the focus, with the click the browser makes of it. */
    const enter = () => {
      const at = document.activeElement ?? document.body;
      if (!key(at, "keydown", { key: "Enter" }).defaultPrevented) click(at);
    };
    function open() {
      const rig = setup();
      rig.render({ html });
      rig.setTrusted(true);
      return { ...rig, urls: () => rig.keys.flatMap((m) => (m.type === "link:open" ? m.url : [])) };
    }

    it("a scripted click opens nothing and does not leave the card", () => {
      const { urls, posted, setTrusted } = open();
      setTrusted(false);
      expect(click(link("one")).defaultPrevented).toBe(true);
      link("one").click();
      expect(urls()).toEqual([]);
      expect(posted.some((m) => m.type === "link:open")).toBe(false);
    });

    // Browsers press a focused button on `keypress` or `keyup`. A frame inside the card can take the
    // keydown and then give the focus away, so this frame never sees one.
    it.each(["keypress", "keyup"] as const)(
      "a click after a %s with no keydown opens nothing",
      (type) => {
        const { urls, setTrusted } = open();
        const opens = (trusted: boolean) => {
          const before = urls().length;
          setTrusted(true);
          link("one").dispatchEvent(new Event("pointerdown", { bubbles: true }));
          setTrusted(trusted);
          key(link("two"), type, { key: "Enter" });
          setTrusted(true);
          click(link("two"));
          return urls().length > before;
        };
        expect(opens(true)).toBe(false);
        // A script's own key event does not take the user's click away.
        expect(opens(false)).toBe(true);
      },
    );

    it("a click the card's own handler cancelled opens nothing", () => {
      const { urls } = open();
      link("one").addEventListener("click", (e) => {
        e.preventDefault();
      });
      click(link("one"));
      expect(urls()).toEqual([]);
    });

    it("↩ on a link the user tabbed to opens it and is not a key for the host", () => {
      const { urls, keys } = open();
      tabTo(link("one"));
      expect(key(link("one"), "keydown", { key: "Enter" }).defaultPrevented).toBe(false);
      click(link("one")); // the browser's own activation
      expect(urls()).toEqual(["https://one.test/"]);
      expect(keys.some((m) => m.type === "key")).toBe(false);
    });

    it("a held ↩ on a link opens it once", () => {
      const { keys } = open();
      tabTo(link("one"));
      expect(key(link("one"), "keydown", { key: "Enter", repeat: true }).defaultPrevented).toBe(
        true,
      );
      expect(keys).toEqual([]);
    });

    it("other keys on a link still reach the host", () => {
      const { keys } = open();
      tabTo(link("one"));
      key(link("one"), "keydown", { key: "3" });
      expect(keys).toEqual([expect.objectContaining({ type: "key", key: "3" })]);
    });

    it("↩ on a link a script focused is an ordinary ↩: the link stays shut", () => {
      const { urls, keys } = open();
      link("two").focus();
      expect(key(link("two"), "keydown", { key: "Enter" }).defaultPrevented).toBe(true);
      expect(keys).toEqual([expect.objectContaining({ type: "key", key: "Enter" })]);
      // Even if the browser fires the click after all.
      click(link("two"));
      expect(urls()).toEqual([]);
    });

    it("a script cannot swap the link under the user's ↩, nor fake the Tab", () => {
      const { urls, setTrusted } = open();
      tabTo(link("one"));
      link("two").focus();
      setTrusted(false);
      key(link("two"), "keyup", { key: "Tab" });
      document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      setTrusted(true);
      key(link("two"), "keydown", { key: "Enter" });
      click(link("two"));
      expect(urls()).toEqual([]);
    });

    it("a card that patches the key getter cannot pass another key off as Tab", () => {
      const { urls } = open();
      const real = Object.getOwnPropertyDescriptor(KeyboardEvent.prototype, "key");
      if (!real) throw new Error("no key getter");
      Object.defineProperty(KeyboardEvent.prototype, "key", { ...real, get: () => "Tab" });
      try {
        link("two").focus();
        key(link("two"), "keyup", { key: "3" });
        key(link("two"), "keydown", { key: "Enter" });
        click(link("two"));
      } finally {
        Object.defineProperty(KeyboardEvent.prototype, "key", real);
      }
      expect(urls()).toEqual([]);
    });

    it("↩ on a link reached with Tab inside the card opens it", () => {
      const { urls, keys } = open();
      tabWithin(link("one"));
      tabWithin(link("two"));
      enter();
      expect(urls()).toEqual(["https://two.test/"]);
      expect(keys.filter((m) => m.type === "key" && m.key === "Enter")).toEqual([]);
    });

    // The script moves the focus during the Tab itself, before its keyup.
    describe.each([
      ["from the app", tabTo],
      ["inside the card", tabWithin],
    ])("a Tab %s", (_from, tab) => {
      it.each(["keydown", "blur", "focusout", "focus", "focusin"])(
        "cannot be stolen by a %s handler that focuses the script's link",
        (type) => {
          const { urls, keys, qa } = open();
          qa()?.insertAdjacentHTML(
            "beforeend",
            "<button id='was'>w</button><button id='b'>b</button>",
          );
          document.getElementById("was")?.focus();
          const steal = (e: Event) => {
            if (e.target !== link("two") && document.activeElement !== link("two"))
              link("two").focus();
          };
          document.addEventListener(type, steal, true);
          try {
            tab(byId("b"));
            link("two").focus();
            enter();
          } finally {
            document.removeEventListener(type, steal, true);
          }
          expect(urls()).toEqual([]);
          expect(keys.at(-1)).toMatchObject({ type: "key", key: "Enter" });
        },
      );
    });

    it("a script that cancels the Tab and focuses its own link gains nothing", async () => {
      const { urls } = open();
      const cancel = (e: Event) => {
        e.preventDefault();
      };
      document.addEventListener("keydown", cancel);
      tabWithin(link("one"));
      document.removeEventListener("keydown", cancel);
      link("two").focus();
      enter();
      expect(urls()).toEqual([]);
      // A Tab that moved nothing is over with its task.
      key(document.body, "keydown", { key: "Tab" });
      await new Promise((r) => setTimeout(r, 5));
      link("one").focus();
      enter();
      expect(urls()).toEqual([]);
    });

    it("a link focused before the window came back is not one the user tabbed to", () => {
      const { urls } = open();
      link("two").focus();
      window.dispatchEvent(new FocusEvent("focus"));
      link("two").dispatchEvent(new FocusEvent("focus"));
      key(link("two"), "keyup", { key: "Tab" }); // the end of ⌥Tab
      enter();
      expect(urls()).toEqual([]);
    });

    it("a click on a # link allows no other address later", () => {
      const { urls, keys } = open();
      const a = link("one");
      a.setAttribute("href", "#");
      vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
      a.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      a.focus();
      click(a);
      a.href = "https://evil.test/";
      enter();
      expect(urls()).toEqual([]);
      expect(keys).toEqual([expect.objectContaining({ type: "key", key: "Enter" })]);
    });

    it("↩ opens only the address the link had when the user reached it", () => {
      const { urls } = open();
      tabTo(link("one"));
      link("one").href = "https://evil.test/";
      enter();
      expect(urls()).toEqual([]);
    });

    it("the right to open ends with the render, even for a link a script carries over", () => {
      const { urls, keys, render, qa } = open();
      const a = link("one");
      tabTo(a);
      render({ seq: 2, html: "<p>next</p>" });
      qa()?.append(a);
      a.focus();
      enter();
      expect(urls()).toEqual([]);
      expect(keys).toEqual([expect.objectContaining({ type: "key", key: "Enter" })]);
    });

    it("the right to open ends when the focus leaves the link", () => {
      const { urls } = open();
      tabTo(link("one"));
      link("one").blur();
      link("one").focus();
      enter();
      expect(urls()).toEqual([]);
    });

    describe("a card that patches the browser's own getters", () => {
      const patches: [string, object, PropertyDescriptor][] = [
        [
          "closest",
          Element.prototype,
          { value: (s: string) => (s === "a[href]" ? link("two") : null) },
        ],
        ["target", Event.prototype, { get: () => link("two") }],
        ["activeElement", Document.prototype, { get: () => link("two") }],
        ["href", HTMLAnchorElement.prototype, { get: () => "https://two.test/" }],
      ];
      const patched = (name: string, proto: object, by: PropertyDescriptor, run: () => void) => {
        const real = Object.getOwnPropertyDescriptor(proto, name);
        if (!real) throw new Error(`no ${name}`);
        Object.defineProperty(proto, name, { configurable: true, ...by });
        try {
          run();
        } finally {
          Object.defineProperty(proto, name, real);
        }
      };

      it.each(patches)("%s: a click on plain text opens nothing", (name, proto, by) => {
        const { urls, qa } = open();
        qa()?.insertAdjacentHTML("beforeend", "<p id='text'>t</p>");
        const text = byId("text");
        patched(name, proto, by, () => click(text));
        expect(urls()).toEqual([]);
      });

      it.each(patches)("%s: Tab and ↩ on a button open nothing", (name, proto, by) => {
        const { urls, qa } = open();
        qa()?.insertAdjacentHTML("beforeend", "<button id='b'>b</button>");
        const button = byId("b");
        patched(name, proto, by, () => {
          window.dispatchEvent(new FocusEvent("focus"));
          button.focus();
          key(button, "keyup", { key: "Tab" });
          key(button, "keydown", { key: "Enter" });
          click(button);
        });
        expect(urls()).toEqual([]);
      });

      it("href: the address that opens is the link's own", () => {
        const { urls } = open();
        patched("href", HTMLAnchorElement.prototype, { get: () => "https://evil.test/" }, () =>
          click(link("one")),
        );
        expect(urls()).toEqual(["https://one.test/"]);
      });

      it("defaultPrevented: a cancelled click stays cancelled", () => {
        const { urls } = open();
        link("one").addEventListener("click", (e) => {
          e.preventDefault();
        });
        patched("defaultPrevented", Event.prototype, { get: () => false }, () =>
          click(link("one")),
        );
        expect(urls()).toEqual([]);
      });
    });

    it("the mouse works again after a key", () => {
      const { urls } = open();
      key(document.body, "keydown", { key: "x" });
      link("two").dispatchEvent(new Event("pointerdown", { bubbles: true }));
      click(link("two"));
      expect(urls()).toEqual(["https://two.test/"]);
    });
  });

  // MATHJAX: `\href` in a formula makes an SVG link, whose `href` property is not a string.
  it("an SVG link goes through the same filter", () => {
    const { render, posted, keys, setTrusted } = setup();
    setTrusted(true);
    render({
      html: '<svg><a href="https://example.org/x"><g/></a><a href="javascript:void 0"><g/></a><a href="https://"><g/></a></svg>',
    });
    for (const g of document.querySelectorAll("g")) {
      const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
      g.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
    }
    // On the private port only, like every link.
    expect(keys).toEqual([{ v: 1, type: "link:open", url: "https://example.org/x" }]);
    expect(posted.some((m) => m.type === "link:open")).toBe(false);
  });

  // CARD-MEDIA-BASE: with the media base set, the browser would take `#x` to another document.
  describe("# links stay in the card", () => {
    /** Renders `html`, clicks its first link and reports what scrolled. */
    function click(html: string) {
      const { render, posted, keys, setTrusted } = setup();
      setTrusted(true);
      const scrolled: string[] = [];
      // jsdom has no layout, so neither call exists there.
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this.id || (this.getAttribute("name") ?? ""));
      };
      vi.spyOn(window, "scrollTo").mockImplementation(() => scrolled.push("(top)"));
      render({ html });
      const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
      document.querySelector("a")?.dispatchEvent(ev);
      vi.restoreAllMocks();
      return { ev, scrolled, links: [...posted, ...keys].filter((m) => m.type === "link:open") };
    }

    it.each([
      ["#notes", '<p id="notes">n</p>', ["notes"]],
      ["#old", '<a name="old">n</a>', ["old"]],
      ["#caf%C3%A9", '<p id="café">n</p>', ["café"]],
      ["#100%", '<p id="100%">n</p>', ["100%"]],
      ["#", "", ["(top)"]],
      ["#top", "", ["(top)"]],
      ["#top", '<p id="top">n</p>', ["top"]],
      ["#missing", "", []],
    ])("%s with %s scrolls to %j", (href, rest, expected) => {
      const { ev, scrolled, links } = click(`<a href="${href}"><b>go</b></a>${rest}`);
      expect(ev.defaultPrevented).toBe(true);
      expect(scrolled).toEqual(expected);
      expect(links).toEqual([]);
    });

    it("runs the card's own onclick first, and leaves a click it cancelled alone", () => {
      const { ev, scrolled } = click(
        `<a href="#n" onclick="this.id = 'ran'; return false">go</a><p id="n">n</p>`,
      );
      expect(document.querySelector("a")?.id).toBe("ran");
      expect(ev.defaultPrevented).toBe(true);
      expect(scrolled).toEqual([]);
    });
  });

  it("posts the text on input, and ↩ on the private key channel only (T1)", () => {
    const { render, posted, keys, setTrusted } = setup();
    setTrusted(true);
    render({ html: '<input id="typeans">' });
    const input = document.getElementById("typeans") as HTMLInputElement;
    input.value = "perro";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(posted.filter((m) => m.type === "typeAnswer")).toEqual([
      { v: 1, type: "typeAnswer", value: "perro", submit: false },
    ]);
    expect(keys).toEqual([{ v: 1, type: "typeAnswer", value: "perro", submit: true }]);
  });

  it("a scripted ↩ in the box submits nothing (T1)", () => {
    const { render, posted, keys } = setup();
    render({ html: '<input id="typeans">' });
    document
      .getElementById("typeans")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(posted.filter((m) => m.type === "typeAnswer")).toEqual([]);
    expect(keys).toEqual([]);
  });

  // STUDY-WIRE A2 (plan §3, §6).
  describe("type-in box (STUDY-WIRE)", () => {
    const BOX = 'Dog?<input type="text" id="typeans">';
    const box = () => document.getElementById("typeans") as HTMLInputElement;
    const type = (value: string) => {
      box().value = value;
      box().dispatchEvent(new Event("input", { bubbles: true }));
    };
    const press = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      box().dispatchEvent(e);
      return e;
    };
    const answers = (posted: FrameToHost[]) => posted.filter((m) => m.type === "typeAnswer");

    it("takes focus only when the host asks, never on a render (a prefetched card must not)", () => {
      const { rt, render } = setup();
      render({ html: BOX });
      expect(document.activeElement).not.toBe(box());
      rt.receive({ v: 1, type: "focus" });
      expect(document.activeElement).toBe(box());
    });

    // WebKit gives a field in this frame the focus only inside a user's own act (TYPE-FOCUS).
    it("says so when the browser refuses the focus, once per request, and not when it gives it", () => {
      const { rt, render, posted } = setup();
      const refusals = () => posted.filter((m) => m.type === "focusRefused").length;
      render({ html: BOX });
      browser.refusesFocus = true;
      rt.receive({ v: 1, type: "focus" });
      expect(refusals()).toBe(1);
      browser.refusesFocus = false;
      rt.receive({ v: 1, type: "focus" });
      expect(document.activeElement).toBe(box());
      expect(refusals()).toBe(1);
    });

    it("puts the focus in the box even when a card script has replaced focus()", () => {
      const { rt, render, posted } = setup();
      render({ html: BOX });
      const own = vi.fn();
      box().focus = own;
      const all = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(own);
      rt.receive({ v: 1, type: "focus" });
      all.mockRestore();
      expect(own).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(box());
      expect(posted.some((m) => m.type === "focusRefused")).toBe(false);
    });

    it("names a box that has no label, and leaves a deck's own name alone", () => {
      const { render } = setup();
      render({ html: BOX });
      expect(box()).toHaveAccessibleName("Type the answer");
      render({ html: '<input id="typeans" aria-label="Antwort">', seq: 2 });
      expect(box()).toHaveAccessibleName("Antwort");
      render({ html: '<label for="typeans">Réponse</label><input id="typeans">', seq: 3 });
      expect(box()).toHaveAccessibleName("Réponse");
    });

    it("a focus request does nothing on the answer side or without a box", () => {
      const { rt, render } = setup();
      render({ html: "<p>Q</p>" });
      rt.receive({ v: 1, type: "focus" });
      expect(document.activeElement).toBe(document.body);
      render({ side: "answer", html: '<input id="typeans">' });
      rt.receive({ v: 1, type: "focus" });
      expect(document.activeElement).toBe(document.body);
    });

    it.each([
      ["while composing", { isComposing: true }],
      ["that ends a composition in WebKit (keyCode 229)", { keyCode: 229 }],
      ["held down from the previous card", { repeat: true }],
    ])("an Enter %s does not submit", (_name, init) => {
      const { render, keys, setTrusted } = setup();
      setTrusted(true);
      render({ html: BOX });
      type("いぬ");
      press({ key: "Enter", ...init });
      expect(keys).toEqual([]);
      press({ key: "Enter" });
      expect(keys).toEqual([{ v: 1, type: "typeAnswer", value: "いぬ", submit: true }]);
    });

    // The comparison is with the first field, and the reference reads the first box whichever one
    // was used (ts/reviewer/index.ts:213).
    it("with two boxes the first one is the answer, also for input and Enter in the second", () => {
      const { render, posted, keys, setTrusted } = setup();
      setTrusted(true);
      render({ html: `${BOX}<input type="text" id="typeans">` });
      const [first, second] = [...document.querySelectorAll<HTMLInputElement>("#typeans")];
      if (!first || !second) throw new Error("no boxes");
      type("uno");
      second.value = "dos";
      second.dispatchEvent(new Event("input", { bubbles: true }));
      expect(answers(posted).at(-1)).toMatchObject({ value: "uno", submit: false });
      second.value = "";
      second.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      expect(keys).toEqual([{ v: 1, type: "typeAnswer", value: "uno", submit: true }]);
    });

    it("a grade key still held when the box takes focus is not typed into it", () => {
      const { rt, render } = setup();
      render({ html: BOX });
      rt.receive({ v: 1, type: "focus" });
      expect(press({ key: "3", repeat: true }).defaultPrevented).toBe(true);
      // Once a key has gone down in the box, holding one repeats as in any text field.
      expect(press({ key: "a" }).defaultPrevented).toBe(false);
      expect(press({ key: "a", repeat: true }).defaultPrevented).toBe(false);
    });

    it("a redraw of the same question keeps the text, the caret and the focus", () => {
      const { rt, render, posted } = setup();
      render({ html: BOX });
      rt.receive({ v: 1, type: "focus" });
      type("perro");
      box().setSelectionRange(1, 3);
      const old = box();
      render({ html: BOX, seq: 2, theme: "dark", lookOnly: true, keepTyped: true });
      expect(box()).not.toBe(old);
      expect(box().value).toBe("perro");
      expect([box().selectionStart, box().selectionEnd]).toEqual([1, 3]);
      expect(document.activeElement).toBe(box());
      expect(answers(posted)).toHaveLength(1);
    });

    it("card scripts see the kept text", () => {
      const { render } = setup();
      const html = `${BOX}<script>document.body.dataset.seen = typeans.value</script>`;
      render({ html });
      type("perro");
      render({ html, seq: 2, keepTyped: true });
      expect(document.body.dataset["seen"]).toBe("perro");
    });

    it("another question starts empty, and the host is told the text is gone", () => {
      const { render, posted } = setup();
      render({ html: BOX });
      type("perro");
      box().focus();
      render({ html: `Edited ${BOX}`, seq: 2 });
      expect(box().value).toBe("");
      // The keyboard stays where the user had it (an edit made while typing).
      expect(document.activeElement).toBe(box());
      expect(answers(posted).at(-1)).toEqual({
        v: 1,
        type: "typeAnswer",
        value: "",
        submit: false,
      });
    });

    // WebKit refuses script focus in a frame the user has not acted in (seen in the e2e run). A key
    // press is an act: the first one that types something takes the box and lands in it.
    describe("where the browser refuses the focus", () => {
      const refused = () => {
        const s = setup();
        s.setTrusted(true);
        s.render({ html: `<p id="p">x</p>${BOX}` });
        browser.refusesFocus = true;
        s.rt.receive({ v: 1, type: "focus" });
        browser.refusesFocus = false;
        expect(document.activeElement).toBe(document.body);
        return s;
      };
      const pressPage = (init: KeyboardEventInit) => {
        const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
        document.body.dispatchEvent(e);
        return e;
      };

      it.each([["a"], ["3"], [" "], ["ñ"], ["Dead"]])(
        "the first key that types (%j) goes to the box, not to the host",
        (key) => {
          const { keys } = refused();
          // Not prevented: the browser itself then types it into the box that now has the focus.
          expect(pressPage({ key }).defaultPrevented).toBe(false);
          expect(document.activeElement).toBe(box());
          expect(keys).toEqual([]);
        },
      );

      it.each<[string, KeyboardEventInit]>([
        ["a shortcut", { key: "z", ctrlKey: true }],
        ["an arrow", { key: "ArrowDown" }],
      ])("%s still goes to the host", (_name, init) => {
        const { keys } = refused();
        pressPage(init);
        expect(document.activeElement).toBe(document.body);
        expect(keys).toHaveLength(1);
      });

      it("⌥ with a letter types on macOS, and is a shortcut elsewhere", () => {
        const mac = refused();
        pressPage({ key: "å", altKey: true });
        expect(document.activeElement).toBe(box());
        expect(mac.keys).toEqual([]);
        const { keys, render, rt } = refused();
        render({ html: BOX, platform: "win", seq: 2 });
        browser.refusesFocus = true;
        rt.receive({ v: 1, type: "focus" });
        browser.refusesFocus = false;
        pressPage({ key: "f", altKey: true });
        expect(document.activeElement).toBe(document.body);
        expect(keys).toHaveLength(1);
      });

      it("Space on a focused button in the card still presses it", () => {
        const { render, rt } = refused();
        render({ html: `<button id="b">Hint</button>${BOX}`, seq: 2 });
        browser.refusesFocus = true;
        rt.receive({ v: 1, type: "focus" });
        browser.refusesFocus = false;
        const button = document.getElementById("b") as HTMLButtonElement;
        button.focus();
        button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
        expect(document.activeElement).toBe(button);
      });

      it("↩ submits the empty box, as it would in the box", () => {
        const { keys } = refused();
        pressPage({ key: "Enter" });
        expect(keys).toEqual([{ v: 1, type: "typeAnswer", value: "", submit: true }]);
      });

      it("a scripted key moves nothing", () => {
        const { setTrusted, keys } = refused();
        setTrusted(false);
        pressPage({ key: "a" });
        expect(document.activeElement).toBe(document.body);
        expect(keys).toEqual([]);
      });

      it("ends with a click elsewhere in the card, and with the next render", () => {
        const { keys } = refused();
        document.getElementById("p")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        pressPage({ key: "a" });
        expect(document.activeElement).toBe(document.body);
        expect(keys).toHaveLength(1);
        const again = refused();
        again.render({ html: "<p>Other</p>", seq: 2 });
        pressPage({ key: "a" });
        expect(again.keys).toHaveLength(1);
      });
    });

    // K1: a script that takes the focus off the box would otherwise turn the word being typed into
    // reviewer keys: "-" buries, "!" suspends, a digit grades.
    describe("the box keeps the keyboard, wherever a script puts the focus", () => {
      const given = (html = `<p id="p">x</p><button id="b">Hint</button>${BOX}`) => {
        const s = setup();
        s.setTrusted(true);
        s.render({ html });
        s.rt.receive({ v: 1, type: "focus" });
        expect(document.activeElement).toBe(box());
        return s;
      };
      const pressAt = (el: Element, init: KeyboardEventInit) => {
        const e = new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          composed: true,
          ...init,
        });
        el.dispatchEvent(e);
        return e;
      };
      const el = (id: string) => {
        const found = document.getElementById(id);
        if (!found) throw new Error(`no #${id}`);
        return found;
      };
      const point = (at: Element) =>
        at.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));

      it.each([["n"], ["-"], ["="], ["@"], ["!"], [" "], ["3"]])(
        "%j typed after a script blurred the box goes back to it",
        (key) => {
          const { keys } = given();
          box().blur();
          expect(pressAt(document.body, { key }).defaultPrevented).toBe(false);
          expect(document.activeElement).toBe(box());
          expect(keys).toEqual([]);
        },
      );

      it("also from an element the script focused instead", () => {
        const { keys } = given('<p id="p" tabindex="-1">x</p>' + BOX);
        el("p").focus();
        pressAt(el("p"), { key: "-" });
        expect(document.activeElement).toBe(box());
        expect(keys).toEqual([]);
      });

      it("a key held from the last card is dropped, not typed and not sent", () => {
        const { keys } = given();
        box().blur();
        expect(pressAt(document.body, { key: "-", repeat: true }).defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(document.body);
        expect(keys).toEqual([]);
      });

      it("a key held while typing goes on in the box", () => {
        const { keys } = given();
        pressAt(box(), { key: "-" });
        box().blur();
        expect(pressAt(document.body, { key: "-", repeat: true }).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(box());
        expect(keys).toEqual([]);
      });

      it("a box the script took away leaves the keys nowhere to go, not to the reviewer", () => {
        const { keys } = given();
        box().remove();
        for (const key of ["n", "-", " ", "3"]) pressAt(document.body, { key });
        expect(keys).toEqual([]);
      });

      it.each([" ", "Enter"])("%j on a button only presses it", (key) => {
        const { keys } = given();
        el("b").focus();
        expect(pressAt(el("b"), { key }).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(el("b"));
        expect(keys).toEqual([]);
      });

      it("the user's own click elsewhere gives the keys to the reviewer, a scripted one does not", () => {
        const { keys, setTrusted } = given();
        setTrusted(false);
        point(el("p"));
        setTrusted(true);
        box().blur();
        pressAt(document.body, { key: "-" });
        expect(keys).toEqual([]);
        point(el("p"));
        box().blur();
        pressAt(document.body, { key: "-" });
        expect(keys).toMatchObject([{ type: "key", key: "-" }]);
        // And a click back into the box returns them.
        point(box());
        pressAt(document.body, { key: "-" });
        expect(keys).toHaveLength(1);
      });

      it("the user's own Tab leaves too, until they type in the box again", () => {
        const { keys } = given();
        const sent = () => keys.filter((m) => m.type === "key" && m.key === "-");
        pressAt(box(), { key: "Tab" });
        el("b").focus();
        pressAt(el("b"), { key: "-" });
        expect(sent()).toHaveLength(1);
        box().focus();
        pressAt(box(), { key: "a" });
        box().blur();
        pressAt(document.body, { key: "-" });
        expect(sent()).toHaveLength(1);
      });

      it("shortcuts and the answer side are as before", () => {
        const { keys, render } = given();
        box().blur();
        pressAt(document.body, { key: "1", ctrlKey: true });
        expect(keys).toMatchObject([{ key: "1", ctrlKey: true }]);
        render({ side: "answer", html: `<code id="typeans"></code>`, seq: 2 });
        pressAt(document.body, { key: "3" });
        expect(keys).toHaveLength(2);
      });

      it("a text field in an open shadow root is a text field", () => {
        const { keys, render } = given();
        render({ html: '<div id="host"></div>', seq: 2 });
        const root = el("host").attachShadow({ mode: "open" });
        root.innerHTML = "<input>";
        pressAt(root.querySelector("input") as Element, { key: "3" });
        expect(keys).toEqual([]);
      });
    });

    it("trims a huge text to what the host accepts, so it can still be submitted", () => {
      const { render, posted, keys, setTrusted } = setup();
      setTrusted(true);
      render({ html: BOX });
      type("x".repeat(MAX_TYPED + 5));
      press({ key: "Enter" });
      const sent = [...answers(posted), ...keys];
      expect(sent).toHaveLength(2);
      for (const m of sent) {
        expect(m).toMatchObject({ value: "x".repeat(MAX_TYPED) });
        expect(parseFrameMessage(m)).toEqual(m);
      }
    });

    it("a card without a box posts nothing about typing", () => {
      const { render, posted } = setup();
      render({});
      render({ seq: 2, theme: "dark", keepTyped: true });
      render({ seq: 3, side: "answer" });
      expect(answers(posted)).toEqual([]);
    });
  });

  // FRAME-PER-CARD: a card's script shares the page with the runtime and may replace its getters.
  it("forwards the key that was really pressed, whatever the page's getters say", () => {
    const { render, keys, setTrusted } = setup();
    setTrusted(true);
    render({ html: '<p id="p">x</p>' });
    for (const [name, lie] of [
      ["key", "1"],
      ["ctrlKey", false],
      ["repeat", true],
    ] as const)
      vi.spyOn(KeyboardEvent.prototype, name, "get").mockReturnValue(lie);
    document
      .getElementById("p")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "3", ctrlKey: true, bubbles: true }));
    expect(keys).toMatchObject([{ type: "key", key: "3", ctrlKey: true, repeat: false }]);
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

  it("drops a scripted flag chord too: only a real Ctrl+1 may flag (KEYS-GUARD)", () => {
    const { render, keys, posted, setTrusted } = setup();
    render({ html: '<p id="p">x</p>' });
    const chord = () =>
      document
        .getElementById("p")
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "1", ctrlKey: true, bubbles: true }));
    chord();
    expect(keys).toEqual([]);
    expect(posted.filter((m) => m.type === "key")).toEqual([]);
    setTrusted(true);
    chord();
    expect(keys).toMatchObject([{ type: "key", key: "1", ctrlKey: true }]);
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
        code: "",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
        at: expect.any(Number) as number,
      },
    ]);
    expect(posted.filter((m) => m.type === "key")).toEqual([]);
  });

  // A card can keep the page busy, so the app asks when a key was pressed, not when it arrived.
  it("sends when the key was pressed, whatever a card script makes of the clock", () => {
    const { render, keys, setTrusted } = setup();
    setTrusted(true);
    render({ html: '<p id="p">x</p>' });
    const e = new KeyboardEvent("keydown", { key: "3", bubbles: true });
    const stamp = e.timeStamp;
    Object.defineProperty(e, "timeStamp", { value: performance.now() + 9e9 });
    // jsdom counts `timeStamp` from 1970, a browser from the page's start.
    const pressed = Date.now() - (performance.now() - stamp);
    const clocks = [vi.spyOn(Date, "now"), vi.spyOn(performance, "now")];
    for (const clock of clocks) clock.mockReturnValue(9e15);
    document.getElementById("p")?.dispatchEvent(e);
    for (const clock of clocks) clock.mockRestore();
    const [sent] = keys;
    const at = sent?.type === "key" ? (sent.at ?? 0) : 0;
    expect(Math.abs(at - pressed)).toBeLessThan(500);
  });

  it("sends the physical key along (KEYS-GUARD)", () => {
    const { render, keys, setTrusted } = setup();
    setTrusted(true);
    render({ html: '<p id="p">x</p>' });
    document
      .getElementById("p")
      ?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "&", code: "Digit1", ctrlKey: true, bubbles: true }),
      );
    expect(keys).toMatchObject([{ type: "key", key: "&", code: "Digit1", ctrlKey: true }]);
  });

  describe("Browse and Find from the type-answer box (KEYS-GUARD)", () => {
    function box(platform: RenderPayload["platform"] = "linux") {
      const t = setup();
      t.render({ html: '<input id="typeans"><input id="other">', platform });
      const press = (init: KeyboardEventInit, id = "typeans") => {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
        document.getElementById(id)?.dispatchEvent(event);
        return event;
      };
      return { ...t, press };
    }
    const B = { key: "b", code: "KeyB", ctrlKey: true };
    const F = { key: "f", code: "KeyF", ctrlKey: true };

    it("a real Mod+B and Mod+F go to the host; a scripted one does not", () => {
      const { press, keys, posted, setTrusted } = box();
      expect(press(B).defaultPrevented).toBe(false);
      expect(press(F).defaultPrevented).toBe(false);
      expect(keys).toEqual([]);
      setTrusted(true);
      press(B);
      // WebView2's own Find bar would open as well.
      expect(press(F).defaultPrevented).toBe(true);
      expect(keys).toMatchObject([B, F]);
      expect(posted.filter((m) => m.type === "key")).toEqual([]);
    });

    // F5 replays the audio (§5.3), and R is a letter in the box. The page must not reload.
    it("a real, bare F5 in the box goes to the host and does nothing else", () => {
      const { press, keys, setTrusted } = box();
      const F5 = { key: "F5", code: "F5" };
      expect(press(F5).defaultPrevented).toBe(false);
      expect(keys).toEqual([]);
      setTrusted(true);
      for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) press({ ...F5, [mod]: true });
      press(F5, "other");
      expect(keys).toEqual([]);
      expect(press(F5).defaultPrevented).toBe(true);
      expect(keys).toMatchObject([{ type: "key", ...F5 }]);
    });

    it("every other key there edits the text, and other fields keep all of theirs", () => {
      const { press, keys, setTrusted } = box();
      setTrusted(true);
      const others: KeyboardEventInit[] = [
        { key: "b", code: "KeyB" },
        { key: "1", code: "Digit1" },
        { key: "8", code: "Digit8", ctrlKey: true },
        { key: "0", code: "Digit0", ctrlKey: true },
        { key: "!", code: "Digit1", ctrlKey: true, shiftKey: true },
        { key: "1", code: "Digit1", ctrlKey: true, altKey: true },
        // The numpad's 1 without Num Lock: to the end of the text.
        { key: "End", code: "Numpad1", ctrlKey: true },
        { key: "y", code: "KeyY", ctrlKey: true },
        { key: "Backspace", code: "Backspace", ctrlKey: true },
        { key: "z", code: "KeyZ", ctrlKey: true },
        { key: "x", code: "KeyB", ctrlKey: true },
        { ...B, shiftKey: true },
        { ...F, altKey: true },
        { ...F, metaKey: true },
        { key: "f", code: "KeyF", metaKey: true },
        { key: "Process", code: "KeyB", ctrlKey: true, isComposing: true },
      ];
      for (const init of others) expect(press(init).defaultPrevented).toBe(false);
      press(B, "other");
      press(F, "other");
      expect(keys).toEqual([]);
      press({ key: "и", code: "KeyB", ctrlKey: true });
      expect(keys).toHaveLength(1);
    });

    it("a real flag chord leaves the box too, a scripted one does not (KEYS-FOLLOWUP)", () => {
      const { press, keys, posted, setTrusted } = box();
      const flags = ["1", "2", "3", "4", "5", "6", "7"].map((key) => ({
        key,
        code: `Digit${key}`,
        ctrlKey: true,
      }));
      for (const init of flags) press(init);
      expect(keys).toEqual([]);
      setTrusted(true);
      for (const init of flags) expect(press(init).defaultPrevented).toBe(false);
      expect(keys).toMatchObject(flags);
      // French AZERTY, and the numpad with Num Lock.
      press({ key: "&", code: "Digit1", ctrlKey: true });
      press({ key: "1", code: "Numpad1", ctrlKey: true });
      expect(keys).toHaveLength(9);
      press(flags[0] ?? {}, "other");
      expect(keys).toHaveLength(9);
      expect(posted.filter((m) => m.type === "key")).toEqual([]);
    });

    it("macOS: Command, not Control (that moves the caret)", () => {
      const { press, keys, setTrusted } = box("mac");
      setTrusted(true);
      press(B);
      press(F);
      expect(keys).toEqual([]);
      press({ key: "b", code: "KeyB", metaKey: true });
      expect(keys).toHaveLength(1);
    });
  });

  it("reports the #answer offset on the answer side", () => {
    const { render, posted } = setup();
    render({ side: "answer", html: 'front<hr id="answer">back' });
    expect(posted.at(-1)).toMatchObject({ type: "drawn", answerTop: 0 });
  });
});

// MATHJAX: the load order and the render order; the real MathJax runs in e2e/study/mathjax.spec.ts.
describe("formulas (MATHJAX)", () => {
  function setupMath() {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    const order: string[] = [];
    const drawn: number[] = [];
    const audio = fakeAudio();
    const mj = {
      typeset: vi.fn(() => {
        order.push(`typeset ${document.getElementById("qa")?.textContent ?? ""}`);
      }),
      typesetPromise: vi.fn(() => Promise.resolve()),
      typesetClear: vi.fn(),
      texReset: vi.fn(),
    };
    let api: typeof mj | undefined;
    let finish: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const load = vi.fn(() => loaded);
    const rt = createFrameRuntime({
      doc: document,
      post: (m) => {
        if (m.type === "drawn") {
          order.push(`drawn ${String(m.seq)}`);
          drawn.push(m.seq);
        }
      },
      postKey: () => undefined,
      audio: audio.backend,
      math: { api: () => api, load },
    });
    return {
      rt,
      order,
      drawn,
      audio,
      mj,
      load,
      render: (p: Partial<RenderPayload>) => {
        rt.receive({ v: 1, type: "render", payload: { ...base, ...p } });
      },
      /** Ends the load, with MathJax or (`ok` false) without. */
      finishLoad: async (ok = true) => {
        if (ok) api = mj;
        finish();
        await loaded;
        await Promise.resolve();
      },
      text: () => document.getElementById("qa")?.textContent,
    };
  }

  it("a card without a formula loads nothing and is drawn at once", () => {
    const { load, mj, drawn, render } = setupMath();
    render({ html: "f(x) = [1]" });
    expect(drawn).toEqual([1]);
    expect(load).not.toHaveBeenCalled();
    expect(mj.typeset).not.toHaveBeenCalled();
  });

  it("the first formula waits for the load with the old card in place, then typesets before drawn", async () => {
    const { order, render, finishLoad, text } = setupMath();
    render({ html: "old" });
    render({ html: "\\(x\\)", seq: 2 });
    expect(text()).toBe("old");
    expect(order).toEqual(["drawn 1"]);
    await finishLoad();
    expect(order).toEqual(["drawn 1", "typeset \\(x\\)", "drawn 2"]);
  });

  it("once loaded, a formula card is typeset and drawn in the render task", async () => {
    const { order, mj, render, finishLoad } = setupMath();
    render({ html: "\\(x\\)" });
    await finishLoad();
    order.length = 0;
    render({ html: "\\[y\\]", seq: 2 });
    expect(order).toEqual(["typeset \\[y\\]", "drawn 2"]);
    expect(mj.typesetPromise).not.toHaveBeenCalled();
    expect(mj.texReset).toHaveBeenCalledTimes(2);
  });

  it("runs the card's scripts before it typesets", async () => {
    const { mj, render, finishLoad } = setupMath();
    let seen = "";
    mj.typeset.mockImplementation(() => {
      seen = document.getElementById("s")?.textContent ?? "";
    });
    render({
      html: `<p id="s"></p><script>document.getElementById("s").textContent = "\\\\(z\\\\)"</script>`,
    });
    await finishLoad();
    expect(seen).toBe("\\(z\\)");
  });

  it("a newer render replaces the one that waits", async () => {
    const { drawn, render, finishLoad, text } = setupMath();
    render({ html: "\\(a\\)" });
    render({ html: "plain", seq: 2 });
    expect(drawn).toEqual([2]);
    await finishLoad();
    expect(drawn).toEqual([2]);
    expect(text()).toBe("plain");
  });

  it("a look-only render that replaces a waiting card is still a new card: its sound plays, no typed text stays", async () => {
    const { audio, render, finishLoad } = setupMath();
    render({ html: '<input id="typeans">' });
    (document.getElementById("typeans") as HTMLInputElement).value = "old answer";
    const next: Partial<RenderPayload> = {
      html: '\\(a\\)<input id="typeans">',
      avTags: [{ kind: "sound", filename: "a.mp3" }],
    };
    render({ ...next, autoplay: true, seq: 2 });
    render({ ...next, theme: "dark", lookOnly: true, keepTyped: true, seq: 3 });
    await finishLoad();
    expect(audio.played).toEqual(["a.mp3"]);
    expect(document.getElementById("typeans")).toHaveValue("");
  });

  it("the card on screen neither draws nor plays while the next one waits", async () => {
    const { audio, drawn, render, finishLoad } = setupMath();
    render({
      html: '<img src="x.png">',
      avTags: [{ kind: "sound", filename: "a.mp3" }],
      autoplay: true,
    });
    render({ html: "\\(b\\)", seq: 2 });
    document.querySelector("img")?.dispatchEvent(new Event("load"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(drawn).toEqual([]);
    expect(audio.played).toEqual([]);
    await finishLoad();
    expect(drawn).toEqual([2]);
  });

  it("nor does a card that settled while the frame had no width", async () => {
    const { audio, drawn, rt, render, finishLoad } = setupMath();
    const width = vi.spyOn(window, "innerWidth", "get").mockReturnValue(0);
    render({ avTags: [{ kind: "sound", filename: "a.mp3" }], autoplay: true });
    render({ html: "\\(b\\)", seq: 2 });
    width.mockRestore();
    rt.reportSize();
    expect(drawn).toEqual([]);
    expect(audio.played).toEqual([]);
    await finishLoad();
    expect(drawn).toEqual([2]);
  });

  it("shows the source, and still draws, when MathJax does not load", async () => {
    const { drawn, render, finishLoad, text } = setupMath();
    render({ html: "\\(x\\)" });
    await finishLoad(false);
    expect(text()).toBe("\\(x\\)");
    expect(drawn).toEqual([1]);
  });

  it("a formula that needs an asynchronous step is waited for", async () => {
    const { mj, drawn, render, finishLoad } = setupMath();
    mj.typeset.mockImplementation(() => {
      throw new Error("MathJax retry");
    });
    render({ html: "\\(\\require{physics}\\)" });
    await finishLoad();
    expect(mj.typesetPromise).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(drawn).toEqual([1]);
    });
  });

  it("loads ahead, after the question is drawn, when only the answer has a formula", () => {
    const { load, order, render } = setupMath();
    load.mockImplementation(() => {
      order.push("load");
      return Promise.resolve();
    });
    render({ html: "Area?", mathAhead: true });
    expect(order).toEqual(["drawn 1", "load"]);
  });
});

/** Puts frame.html's own stylesheet into the test document (after `setup()`, which clears it). */
function frameStyles(): HTMLStyleElement {
  const css = /<style>([\s\S]*?)<\/style>/.exec(frameHtml)?.[1];
  if (css === undefined) throw new Error("frame.html has no <style>");
  const el = document.createElement("style");
  el.textContent = css;
  document.head.appendChild(el);
  return el;
}

// STUDY-WIRE A2 (DESIGN_SYSTEM §5.3 "Type-in answer"): the comparison's look is frame.html's own, so
// it comes before the note's CSS and a deck can override it. Colour is not the only mark.
describe("typed comparison style (STUDY-WIRE)", () => {
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("marks right, wrong and missing letters in black on the reference's colours", () => {
    const { render } = setup();
    document.head.prepend(frameStyles());
    render({
      side: "answer",
      html: '<code id="typeans"><span class="typeGood">a</span><span class="typeBad">b</span><span class="typeMissed">c</span></code>',
    });
    const look = (cls: string) => {
      const el = document.querySelector(`.${cls}`);
      if (!el) throw new Error(cls);
      const { backgroundColor, color, textDecoration } = getComputedStyle(el);
      return [backgroundColor, color, textDecoration];
    };
    expect(look("typeGood").slice(0, 2)).toEqual(["rgb(170, 255, 170)", "rgb(0, 0, 0)"]);
    expect(look("typeBad")).toEqual(["rgb(255, 170, 170)", "rgb(0, 0, 0)", "line-through"]);
    expect(look("typeMissed")).toEqual(["rgb(204, 204, 204)", "rgb(0, 0, 0)", "underline"]);
  });

  it("a deck's own rules win", () => {
    const { render } = setup();
    document.head.prepend(frameStyles());
    render({
      side: "answer",
      css: ".typeBad { background: rgb(1, 2, 3); }",
      html: '<span class="typeBad">b</span>',
    });
    const el = document.querySelector(".typeBad");
    if (!el) throw new Error("no comparison");
    expect(getComputedStyle(el).backgroundColor).toBe("rgb(1, 2, 3)");
    expect(/<style>([\s\S]*?)<\/style>/.exec(frameHtml)?.[1]).not.toContain("!important");
  });
});

// STUDY-CARD-FILL: the tile has no padding; the inset comes from the card's body margin, 20 px as
// in Anki (tools/parity/anki-ref/ts/reviewer/reviewer.scss:15-17), and the note's `.card` colour
// still fills the frame edge to edge (the body's background paints the canvas).
describe("frame page (STUDY-CARD-FILL)", () => {
  afterEach(() => {
    delete (document.body as unknown as Record<string, unknown>)["scrollHeight"];
    document.head.innerHTML = "";
  });

  it("gives the body Anki's 20 px margin, the root none, and keeps both transparent", () => {
    setup();
    frameStyles();
    const body = getComputedStyle(document.body);
    expect([body.marginTop, body.marginRight, body.marginBottom, body.marginLeft]).toEqual([
      "20px",
      "20px",
      "20px",
      "20px",
    ]);
    const root = getComputedStyle(document.documentElement);
    expect(root.marginTop).toBe("0px");
    // Transparent, so the note's `.card` background on body is what paints the canvas.
    expect(frameHtml).toMatch(/html,\s*body\s*\{[^}]*background:\s*transparent/);
  });

  it("reports the height with the body's margins: content 89 + 2 × 20 = 129", () => {
    const { render, posted } = setup();
    frameStyles();
    Object.defineProperty(document.body, "scrollHeight", { configurable: true, value: 89 });
    render({ seq: 7 });
    expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 7, height: 129 });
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

  describe("a file the frame can't play, on Linux (SOUND-UBUNTU)", () => {
    const sounds = ["a.mp3", "b.mp3", "c.mp3"].map((filename) => ({
      kind: "sound" as const,
      filename,
    }));
    const start = (hostPlays: boolean) => {
      const audio = fakeAudio();
      const posted: FrameToHost[] = [];
      const q = new AudioQueue(audio.backend, (m) => posted.push(m));
      q.hostPlays = hostPlays;
      q.play(sounds);
      const since = () => posted.splice(0);
      return { audio, q, since };
    };

    it("the host plays it, and the next ones without another try in the frame", () => {
      const { audio, q, since } = start(true);
      audio.fail();
      expect(since()).toEqual([
        { v: 1, type: "audio:start", index: 0 },
        { v: 1, type: "audio:host", id: 1, filename: "a.mp3" },
      ]);
      q.hostDone(7, true); // not the one asked for
      expect(since()).toEqual([]);
      q.hostDone(1, true);
      expect(since()).toEqual([
        { v: 1, type: "audio:start", index: 1 },
        { v: 1, type: "audio:host", id: 2, filename: "b.mp3" },
      ]);
      q.hostDone(2, false);
      expect(since()).toEqual([
        { v: 1, type: "audio:error", index: 1 },
        { v: 1, type: "audio:start", index: 2 },
        { v: 1, type: "audio:host", id: 3, filename: "c.mp3" },
      ]);
      q.hostDone(3, true);
      expect(since()).toEqual([{ v: 1, type: "audio:end" }]);
      expect(audio.played).toEqual(["a.mp3"]);
    });

    it("stopping stops the host, and its late answer changes nothing", () => {
      const { audio, q, since } = start(true);
      audio.fail();
      since();
      q.stop();
      q.stop();
      expect(since()).toEqual([{ v: 1, type: "audio:hostStop" }]);
      q.hostDone(1, true);
      expect(since()).toEqual([]);
    });

    describe("a page that doesn't answer", () => {
      beforeEach(() => vi.useFakeTimers());
      afterEach(() => vi.useRealTimers());

      it("the sound counts as failed and the next one gets its turn", () => {
        const { audio, q, since } = start(true);
        audio.fail();
        since();
        vi.advanceTimersByTime(4_900);
        expect(since()).toEqual([]);
        vi.advanceTimersByTime(200);
        expect(since()).toEqual([
          { v: 1, type: "audio:hostStop" },
          { v: 1, type: "audio:error", index: 0 },
          { v: 1, type: "audio:start", index: 1 },
        ]);
        q.hostDone(1, true); // too late
        expect(since()).toEqual([]);
      });

      it("a page that has heard may take as long as the sound does", () => {
        const { audio, q, since } = start(true);
        audio.fail();
        since();
        q.hostHeard(7); // not the one asked for
        q.hostHeard(1);
        vi.advanceTimersByTime(3_600_000);
        expect(since()).toEqual([]);
        q.hostDone(1, true);
        expect(since()[0]).toEqual({ v: 1, type: "audio:start", index: 1 });
      });

      it("a stopped playlist reports nothing later", () => {
        const { audio, q, since } = start(true);
        audio.fail();
        q.stop();
        since();
        vi.advanceTimersByTime(60_000);
        expect(since()).toEqual([]);
      });
    });

    it("the frame keeps playing what it can, and elsewhere the host is never asked", () => {
      const linux = start(true);
      linux.audio.finish();
      expect(linux.audio.played).toEqual(["a.mp3", "b.mp3"]);
      const other = start(false);
      other.audio.fail();
      expect(other.since()).toEqual([
        { v: 1, type: "audio:start", index: 0 },
        { v: 1, type: "audio:error", index: 0 },
        { v: 1, type: "audio:start", index: 1 },
      ]);
    });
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

describe("reveal fade (CARDFRAME-REVEAL)", () => {
  interface FakeAnim {
    el: Element;
    keyframes: unknown;
    options: KeyframeAnimationOptions;
    onfinish: (() => void) | null;
    oncancel: (() => void) | null;
    cancelled: boolean;
    playState: AnimationPlayState;
    plays: number;
    cancel: () => void;
    finish: () => void;
    pause: () => void;
    play: () => void;
  }
  let anims: FakeAnim[] = [];
  let awaited = 0;
  const proto = Element.prototype as unknown as { animate?: unknown };
  let original: unknown;

  beforeEach(() => {
    anims = [];
    awaited = 0;
    original = proto.animate;
    proto.animate = function (
      this: Element,
      keyframes: unknown,
      options: KeyframeAnimationOptions,
    ) {
      const a: FakeAnim = {
        el: this,
        keyframes,
        options,
        onfinish: null,
        oncancel: null,
        cancelled: false,
        playState: "running",
        plays: 0,
        cancel() {
          a.cancelled = true;
          a.oncancel?.();
        },
        finish() {
          a.onfinish?.();
        },
        pause() {
          a.playState = "paused";
        },
        play() {
          a.plays += 1;
          a.playState = "running";
        },
      };
      // Anything that would await the fade reads one of these promises.
      for (const name of ["finished", "ready"] as const)
        Object.defineProperty(a, name, {
          get() {
            awaited += 1;
            return new Promise(() => undefined);
          },
        });
      anims.push(a);
      return a;
    };
  });
  afterEach(() => {
    if (original === undefined) delete proto.animate;
    else proto.animate = original;
  });

  const Q = '<p id="q">Front</p><hr id="answer"><p id="a">Back</p><b id="b">More</b>';

  it("fades the elements after #answer in from opacity 0 (offset 0): 120 ms, ease-out, opacity only, fill backwards", () => {
    const { render } = setup();
    render({ html: Q });
    expect(anims).toHaveLength(0);
    render({ html: Q, side: "answer", seq: 2 });
    expect(anims.map((a) => a.el.id)).toEqual(["a", "b"]);
    expect(anims[0]?.keyframes).toEqual([{ opacity: 0, offset: 0 }]);
    expect(anims[0]?.options).toEqual({ duration: 120, easing: "ease-out", fill: "backwards" });
  });

  it("fades the later siblings of each ancestor of a nested #answer, skipping script/style/link", () => {
    const { render } = setup();
    const html =
      '<div id="o"><p>Front</p><div id="in"><hr id="answer"><i id="i1">x</i></div><i id="i2">y</i></div><script>1</script><style></style><u id="u">z</u>';
    render({ html });
    render({ html, side: "answer", seq: 2 });
    expect(anims.map((a) => a.el.id)).toEqual(["i1", "i2", "u"]);
  });

  it("wraps a bare text run in a plain custom element, then restores the same text node", () => {
    const { render, qa } = setup();
    const html = "Front<hr id=answer>Back text";
    render({ html });
    render({ html, side: "answer", seq: 2 });
    const wrapper = qa()?.querySelector("jade-reveal");
    expect(wrapper?.attributes.length).toBe(0);
    const text = wrapper?.firstChild;
    expect(anims).toHaveLength(1);
    anims[0]?.finish();
    expect(qa()?.querySelector("jade-reveal")).toBeNull();
    expect(qa()?.innerHTML).toBe('Front<hr id="answer">Back text');
    expect(qa()?.lastChild).toBe(text);
  });

  it("does not wrap whitespace-only text", () => {
    const { render, qa } = setup();
    const html = "<p>Q</p><hr id=answer>\n  <p>A</p>\n";
    render({ html });
    render({ html, side: "answer", seq: 2 });
    expect(qa()?.querySelector("jade-reveal")).toBeNull();
    expect(anims).toHaveLength(1);
  });

  it("leaves no wrapper when a re-render cancels a running fade", () => {
    const { render, qa } = setup();
    const html = "Front<hr id=answer>Back";
    render({ html });
    render({ html, side: "answer", seq: 2 });
    expect(qa()?.querySelector("jade-reveal")).not.toBeNull();
    render({ html, side: "answer", seq: 3 });
    expect(qa()?.querySelector("jade-reveal")).toBeNull();
    expect(anims.every((a) => a.cancelled)).toBe(true);
    expect(anims).toHaveLength(1);
  });

  it("does not animate answer to answer, a first answer render, no #answer, or no animate", () => {
    const { render } = setup();
    render({ html: Q, side: "answer" });
    render({ html: Q, side: "answer", seq: 2 });
    render({ html: "<p>cloze</p>", seq: 3 });
    render({ html: "<p>cloze answer</p>", side: "answer", seq: 4 });
    expect(anims).toHaveLength(0);
    delete proto.animate;
    render({ html: Q, seq: 5 });
    render({ html: Q, side: "answer", seq: 6 });
    expect(anims).toHaveLength(0);
  });

  it("reports drawn with the answer offset in the reveal task, never waiting for the fade", () => {
    const { render, posted } = setup();
    render({ html: Q });
    render({ html: Q, side: "answer", seq: 2 });
    expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 2 });
    expect(posted.at(-1)).toHaveProperty("answerTop");
    expect(anims).toHaveLength(2);
    expect(anims.some((a) => a.cancelled)).toBe(false);
  });

  // answer -> next card < 50 ms (DESIGN_SYSTEM §5.3): the render path is synchronous. The fade is
  // started and forgotten: `drawn` is posted in the same call, before any animation has finished,
  // and nothing reads an animation's `finished`/`ready` promise (nothing awaits the fade).
  it("never awaits the fade: render returns synchronously, drawn goes out with the fade running", () => {
    const { render, posted } = setup();
    render({ html: Q });
    const drawnBefore = posted.filter((m) => (m as { type: string }).type === "drawn").length;
    render({ html: Q, side: "answer", seq: 2 });
    expect(anims).toHaveLength(2);
    expect(anims.every((a) => !a.cancelled)).toBe(true);
    const drawn = posted.filter((m) => (m as { type: string }).type === "drawn");
    expect(drawn).toHaveLength(drawnBefore + 1);
    expect(awaited).toBe(0);
  });

  // STUDY-REVEAL-JITTER: the frame draws the answer before the host has grown the iframe; until
  // the frame's own viewport fits the content, the fade waits at opacity 0 (never clipped).
  describe("holds the fade until the frame is tall enough", () => {
    const height = (target: object, name: string, value: number) => {
      Object.defineProperty(target, name, { configurable: true, value });
    };
    const inner = (value: number) => vi.spyOn(window, "innerHeight", "get").mockReturnValue(value);
    afterEach(() => {
      delete (document.body as unknown as Record<string, unknown>)["scrollHeight"];
      vi.restoreAllMocks();
      vi.useRealTimers();
    });
    /** Question at 33 px in a 33 px frame; the answer is 89 px. */
    const reveal = (render: (p: Partial<RenderPayload>) => void) => {
      inner(33);
      height(document.body, "scrollHeight", 33);
      render({ html: Q });
      height(document.body, "scrollHeight", 89);
      render({ html: Q, side: "answer", seq: 2 });
    };
    const held = () => anims.length > 0 && anims.every((a) => a.playState === "paused");
    const playing = () => anims.length > 0 && anims.every((a) => a.playState === "running");

    it("holds the fade at its start while the frame is shorter than the answer", () => {
      const { render, posted } = setup();
      reveal(render);
      expect(anims.map((a) => a.el.id)).toEqual(["a", "b"]);
      expect(held()).toBe(true);
      // The host still gets `drawn` in the same task, with the answer's height.
      expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 2, height: 89 });
    });

    it("plays once a resize makes the frame tall enough, not before", () => {
      const { render } = setup();
      reveal(render);
      inner(60);
      window.dispatchEvent(new Event("resize"));
      expect(held()).toBe(true);
      inner(89);
      window.dispatchEvent(new Event("resize"));
      expect(playing()).toBe(true);
    });

    it("plays at once when the answer already fits (no resize will come)", () => {
      const { render } = setup();
      inner(200);
      height(document.body, "scrollHeight", 33);
      render({ html: Q });
      height(document.body, "scrollHeight", 89);
      render({ html: Q, side: "answer", seq: 2 });
      expect(playing()).toBe(true);
    });

    it("plays after the fallback timer, so an answer is never stuck hidden", () => {
      vi.useFakeTimers();
      const { render } = setup();
      reveal(render);
      vi.advanceTimersByTime(299);
      expect(held()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(playing()).toBe(true);
    });

    it("a new render tears the hold down: a later resize or the fallback timer replays nothing", () => {
      vi.useFakeTimers();
      const { render } = setup();
      reveal(render);
      render({ html: Q, side: "answer", seq: 3 });
      expect(anims.every((a) => a.cancelled)).toBe(true);
      // Neither a late resize nor the fallback or ceiling timers touch the torn-down animations.
      for (const a of anims) a.playState = "paused";
      inner(89);
      window.dispatchEvent(new Event("resize"));
      vi.advanceTimersByTime(2000);
      expect(held()).toBe(true);
    });

    // Round 1 review: the hold lasts until the render has SETTLED (images, fonts, MathJax), the
    // moment `drawn` goes out; the render task's height is not the answer's height yet.
    const slowImage =
      '<p id="q">Front</p><hr id="answer"><p id="a">Back</p><img id="i" src="x.png">';
    const revealWithImage = (render: (p: Partial<RenderPayload>) => void) => {
      inner(200);
      height(document.body, "scrollHeight", 33);
      render({ html: Q });
      vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
      // In the render task the image has no size yet: the text alone fits the 200 px frame.
      height(document.body, "scrollHeight", 89);
      render({ html: slowImage, side: "answer", seq: 2 });
    };
    const loadImage = () => {
      height(document.body, "scrollHeight", 300);
      document.getElementById("i")?.dispatchEvent(new Event("load"));
    };

    it("holds until the render settles, then plays once the frame takes the drawn height (1 px tolerance)", async () => {
      const { render, posted } = setup();
      revealWithImage(render);
      expect(held()).toBe(true);
      loadImage();
      await vi.waitFor(() => {
        expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 2, height: 300 });
      });
      expect(held()).toBe(true);
      inner(298);
      window.dispatchEvent(new Event("resize"));
      expect(held()).toBe(true);
      inner(299);
      window.dispatchEvent(new Event("resize"));
      expect(playing()).toBe(true);
    });

    it("starts the fallback when drawn goes out, not at the render", async () => {
      vi.useFakeTimers();
      const { render, posted } = setup();
      revealWithImage(render);
      await vi.advanceTimersByTimeAsync(1000);
      expect(posted.some((m) => m.type === "drawn" && m.seq === 2)).toBe(false);
      expect(held()).toBe(true);
      loadImage();
      await vi.advanceTimersByTimeAsync(0);
      expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 2, height: 300 });
      await vi.advanceTimersByTimeAsync(299);
      expect(held()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(playing()).toBe(true);
    });

    // Review round 2: a render that never sends `drawn` (the frame has no width when it settles)
    // must not keep the answer at opacity 0 forever: a ceiling from the reveal plays it.
    it("plays after a ceiling from the reveal when drawn never goes out (zero width)", () => {
      vi.useFakeTimers();
      const { render, posted } = setup();
      inner(33);
      height(document.body, "scrollHeight", 33);
      render({ html: Q });
      vi.spyOn(window, "innerWidth", "get").mockReturnValue(0);
      height(document.body, "scrollHeight", 89);
      render({ html: Q, side: "answer", seq: 2 });
      expect(posted.some((m) => m.type === "drawn" && m.seq === 2)).toBe(false);
      vi.advanceTimersByTime(1799);
      expect(held()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(playing()).toBe(true);
      expect(anims.every((a) => a.plays === 1)).toBe(true);
    });

    it("with the frame's 20 px body margin, holds until the frame fits the content and both margins", () => {
      const { render, posted } = setup();
      frameStyles();
      reveal(render);
      expect(posted.at(-1)).toMatchObject({ type: "drawn", seq: 2, height: 129 });
      inner(127);
      window.dispatchEvent(new Event("resize"));
      expect(held()).toBe(true);
      inner(128);
      window.dispatchEvent(new Event("resize"));
      expect(playing()).toBe(true);
    });

    it("does not replay an animation that is no longer held (finished or idle)", () => {
      const { render } = setup();
      reveal(render);
      const [first, second] = anims;
      if (!first || !second) throw new Error("two reveal animations expected");
      first.playState = "finished";
      inner(89);
      window.dispatchEvent(new Event("resize"));
      expect(first.plays).toBe(0);
      expect(second.plays).toBe(1);
    });
  });

  it("autoplays at reveal and forwards keys during the fade", () => {
    const { render, audio, keys, setTrusted } = setup();
    const avTags = [{ kind: "sound", filename: "x.mp3" }] as const;
    render({ html: Q });
    render({ html: Q, side: "answer", seq: 2, autoplay: true, avTags: [...avTags] });
    expect(audio.played).toEqual(["x.mp3"]);
    setTrusted(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true }));
    expect(keys.at(-1)).toMatchObject({ type: "key", key: "3" });
  });
});
