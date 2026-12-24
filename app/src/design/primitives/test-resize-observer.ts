/**
 * A `ResizeObserver` for tests (jsdom has none): it reports a size when the test says so, and only
 * for what it was asked to observe, as the browser's does. Set `all = []` before each test.
 */
export class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  readonly observed = new Set<Element>();
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this);
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    this.observed.clear();
  }
  /** The browser's report for `target`: its border box is `height` px tall. */
  static report(target: Element, height: number) {
    const entry = { target, borderBoxSize: [{ blockSize: height, inlineSize: 800 }] };
    for (const observer of FakeResizeObserver.all)
      if (observer.observed.has(target))
        observer.callback([entry as unknown as ResizeObserverEntry], observer);
  }
  static watching = (target: Element) =>
    FakeResizeObserver.all.filter((o) => o.observed.has(target)).length;
}
