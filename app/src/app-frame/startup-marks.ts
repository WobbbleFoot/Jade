/**
 * Startup performance marks (SIZE-2), for the cold-start budget in ARCHITECTURE §7 ("cold start →
 * deck list interactive"). Each is recorded once per page, on the User Timing timeline:
 *
 *   athena:boot          the entry module starts running
 *   athena:frame         the app frame (sidebar + toolbar) has committed
 *   athena:first-screen  the first screen has its data (Today's deck list is about to render)
 *
 * Read them with `performance.getEntriesByType("mark")`; `startTime` is milliseconds since the
 * page's navigation start, which in the app is shortly after the window is created.
 */
export type StartupMark = "boot" | "frame" | "first-screen";

const recorded = new Set<StartupMark>();

export function markStartup(mark: StartupMark): void {
  if (recorded.has(mark)) return;
  recorded.add(mark);
  performance.mark(`athena:${mark}`);
}
