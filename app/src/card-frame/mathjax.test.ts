import { createMathLoader } from "./mathjax";

interface Config {
  tex: { require: { defaultAllow: boolean } };
  startup: { typeset: boolean; ready: () => void; defaultReady?: () => void };
}
const config = () => (window as unknown as { MathJax: Config }).MathJax;
const scripts = () => document.head.querySelectorAll("script");

describe("MathJax loader (MATHJAX)", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
  });

  it("loads one script however often it is asked, from its own URL whatever the base", async () => {
    document.head.innerHTML = '<base href="http://media.example/">';
    const math = createMathLoader(document);
    expect(scripts()).toHaveLength(0);
    const first = math.load();
    void math.load();
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]?.src).toMatch(/\/tex-svg-full\.js$/);
    expect(scripts()[0]?.src).not.toContain("media.example");
    expect(math.api()).toBeUndefined();
    const { startup, tex } = config();
    expect(startup.typeset).toBe(false);
    expect(tex.require.defaultAllow).toBe(false);
    startup.defaultReady = vi.fn();
    startup.ready();
    await first;
    expect(startup.defaultReady).toHaveBeenCalledOnce();
    expect(math.api()).toBe(config());
  });

  it("resolves without MathJax when the file fails", async () => {
    const math = createMathLoader(document, "/missing.js");
    const loading = math.load();
    scripts()[0]?.dispatchEvent(new Event("error"));
    await loading;
    expect(math.api()).toBeUndefined();
  });

  it("does not hold a card for a file that never answers", async () => {
    vi.useFakeTimers();
    try {
      const loading = createMathLoader(document, "/slow.js").load();
      await vi.advanceTimersByTimeAsync(5000);
      await loading;
    } finally {
      vi.useRealTimers();
    }
  });
});
