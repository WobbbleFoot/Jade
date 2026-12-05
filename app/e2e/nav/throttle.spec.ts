/// <reference lib="dom" />
/**
 * Screen changes on a slow CPU (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade ladder";
 * AW-MOTION-b b4, Smoothness row 19), in the mock app with Chromium's CPU throttled 4×: a short
 * loop Today → deck → Back → Decks → Today, twice. It passes either way the device copes: the
 * ladder stays at full motion, or the probe's misses step it down (3 of the last 5). At whatever
 * level each change runs, the a5 navigation checks hold (screen-change.spec.ts): the change ends,
 * the new screen's h1 is shown, focus lands on it or stays in the frame, the frame's Loading…
 * never mounts, and Back restores the scroll. Each change's probe numbers (the dev build's
 * `[motion]` line) are recorded as test annotations. Every wait is for a state (E2E-NO-TIMEOUTS).
 */
import { type Page, expect, test } from "@playwright/test";
import { RESTORE_CAP_MS } from "../../src/app-frame/scroll-memory";
import { note, openSmooth, waitForScreen } from "../smooth/helpers";
import {
  MODULES,
  hoverAndDwell,
  installProbe,
  japaneseTile,
  readProbe,
  sidebarItem,
  toolbarBack,
} from "./helpers";

/** The ladder's key on the device (`design/frame-probe.ts` LADDER_KEY; that module needs a DOM). */
const LADDER_KEY = "jade.motion-ladder.v1";
/** The budget (`FRAME_WORST_MS`, `FRAME_MEDIAN_MS`): past either, a change missed. */
const WORST_MS = 34;
const MEDIAN_MS = 17;
const CPU_RATE = 4;
const LINE = /^\[motion\] screen (\S+)→(\S+) worst (\d+) ms median (\d+) ms level (\d)$/;

interface ProbeLine {
  from: string;
  to: string;
  worst: number;
  median: number;
  /** The ladder's level once the change was recorded. */
  level: number;
}

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "the CDP CPU throttle and view transitions: Chromium");
});

/** The device's ladder level; nothing stored is full motion (3). */
const ladderLevel = (page: Page) =>
  page.evaluate((key) => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "null") as { level?: unknown } | null;
      return typeof raw?.level === "number" ? raw.level : 3;
    } catch {
      return 3;
    }
  }, LADDER_KEY);

/** The current screen's scroller offset. */
const scrollTop = (page: Page, screen: string) =>
  page
    .getByRole("main", { name: screen })
    .locator("[data-screen-scroller]")
    .evaluate((el) => el.scrollTop);

interface Change {
  /** `from→to`, as the probe's line names it. */
  route: string;
  /** The screen it shows (its main's name). */
  screen: string;
  direction: "forward" | "back";
  go: () => Promise<void>;
}

test("row 19: on a 4× slower CPU every screen change holds, at full motion or a lower level", async ({
  page,
}) => {
  // Throttled, each step takes longer; every wait is still for a state.
  test.slow();
  const lines: ProbeLine[] = [];
  page.on("console", (msg) => {
    const m = LINE.exec(msg.text());
    if (!m) return;
    const [, from = "", to = "", worst, median, level] = m;
    lines.push({ from, to, worst: Number(worst), median: Number(median), level: Number(level) });
  });
  // A fresh device: full motion.
  await page.addInitScript((key) => {
    localStorage.removeItem(key);
  }, LADDER_KEY);
  await installProbe(page);
  // Short enough that Today scrolls, so Back has a position to restore.
  await openSmooth(page, { size: [1280, 420] });
  await waitForScreen(page, "Today");
  await expect(japaneseTile(page).name).toBeVisible();
  expect(await ladderLevel(page)).toBe(3);

  // Warm-up, unthrottled: the probe loads lazily at the first screen change, which is therefore
  // not timed (§2.5). Two sidebar changes load it and print one line; the loop counts from here.
  await sidebarItem(page, "Decks").click();
  await waitForScreen(page, "Decks");
  await sidebarItem(page, "Today").click();
  await waitForScreen(page, "Today");
  await expect.poll(() => lines.length, "the probe has loaded and timed a change").toBe(1);
  const linesBase = lines.length;
  const callsBase = (await readProbe(page)).calls.length;
  await expect(japaneseTile(page).name).toBeVisible();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });

  /** Where Today's list was when the tile was pressed: Back must bring it back there. */
  let pressedAt = 0;
  const loop: Change[] = [
    {
      route: "today→deck",
      screen: "Deck",
      direction: "forward",
      go: async () => {
        const scroller = page
          .getByRole("main", { name: "Today" })
          .locator("[data-screen-scroller]");
        await scroller.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        const tile = japaneseTile(page).name;
        await tile.scrollIntoViewIfNeeded();
        await scroller.evaluate((el) => {
          el.addEventListener(
            "pointerdown",
            () => {
              (window as Window & { __pressedAt?: number }).__pressedAt = el.scrollTop;
            },
            { capture: true, once: true },
          );
        });
        await hoverAndDwell(page, tile, MODULES.deck);
        await tile.click();
      },
    },
    {
      route: "deck→today",
      screen: "Today",
      direction: "back",
      go: () => toolbarBack(page).click(),
    },
    {
      route: "today→decks",
      screen: "Decks",
      direction: "forward",
      go: async () => {
        await hoverAndDwell(page, sidebarItem(page, "Decks"), MODULES.decks);
        await sidebarItem(page, "Decks").click();
      },
    },
    {
      route: "decks→today",
      screen: "Today",
      direction: "forward",
      go: () => sidebarItem(page, "Today").click(),
    },
  ];

  for (let round = 1; round <= 2; round++) {
    for (const change of loop) {
      const label = `round ${String(round)} ${change.route}`;
      const ranAt = await ladderLevel(page);
      const callsBefore = (await readProbe(page)).calls.length;
      await change.go();

      // The new screen is shown, with its h1 and its data.
      await waitForScreen(page, change.screen);
      // The change ended: every view transition started has finished.
      await expect
        .poll(async () => {
          const p = await readProbe(page);
          return p.calls.length === p.finished;
        }, `${label}: the change ends`)
        .toBe(true);

      const probe = await readProbe(page);
      // At the level it ran: a view transition from level 1 up, the plain swap at 0; level 1 is a
      // fade only (no direction mark, so nothing rises or settles).
      expect(
        probe.calls.length - callsBefore,
        `${label}: transitions at level ${String(ranAt)}`,
      ).toBe(ranAt > 0 ? 1 : 0);
      if (ranAt > 0) {
        expect(probe.calls.at(-1)?.nav ?? null, `${label}: direction mark`).toBe(
          ranAt > 1 ? change.direction : null,
        );
      }
      expect(
        probe.fallbacks.filter((call) => call > 0),
        `${label}: navigations during which the frame's Loading… mounted`,
      ).toEqual([]);

      // Focus: on the deck page's h1 after its tile (the pressed tile is gone, §4); after a frame
      // control (Back, a sidebar item) it may stay there, but it is never lost.
      const h1 = page.getByRole("main", { name: change.screen }).getByRole("heading", { level: 1 });
      if (change.route === "today→deck") await expect(h1.first()).toBeFocused();
      else {
        expect(
          await page.evaluate(() => document.activeElement !== document.body),
          `${label}: focus is somewhere`,
        ).toBe(true);
      }

      // Back restores Today where the tile was pressed (the restore retries up to its cap).
      if (change.direction === "back") {
        pressedAt =
          (await page.evaluate(() => (window as Window & { __pressedAt?: number }).__pressedAt)) ??
          0;
        await expect
          .poll(async () => Math.abs((await scrollTop(page, "Today")) - pressedAt), {
            message: `${label}: restored to within 2 px of ${String(pressedAt)}`,
            timeout: RESTORE_CAP_MS,
          })
          .toBeLessThanOrEqual(2);
      }

      // The probe's numbers: one line per animated change (none for the plain swap).
      await expect
        .poll(() => lines.length - linesBase, `${label}: the probe's dev line`)
        .toBe(probe.calls.length - callsBase);
      const line = ranAt > 0 ? lines.at(-1) : undefined;
      if (line) expect(`${line.from}→${line.to}`, `${label}: the line names it`).toBe(change.route);
      note("probe", {
        change: label,
        ranAt,
        worst: line?.worst ?? null,
        median: line?.median ?? null,
        level: line?.level ?? ranAt,
        pressedAt: change.direction === "back" ? pressedAt : undefined,
      });
    }
  }

  // Either outcome passes; the ladder's state must agree with what the probe measured.
  const level = await ladderLevel(page);
  const levels = lines.map((l) => l.level);
  expect(levels, "the ladder only steps down").toEqual([...levels].sort((a, b) => b - a));
  if (lines.length > 0)
    expect(lines.at(-1)?.level, "the stored level is the last line's").toBe(level);
  // The line rounds: a real 34.4 ms miss prints 34, so a printed value at the budget may be a miss.
  // Counted that way, `misses` is never below the true count.
  const misses = lines.filter((l) => l.worst >= WORST_MS || l.median >= MEDIAN_MS).length;
  // Each step down takes 3 misses (3 of the last 5, the window cleared after a step).
  expect(misses, `misses for ${String(3 - level)} step(s) down`).toBeGreaterThanOrEqual(
    3 * (3 - level),
  );
  note("ladder", { cpuRate: CPU_RATE, changes: lines.length, misses, level });
});
