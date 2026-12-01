import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  APPEARANCE_STORAGE_KEY,
  createLocalAppearanceStorage,
  createMemoryAppearanceStorage,
  createSystemAppearanceSource,
  DEFAULT_APPEARANCE,
  detectPlatform,
  NO_SYSTEM_PREFERENCES,
  resolveAppearance,
  type SystemAppearance,
  type SystemAppearanceSource,
  ThemeProvider,
  useAppearance,
  type WindowThemeSource,
} from ".";

/** A controllable OS. */
function fakeSystem(initial: Partial<SystemAppearance> = {}) {
  let state: SystemAppearance = { ...NO_SYSTEM_PREFERENCES, ...initial };
  const listeners = new Set<() => void>();
  const source: SystemAppearanceSource = {
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return {
    source,
    set(change: Partial<SystemAppearance>) {
      state = { ...state, ...change };
      act(() => {
        for (const fn of listeners) fn();
      });
    },
  };
}

function Probe() {
  const { resolved, setPreferences, resetPreferences } = useAppearance();
  return (
    <div>
      <output aria-label="scheme">{resolved.scheme}</output>
      <button
        type="button"
        onClick={() => {
          setPreferences({ colorScheme: "dark", accent: "green", textSize: "xlarge" });
        }}
      >
        customise
      </button>
      <button
        type="button"
        onClick={() => {
          setPreferences({ reduceMotion: "off", reduceTransparency: "on", increaseContrast: "on" });
        }}
      >
        overrides
      </button>
      <button
        type="button"
        onClick={() => {
          // Untrusted input (e.g. from IPC) must never put the UI in an invalid state.
          setPreferences(JSON.parse('{"accent":"neon","textSize":"huge"}') as never);
        }}
      >
        invalid
      </button>
      <button type="button" onClick={resetPreferences}>
        reset
      </button>
    </div>
  );
}

const html = () => document.documentElement;

afterEach(() => {
  html().className = "";
  delete html().dataset["accent"];
  delete html().dataset["textSize"];
  localStorage.clear();
});

describe("ThemeProvider", () => {
  it("follows the OS light scheme by default and sets platform, accent and text size", () => {
    const os = fakeSystem();
    render(
      <ThemeProvider source={os.source} platform="linux" storage={createMemoryAppearanceStorage()}>
        <Probe />
      </ThemeProvider>,
    );
    expect(html()).toHaveClass("theme-light", "platform-linux");
    expect(html()).not.toHaveClass("theme-dark", "reduce-motion", "contrast-more");
    expect(html().dataset["accent"]).toBe("glaukos");
    expect(html().dataset["textSize"]).toBe("default");
  });

  it("follows live OS changes for scheme, motion, transparency and contrast", () => {
    const os = fakeSystem();
    render(
      <ThemeProvider source={os.source} platform="mac" storage={createMemoryAppearanceStorage()}>
        <Probe />
      </ThemeProvider>,
    );
    os.set({ dark: true, reduceMotion: true, reduceTransparency: true, increaseContrast: true });
    expect(html()).toHaveClass(
      "theme-dark",
      "reduce-motion",
      "reduce-transparency",
      "contrast-more",
      "platform-mac",
    );
    expect(html()).not.toHaveClass("theme-light");
    expect(screen.getByLabelText("scheme")).toHaveTextContent("dark");
    os.set({ dark: false, reduceMotion: false });
    expect(html()).toHaveClass("theme-light");
    expect(html()).not.toHaveClass("reduce-motion");
  });

  it("explicit preferences override the OS, persist, and reset back to System", async () => {
    const os = fakeSystem({ reduceMotion: true });
    const storage = createMemoryAppearanceStorage();
    render(
      <ThemeProvider source={os.source} platform="win" storage={storage}>
        <Probe />
      </ThemeProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "customise" }));
    expect(html()).toHaveClass("theme-dark");
    expect(html().dataset["accent"]).toBe("green");
    expect(html().dataset["textSize"]).toBe("xlarge");

    await user.click(screen.getByRole("button", { name: "overrides" }));
    expect(html()).not.toHaveClass("reduce-motion");
    expect(html()).toHaveClass("reduce-transparency", "contrast-more");
    expect(storage.load()).toMatchObject({
      colorScheme: "dark",
      accent: "green",
      textSize: "xlarge",
      reduceMotion: "off",
      reduceTransparency: "on",
      increaseContrast: "on",
    });

    await user.click(screen.getByRole("button", { name: "reset" }));
    expect(storage.load()).toEqual(DEFAULT_APPEARANCE);
    expect(html()).toHaveClass("theme-light", "reduce-motion");
  });

  it("rejects invalid preference values field by field", async () => {
    const storage = createMemoryAppearanceStorage({ accent: "pink" });
    render(
      <ThemeProvider source={fakeSystem().source} platform="linux" storage={storage}>
        <Probe />
      </ThemeProvider>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "invalid" }));
    expect(html().dataset["accent"]).toBe("pink");
    expect(html().dataset["textSize"]).toBe("default");
  });

  it("restores preferences from localStorage and survives corrupt data", () => {
    localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ colorScheme: "dark", accent: "graphite", textSize: "small", extra: 1 }),
    );
    const { unmount } = render(
      <ThemeProvider source={fakeSystem().source} platform="linux">
        <Probe />
      </ThemeProvider>,
    );
    expect(html()).toHaveClass("theme-dark");
    expect(html().dataset["accent"]).toBe("graphite");
    unmount();

    localStorage.setItem(APPEARANCE_STORAGE_KEY, "{not json");
    expect(createLocalAppearanceStorage().load()).toEqual(DEFAULT_APPEARANCE);
  });

  it("does not touch the DOM when root is null", () => {
    render(
      <ThemeProvider source={fakeSystem({ dark: true }).source} platform="mac" root={null}>
        <Probe />
      </ThemeProvider>,
    );
    expect(html().className).toBe("");
    expect(screen.getByLabelText("scheme")).toHaveTextContent("dark");
  });

  it("useAppearance outside the provider fails loudly", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/inside <ThemeProvider>/);
  });
});

describe("resolveAppearance", () => {
  it("maps text sizes to the §2.2 factors", () => {
    const factor = (textSize: "small" | "default" | "large" | "xlarge") =>
      resolveAppearance({ ...DEFAULT_APPEARANCE, textSize }, NO_SYSTEM_PREFERENCES, "linux")
        .textScale;
    expect([factor("small"), factor("default"), factor("large"), factor("xlarge")]).toEqual([
      0.92, 1, 1.12, 1.25,
    ]);
  });
});

/** A minimal MediaQueryList whose `matches` the test controls. */
function fakeMatchMedia(initial: Record<string, boolean>) {
  const lists = new Map<string, { list: MediaQueryList; listeners: Set<() => void> }>();
  const matchMedia = (query: string): MediaQueryList => {
    const existing = lists.get(query);
    if (existing) return existing.list;
    const listeners = new Set<() => void>();
    const list = {
      media: query,
      matches: initial[query] ?? false,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    } as unknown as MediaQueryList;
    lists.set(query, { list, listeners });
    return list;
  };
  const set = (query: string, matches: boolean) => {
    const entry = lists.get(query);
    if (!entry) throw new Error(`query never requested: ${query}`);
    (entry.list as { matches: boolean }).matches = matches;
    for (const fn of entry.listeners) fn();
  };
  const listenerCount = () => [...lists.values()].reduce((n, e) => n + e.listeners.size, 0);
  return { matchMedia, set, listenerCount };
}

describe("createSystemAppearanceSource", () => {
  it("reads prefers-* media queries and notifies on change", () => {
    const mm = fakeMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    const source = createSystemAppearanceSource({ matchMedia: mm.matchMedia });
    expect(source.get()).toEqual({ ...NO_SYSTEM_PREFERENCES, reduceMotion: true });

    const onChange = vi.fn();
    const unsubscribe = source.subscribe(onChange);
    const before = source.get();
    mm.set("(prefers-color-scheme: dark)", true);
    mm.set("(prefers-contrast: more)", true);
    mm.set("(prefers-reduced-transparency: reduce)", true);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(source.get()).toEqual({
      dark: true,
      reduceMotion: true,
      reduceTransparency: true,
      increaseContrast: true,
    });
    expect(source.get()).not.toBe(before);
    expect(source.get()).toBe(source.get());

    unsubscribe();
    expect(mm.listenerCount()).toBe(0);
  });

  it("lets the Tauri window theme override prefers-color-scheme", async () => {
    const mm = fakeMatchMedia({ "(prefers-color-scheme: dark)": false });
    let emit: ((theme: "light" | "dark") => void) | undefined;
    const unlisten = vi.fn();
    const windowTheme: WindowThemeSource = {
      current: () => Promise.resolve("dark"),
      onChange: (handler) => {
        emit = handler;
        return Promise.resolve(unlisten);
      },
    };
    const source = createSystemAppearanceSource({ matchMedia: mm.matchMedia, windowTheme });
    const onChange = vi.fn();
    const unsubscribe = source.subscribe(onChange);
    await vi.waitFor(() => {
      expect(source.get().dark).toBe(true);
    });
    emit?.("light");
    expect(source.get().dark).toBe(false);
    unsubscribe();
    await vi.waitFor(() => {
      expect(unlisten).toHaveBeenCalled();
    });
  });
});

describe("detectPlatform", () => {
  it.each([
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", "mac"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120.0", "win"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15", "linux"],
    ["", "linux"],
  ])("%s → %s", (userAgent, expected) => {
    expect(detectPlatform({ userAgent })).toBe(expected);
  });
});
