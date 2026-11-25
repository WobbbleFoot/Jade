import { composite, contrastRatio, mixSrgb, parseColor, relativeLuminance } from "./color";

describe("parseColor", () => {
  it("parses 3-, 6- and 8-digit hex", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#007AFF")).toEqual({ r: 0, g: 122, b: 255, a: 1 });
    expect(parseColor("#00000080")).toEqual({ r: 0, g: 0, b: 0, a: 128 / 255 });
  });

  it("parses rgb() and rgba() in comma and space syntax", () => {
    expect(parseColor("rgba(60,60,67,0.64)")).toEqual({ r: 60, g: 60, b: 67, a: 0.64 });
    expect(parseColor("rgb(1 2 3 / 50%)")).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
    expect(parseColor("rgb(10, 20, 30)")).toEqual({ r: 10, g: 20, b: 30, a: 1 });
  });

  it("parses the transparent keyword", () => {
    expect(parseColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  it("rejects anything else", () => {
    expect(() => parseColor("var(--x)")).toThrow(/Unsupported colour/);
    expect(() => parseColor("#12")).toThrow(/Unsupported colour/);
  });
});

describe("contrast maths (WCAG 2.2 relative luminance)", () => {
  it("black on white is 21:1", () => {
    expect(contrastRatio(parseColor("#000"), parseColor("#fff"))).toBeCloseTo(21, 5);
  });

  it("is symmetric", () => {
    const a = parseColor("#007AFF");
    const b = parseColor("#F5F5F7");
    expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 10);
  });

  it("matches published reference values", () => {
    // #767676 on white is the classic lightest grey that passes AA (4.54:1).
    expect(contrastRatio(parseColor("#767676"), parseColor("#fff"))).toBeCloseTo(4.54, 2);
    // #007AFF on white is famously just under AA (≈ 4.02:1).
    expect(contrastRatio(parseColor("#007AFF"), parseColor("#fff"))).toBeCloseTo(4.02, 2);
    expect(relativeLuminance(parseColor("#ffffff"))).toBe(1);
  });
});

describe("compositing", () => {
  it("composites a translucent colour over an opaque backdrop", () => {
    const out = composite(parseColor("rgba(0,0,0,0.5)"), parseColor("#ffffff"));
    expect(out.a).toBe(1);
    expect(out.r).toBeCloseTo(127.5, 5);
  });

  it("an opaque foreground hides the backdrop", () => {
    expect(composite(parseColor("#123456"), parseColor("#fff"))).toEqual(parseColor("#123456"));
  });
});

describe("color-mix(in srgb)", () => {
  it("mixing with transparent scales alpha like the CSS spec", () => {
    const out = mixSrgb(parseColor("#007AFF"), 0.5, parseColor("transparent"));
    expect(out).toEqual({ r: 0, g: 122, b: 255, a: 0.5 });
  });

  it("mixes two opaque colours linearly", () => {
    const out = mixSrgb(parseColor("#000"), 0.25, parseColor("#fff"));
    expect(out.r).toBeCloseTo(191.25, 5);
    expect(out.a).toBe(1);
  });
});
