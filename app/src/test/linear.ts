import { expect } from "vitest";

const SMALL = 6_000;
/** Eight times the text: a linear pattern takes about 8 times as long, a quadratic one 64 times. */
const FACTOR = 8;

/** `unit` repeated up to exactly `size` characters. */
export function filled(unit: string, size: number): string {
  return unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
}

/**
 * Fails when `run` grows faster than its input: it is timed on one text and on one eight times
 * as long. The bound is halfway (three times the linear growth) plus 50 ms for a busy machine,
 * and the best of three tries counts, so load alone can't fail it.
 */
export function expectLinear(
  text: (size: number) => string,
  run: (text: string) => unknown,
  small = SMALL,
): void {
  const time = (input: string) => {
    const start = performance.now();
    run(input);
    return performance.now() - start;
  };
  const [shorter, longer] = [text(small), text(small * FACTOR)];
  run(shorter);
  let over = Infinity;
  for (let i = 0; i < 3 && over > 0; i += 1) {
    const base = time(shorter);
    over = Math.min(over, time(longer) - (3 * FACTOR * base + 50));
  }
  expect(over, "milliseconds over the linear bound").toBeLessThanOrEqual(0);
}

/** `count` texts of up to `length` pieces drawn from `pieces`, the same ones on every run. */
export function* samples(pieces: readonly string[], count: number, length: number) {
  let seed = 1;
  const next = (n: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % n;
  };
  for (let i = 0; i < count; i += 1) {
    yield Array.from({ length: next(length + 1) }, () => pieces[next(pieces.length)] ?? "").join(
      "",
    );
  }
}
