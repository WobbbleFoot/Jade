/**
 * ProgressRing's sweep (DESIGN_SYSTEM §3 "Progress ring", §2.5; AW-REF-c2): with `sweepFrom` the
 * ring turns from the old value to the new one by transform only, in at most `dur.moment`;
 * under Reduce Motion it crossfades in 150 ms. Without it the ring shows its value at once.
 */
import { act, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { durationMs } from "../motion";
import { renderThemed, type ThemedRenderOptions } from "../testing";
import { ProgressRing } from "./Progress";

/** Renders, then lets the next frame run: the sweep starts there (its old state is the first paint). */
async function sweep(ui: ReactElement, options?: ThemedRenderOptions) {
  const result = renderThemed(ui, options);
  await act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );
  return result;
}

const ring = (name = "Today") => screen.getByRole("progressbar", { name });
const half = (root: Element, side: "right" | "left") =>
  root.querySelector<HTMLElement>(`[data-ring-half="${side}"]`);
const moving = (root: Element) => [...root.querySelectorAll<HTMLElement>("[data-ring-moving]")];

/** `rotate(90deg)` → 90. */
function angle(el: HTMLElement | null): number {
  const match = /rotate\((-?[\d.]+)deg\)/.exec(el?.style.transform ?? "");
  if (!match) throw new Error(`no rotate in "${el?.style.transform ?? "(missing)"}"`);
  return Number(match[1]);
}

/** A time var written as `calc(var(--motion-dur-moment) * 0.25)` → milliseconds. */
function ms(el: HTMLElement | null, name: string): number {
  const value = el?.style.getPropertyValue(name) ?? "";
  const match = /^calc\(var\(--motion-dur-moment\) \* ([\d.]+)\)$/.exec(value);
  if (!match) throw new Error(`${name} is not a share of --motion-dur-moment: "${value}"`);
  return Number(match[1]) * durationMs.moment;
}

/** Angles each half turns to: the right half carries 0–50 %, the left half 50–100 %. */
const expected = (p: number) => ({
  right: Math.min(p, 0.5) * 360,
  left: Math.max(0, p - 0.5) * 360,
});

describe("ProgressRing sweep", () => {
  it("without sweepFrom nothing moves: the static arc, no transition (Today unchanged)", async () => {
    await sweep(<ProgressRing label="Today" value={6} max={14} size="xl" />);
    const root = ring();
    expect(moving(root)).toHaveLength(0);
    expect(root.querySelector("[data-ring-half]")).toBeNull();
    expect(root.innerHTML).not.toMatch(/transition|duration-/);
    expect(root.querySelectorAll("circle")).toHaveLength(2);
  });

  it("aria-valuenow is the new value at once", () => {
    renderThemed(<ProgressRing label="Today" value={7} max={10} sweepFrom={0.2} />);
    expect(ring()).toHaveAttribute("aria-valuenow", "7");
  });

  it("aria-valuenow is the new value at once under Reduce Motion", () => {
    renderThemed(<ProgressRing label="Today" value={7} max={10} sweepFrom={0.2} />, {
      system: { reduceMotion: true },
    });
    expect(ring()).toHaveAttribute("aria-valuenow", "7");
  });

  it("moves by transform only: no dash offset, size or offset animates", async () => {
    await sweep(<ProgressRing label="Today" value={70} sweepFrom={0.2} size="xl" />);
    const root = ring();
    const parts = moving(root);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const el of parts) {
      expect(el.className).toMatch(/\btransition-\[transform\]/);
      for (const list of el.className.matchAll(/transition-\[([^\]]+)\]/g)) {
        expect(list[1]).toBe("transform");
      }
      expect(el.style.transform).toMatch(/^rotate\(/);
      for (const prop of ["width", "height", "top", "left", "right", "bottom"] as const) {
        expect(el.style[prop]).toBe("");
      }
    }
    expect(root.innerHTML).not.toMatch(/stroke-dashoffset|strokeDashoffset/);
  });

  it("the sweep takes at most dur.moment (400 ms) and starts within 100 ms", async () => {
    for (const [from, to] of [
      [0.2, 0.7],
      [0.7, 0.2],
      [0, 1],
      [1, 0],
      [0.1, 0.3],
      [0.6, 0.9],
    ] as const) {
      const { unmount } = await sweep(
        <ProgressRing label="Today" value={to} max={1} sweepFrom={from} />,
      );
      const root = ring();
      let start = Infinity;
      let end = 0;
      for (const side of ["right", "left"] as const) {
        const el = half(root, side);
        const delay = ms(el, "--ring-delay");
        const dur = ms(el, "--ring-dur");
        expect(el).toHaveClass("duration-(--ring-dur)", "delay-(--ring-delay)");
        if (dur > 0) start = Math.min(start, delay);
        end = Math.max(end, delay + dur);
      }
      expect(start).toBeLessThanOrEqual(100);
      expect(end).toBeLessThanOrEqual(durationMs.moment);
      expect(end).toBeGreaterThan(0);
      unmount();
    }
  });

  it("crossing 50 % upwards: the right half turns first, then the left half starts", async () => {
    await sweep(<ProgressRing label="Today" value={0.7} max={1} sweepFrom={0.2} />);
    const right = half(ring(), "right");
    const left = half(ring(), "left");
    expect(ms(right, "--ring-delay")).toBe(0);
    expect(ms(left, "--ring-delay")).toBeCloseTo(ms(right, "--ring-dur"), 5);
    // The last leg lands on ease-out; the first keeps a constant speed into the seam.
    expect(left?.style.getPropertyValue("--ring-ease")).toBe("var(--motion-ease-out)");
    expect(right?.style.getPropertyValue("--ring-ease")).toBe("var(--motion-ease-linear)");
  });

  it("crossing 50 % downwards: the left half unwinds first, then the right half", async () => {
    await sweep(<ProgressRing label="Today" value={0.2} max={1} sweepFrom={0.7} />);
    const right = half(ring(), "right");
    const left = half(ring(), "left");
    expect(ms(left, "--ring-delay")).toBe(0);
    expect(ms(right, "--ring-delay")).toBeCloseTo(ms(left, "--ring-dur"), 5);
    expect(right?.style.getPropertyValue("--ring-ease")).toBe("var(--motion-ease-out)");
  });

  it("a sweep within one half turns only that half, on ease-out, for the whole duration", async () => {
    await sweep(<ProgressRing label="Today" value={0.4} max={1} sweepFrom={0.1} />);
    const right = half(ring(), "right");
    expect(ms(right, "--ring-dur")).toBe(durationMs.moment);
    expect(ms(half(ring(), "left"), "--ring-dur")).toBe(0);
    expect(right?.style.getPropertyValue("--ring-ease")).toBe("var(--motion-ease-out)");
  });

  const values = [0, 0.49, 0.5, 0.51, 1];
  const pairs = values.flatMap((a) => values.map((b) => [a, b] as const));
  it.each(pairs)("%s → %s ends at the right angles", async (from, to) => {
    await sweep(<ProgressRing label="Today" value={to} max={1} sweepFrom={from} />);
    const root = ring();
    const want = expected(to);
    expect(angle(half(root, "right"))).toBeCloseTo(want.right, 5);
    expect(angle(half(root, "left"))).toBeCloseTo(want.left, 5);
    // The round leading end rides both halves' turns: right turn, then left turn.
    const capOuter = root.querySelector<HTMLElement>("[data-ring-cap='right']");
    const capInner = root.querySelector<HTMLElement>("[data-ring-cap='left']");
    expect(angle(capOuter)).toBeCloseTo(want.right, 5);
    expect(angle(capInner)).toBeCloseTo(want.left, 5);
    expect(capInner?.parentElement).toBe(capOuter);
    // An empty ring shows no arc once settled, as the static ring.
    const arc = root.querySelector<HTMLElement>("[data-ring-arc]");
    expect(arc?.style.opacity).toBe(to > 0 ? "1" : "0");
  });

  it.each(pairs)("%s → %s starts at the old angles (first paint)", (from, to) => {
    const html = renderToStaticMarkup(
      <ProgressRing label="Today" value={to} max={1} sweepFrom={from} />,
    );
    const host = document.createElement("div");
    host.innerHTML = html;
    const want = expected(from);
    expect(angle(half(host, "right"))).toBeCloseTo(want.right, 5);
    expect(angle(half(host, "left"))).toBeCloseTo(want.left, 5);
    expect(host.querySelector<HTMLElement>("[data-ring-arc]")?.style.opacity).toBe(
      from > 0 ? "1" : "0",
    );
  });

  it("the arc keeps the success colour, the track and the stroke of its size", async () => {
    await sweep(<ProgressRing label="Today" value={0.7} max={1} sweepFrom={0.2} size="xl" />);
    const root = ring();
    expect(root).toHaveClass("size-20");
    const track = root.querySelector("circle");
    expect(track).toHaveClass("stroke-fill-3", "contrast-more:stroke-control-border");
    expect(track).toHaveAttribute("stroke-width", "1.4");
    const strokes = root.querySelectorAll("[data-ring-arc] path, [data-ring-arc] circle");
    expect(strokes.length).toBeGreaterThan(0);
    for (const el of strokes) {
      expect(el.getAttribute("class") ?? "").toMatch(/(stroke|fill)-success-text/);
    }
  });

  it("the number inside does not move", async () => {
    await sweep(
      <ProgressRing label="Today" value={0.7} max={1} sweepFrom={0.2} size="xl">
        <span>7</span>
      </ProgressRing>,
    );
    const centre = ring().querySelector<HTMLElement>("[data-ring-centre]");
    expect(centre).toHaveTextContent("7");
    expect(centre?.closest("[data-ring-moving]")).toBeNull();
    expect(centre?.className).not.toMatch(/transition/);
  });

  describe("under Reduce Motion", () => {
    const reduced = { system: { reduceMotion: true } } as const;

    it("crossfades the old ring into the new one in 150 ms, nothing turns", async () => {
      await sweep(<ProgressRing label="Today" value={0.7} max={1} sweepFrom={0.2} />, reduced);
      const root = ring();
      expect(moving(root)).toHaveLength(0);
      expect(root.querySelector("[data-ring-half]")).toBeNull();
      expect(root.innerHTML).not.toMatch(/rotate\(|transition-\[transform\]/);
      const before = root.querySelector<HTMLElement>("[data-ring-layer='old']");
      const after = root.querySelector<HTMLElement>("[data-ring-layer='new']");
      for (const layer of [before, after]) {
        expect(layer).toHaveClass("transition-[opacity]", "duration-(--motion-dur-crossfade)");
      }
      expect(before?.style.opacity).toBe("0");
      expect(after?.style.opacity).toBe("1");
      expect(durationMs.crossfade).toBe(150);
    });

    it("starts on the old ring, then fades to the new one", async () => {
      renderThemed(<ProgressRing label="Today" value={0.7} max={1} sweepFrom={0.2} />, reduced);
      const layer = (name: string) =>
        ring().querySelector<HTMLElement>(`[data-ring-layer='${name}']`)?.style.opacity;
      expect([layer("old"), layer("new")]).toEqual(["1", "0"]);
      await act(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              resolve();
            });
          }),
      );
      expect([layer("old"), layer("new")]).toEqual(["0", "1"]);
    });

    it("from or to empty, the empty side draws no arc", async () => {
      await sweep(<ProgressRing label="Today" value={0} max={1} sweepFrom={0.5} />, reduced);
      const root = ring();
      expect(root.querySelector("[data-ring-layer='old'] circle")).not.toBeNull();
      expect(root.querySelector("[data-ring-layer='new'] circle")).toBeNull();
    });
  });
});
