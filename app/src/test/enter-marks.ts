/**
 * Test helper for the screens' entrance marks (DESIGN_SYSTEM §2.5, NAV-JITTER), shared by the
 * Today, Decks and Deck screen tests.
 */

/**
 * Records every `data-enter` added to, changed on or removed from an element already on screen.
 * A step rises on insertion only (§2.5); one an element gains later restarts its rise under
 * `html[data-nav="forward"]`, so content already visible snaps out and rises again (NAV-JITTER).
 * Attributes only: a marked element that is replaced (remounted) is inserted again and replays
 * its rise, so the tests also check the marked element is the same node before and after.
 */
export function watchLateEnterMarks(): () => string[] {
  const records: MutationRecord[] = [];
  // The callback drains the queue as it runs, so the records are kept here as they arrive.
  const observer = new MutationObserver((batch) => records.push(...batch));
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["data-enter"],
    attributeOldValue: true,
  });
  return () => {
    records.push(...observer.takeRecords());
    observer.disconnect();
    return records.map((r) => {
      const el = r.target as Element;
      const name = el.getAttribute("aria-label") ?? el.textContent.slice(0, 24);
      return `<${el.tagName.toLowerCase()}> ${name}: ${r.oldValue ?? "none"} -> ${el.getAttribute("data-enter") ?? "none"}`;
    });
  };
}

/** The element carrying entrance step `step` now (`data-enter`), if any. */
export const enterStep = (step: number): Element | null =>
  document.querySelector(`[data-enter="${String(step)}"]`);
