import {
  createWebSpeechTts,
  pickVoice,
  rateFor,
  type SynthLike,
  toBcp47,
  VOICES_WAIT_MS,
  type VoiceLike,
  voicesByLanguage,
} from "./tts";

const VOICES: VoiceLike[] = [
  { name: "Samantha", lang: "en-US", localService: true },
  { name: "Daniel", lang: "en-GB", default: true },
  { name: "Alex", lang: "en-US" },
  { name: "Kyoko", lang: "ja-JP" },
  { name: "Monica", lang: "es_ES" },
];

interface FakeUtterance {
  text: string;
  lang: string;
  voice: VoiceLike | null;
  rate: number;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

function fakeSynth(voices: VoiceLike[] = VOICES) {
  const spoken: FakeUtterance[] = [];
  const listeners = new Set<() => void>();
  let list = voices;
  const cancel = vi.fn();
  const synth: SynthLike = {
    getVoices: () => list,
    speak: (u) => {
      spoken.push(u as unknown as FakeUtterance);
    },
    cancel,
    addEventListener: (_t, l) => {
      listeners.add(l);
    },
    removeEventListener: (_t, l) => {
      listeners.delete(l);
    },
  };
  const utterance = (text: string) =>
    ({
      text,
      lang: "",
      voice: null,
      rate: 1,
      onend: null,
      onerror: null,
    }) as unknown as SpeechSynthesisUtterance;
  return {
    synth,
    cancel,
    spoken,
    utterance,
    loadVoices: (v: VoiceLike[]) => {
      list = v;
      for (const l of [...listeners]) l();
    },
  };
}

describe("tts tag options (ANALYSIS §10 `tts` filter)", () => {
  it("normalises tag languages to BCP 47", () => {
    expect(toBcp47("en_US")).toBe("en-US");
    expect(toBcp47("pt_br")).toBe("pt-BR");
    expect(toBcp47("ja")).toBe("ja");
    expect(toBcp47("zh_Hant_TW")).toBe("zh-Hant-TW");
  });

  it("prefers the first listed voice that is installed for the language", () => {
    expect(pickVoice(VOICES, "en_US", ["Missing", "Alex", "Samantha"])?.name).toBe("Alex");
    // A preferred voice of another language is ignored.
    expect(pickVoice(VOICES, "en_US", ["Kyoko"])?.name).toBe("Samantha");
  });

  it("falls back to the exact language, then the base language, else none", () => {
    expect(pickVoice(VOICES, "en_US")?.name).toBe("Samantha");
    expect(pickVoice(VOICES, "en_AU")?.name).toBe("Daniel");
    expect(pickVoice(VOICES, "es_ES")?.name).toBe("Monica");
    expect(pickVoice(VOICES, "fr_FR")).toBeNull();
  });

  it("maps speed to a Web Speech rate", () => {
    expect(rateFor(null)).toBe(1);
    expect(rateFor(1.5)).toBe(1.5);
    expect(rateFor(0)).toBe(1);
    expect(rateFor(50)).toBe(10);
  });

  it("groups voices by language for the Settings list", () => {
    const groups = voicesByLanguage(VOICES);
    expect([...groups.keys()]).toEqual(["en-GB", "en-US", "es-ES", "ja-JP"]);
    expect(groups.get("en-US")?.map((v) => v.name)).toEqual(["Alex", "Samantha"]);
  });
});

describe("Web Speech engine", () => {
  it("speaks with the chosen voice, language and rate, then reports done", () => {
    const f = fakeSynth();
    const tts = createWebSpeechTts({ synth: f.synth, utterance: f.utterance });
    const done = vi.fn();
    tts.speak({ text: " hola ", lang: "es_ES", voices: [], speed: 0.8 }, done);
    const u = f.spoken[0];
    expect(u).toMatchObject({ text: "hola", lang: "es-ES", rate: 0.8 });
    expect(u?.voice?.name).toBe("Monica");
    expect(done).not.toHaveBeenCalled();
    u?.onend?.();
    u?.onend?.();
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith("spoken");
  });

  it("skips gracefully when no voice exists, and says so", () => {
    const f = fakeSynth();
    const onUnavailable = vi.fn();
    const tts = createWebSpeechTts({ synth: f.synth, utterance: f.utterance, onUnavailable });
    const done = vi.fn();
    tts.speak({ text: "bonjour", lang: "fr_FR", voices: [], speed: null }, done);
    expect(done).toHaveBeenCalledWith("unavailable");
    expect(onUnavailable).toHaveBeenCalledWith(expect.objectContaining({ lang: "fr_FR" }));
    expect(f.spoken).toHaveLength(0);
  });

  // SEC-CARD-NET r3: on Windows the WebRTC block sends the webview's traffic to a dead proxy, so an
  // online voice can't speak there.
  const ONLINE: VoiceLike = { name: "Aria Online", lang: "en-US", localService: false };
  const LOCAL: VoiceLike = { name: "Zira", lang: "en-US", localService: true };
  const REQ = { text: "hi", lang: "en_US", voices: ["Aria Online"], speed: null };

  it("skips a preferred online voice for a local one on Windows", () => {
    const f = fakeSynth([ONLINE, LOCAL]);
    const tts = createWebSpeechTts({ synth: f.synth, utterance: f.utterance, platform: "win" });
    tts.speak(REQ, vi.fn());
    expect(f.spoken.map((u) => u.voice?.name)).toEqual(["Zira"]);
  });

  it("reports unavailable on Windows when only online voices fit", () => {
    const f = fakeSynth([ONLINE, { name: "Hedda", lang: "de-DE", localService: true }]);
    const onUnavailable = vi.fn();
    const tts = createWebSpeechTts({
      synth: f.synth,
      utterance: f.utterance,
      platform: "win",
      onUnavailable,
    });
    const done = vi.fn();
    tts.speak(REQ, done);
    expect(done).toHaveBeenCalledWith("unavailable");
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(f.spoken).toHaveLength(0);
  });

  it.each(["mac", "linux"] as const)("still uses a preferred online voice on %s", (platform) => {
    const f = fakeSynth([ONLINE, LOCAL]);
    const tts = createWebSpeechTts({ synth: f.synth, utterance: f.utterance, platform });
    tts.speak(REQ, vi.fn());
    expect(f.spoken.map((u) => u.voice?.name)).toEqual(["Aria Online"]);
  });

  it("skips when the platform has no synthesiser", () => {
    const tts = createWebSpeechTts({ synth: null });
    const done = vi.fn();
    tts.speak({ text: "hi", lang: "en_US", voices: [], speed: null }, done);
    expect(done).toHaveBeenCalledWith("unavailable");
  });

  it("waits for lazily loaded voices", () => {
    vi.useFakeTimers();
    try {
      const f = fakeSynth([]);
      const tts = createWebSpeechTts({ synth: f.synth, utterance: f.utterance });
      const done = vi.fn();
      tts.speak({ text: "hi", lang: "en_US", voices: [], speed: null }, done);
      expect(f.spoken).toHaveLength(0);
      f.loadVoices(VOICES);
      expect(f.spoken[0]?.voice?.name).toBe("Samantha");
      // No voices ever: gives up after the wait.
      const g = fakeSynth([]);
      const tts2 = createWebSpeechTts({ synth: g.synth, utterance: g.utterance });
      const done2 = vi.fn();
      tts2.speak({ text: "hi", lang: "en_US", voices: [], speed: null }, done2);
      vi.advanceTimersByTime(VOICES_WAIT_MS);
      expect(done2).toHaveBeenCalledWith("unavailable");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stop cancels speech and ignores the cancelled utterance's callbacks", () => {
    const f = fakeSynth();
    const tts = createWebSpeechTts({ synth: f.synth, utterance: f.utterance });
    const done = vi.fn();
    tts.speak({ text: "hi", lang: "en_US", voices: [], speed: null }, done);
    tts.stop();
    expect(f.cancel).toHaveBeenCalled();
    f.spoken[0]?.onerror?.({ error: "interrupted" });
    expect(done).not.toHaveBeenCalled();
  });

  it("reports synthesis errors so the playlist moves on", () => {
    const f = fakeSynth();
    const tts = createWebSpeechTts({ synth: f.synth, utterance: f.utterance });
    const done = vi.fn();
    tts.speak({ text: "hi", lang: "en_US", voices: [], speed: null }, done);
    f.spoken[0]?.onerror?.({ error: "synthesis-failed" });
    expect(done).toHaveBeenCalledWith("error");
  });
});
