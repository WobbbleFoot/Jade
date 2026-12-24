/// <reference lib="dom" />
/**
 * Study's card changes and the frame probe (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade
 * ladder", §5.3 "Next card"; AW-MOTION-c-m2), in the mock app: twenty card changes (reveal, then
 * Again, so the long mock queue never runs out), each timed by the probe from the slot switch to
 * one frame after the next card's fade. Every faded change prints the dev build's
 * `[motion] card …` line; the lines' numbers are recorded as annotations. It passes either way the
 * device copes: the card level stays at the fade, or the probe's misses drop it to 0 (3 of the
 * last 5), after which the next card swaps in at once and nothing is timed. A stray miss that
 * never makes 3 of 5 is the ladder working, so the check replays the ladder's rule over the lines
 * rather than asking every change to be within the budget.
 *
 * The 1× test runs in the `chromium` and `webkit` projects; the 4× test needs the DevTools
 * protocol's CPU throttle (Chromium). Imports Playwright's own `test` (not `../impact`): the impact
 * recorder's coverage slows the page's JS, and this spec times frames. Every wait is for a state
 * (E2E-NO-TIMEOUTS).
 *
 * The second half (FRAME-PER-CARD): no card's scripts live on in a later card, the keys pressed in
 * a card are the ones that arrive, and fast answers on plain, picture and script cards lose no key,
 * show no blank card and stay under the budget.
 */
import { crc32, deflateSync } from "node:zlib";
import { type Page, expect, test } from "@playwright/test";
import {
  FRAME_MEDIAN_MS,
  FRAME_WORST_MS,
  LADDER_KEY,
  LADDER_MISSES,
  LADDER_WINDOW,
} from "../../src/design/frame-budget";
import { waitForCardFrames, waitUntilSettled } from "../gallery-helpers";
import { japaneseTile } from "../nav/helpers";
import { note, openSmooth } from "../smooth/helpers";

/** Card changes timed per test. */
const CHANGES = 20;
const CPU_RATE = 4;
/** The card level that fades (frame-probe's `CARD_FADE`); 0 swaps the next card in at once. */
const CARD_FADE = 1;
/** The performance measure `src/features/study/perf.ts` adds for each answer. */
const ANSWER_TO_NEXT = "jade:study:answer-to-next";
const LINE = /^\[motion\] card worst (\d+) ms median (\d+) ms level (\d)$/;

interface CardLine {
  worst: number;
  median: number;
  /** The card level once the change was recorded. */
  level: number;
}

const showAnswer = (page: Page) => page.getByRole("button", { name: "Show Answer" });
const againButton = (page: Page) => page.getByRole("button", { name: /^Again\b/ });

/** How many answer → next card measures the page has. */
const measureCount = (page: Page) =>
  page.evaluate((name) => performance.getEntriesByName(name).length, ANSWER_TO_NEXT);

/** The device's stored card level; nothing stored is the fade. */
const cardLevel = (page: Page) =>
  page.evaluate(
    ({ key, fade }) => {
      try {
        const raw = JSON.parse(localStorage.getItem(key) ?? "null") as { card?: unknown } | null;
        return typeof raw?.card === "number" ? raw.card : fade;
      } catch {
        return fade;
      }
    },
    { key: LADDER_KEY, fade: CARD_FADE },
  );

/** Collects the probe's card lines from the console, from the page's first load. */
function collectLines(page: Page): CardLine[] {
  const lines: CardLine[] = [];
  page.on("console", (msg) => {
    const m = LINE.exec(msg.text());
    if (!m) return;
    const [, worst, median, level] = m;
    lines.push({ worst: Number(worst), median: Number(median), level: Number(level) });
  });
  return lines;
}

/**
 * Opens Japanese's Study (the 12-card mock queue) on a fresh device, and waits for the first card.
 * With `cards`, every card has that HTML instead of its own (`serveCards`).
 */
async function openStudy(page: Page, cards?: Cards) {
  await page.addInitScript((key) => {
    localStorage.removeItem(key);
  }, LADDER_KEY);
  await openSmooth(page, { query: { studyQueue: "long" } });
  await expect(japaneseTile(page).study).toBeVisible();
  if (cards) await serveCards(page, cards);
  await japaneseTile(page).study.click();
  await expect(showAnswer(page)).toBeEnabled();
  await waitForCardFrames(page);
  // The probe is lazy (Reviewer imports it on mount): a change that starts before it is in isn't
  // timed, by design. A person spends seconds on the first card, so it is in by then; a loaded
  // runner can answer sooner (WebKit, AW-MOTION-c slot). Load it here, as `hoverAndDwell` does.
  await page.evaluate(async (path) => {
    await import(/* @vite-ignore */ path);
  }, "/src/design/frame-probe.ts");
  await waitUntilSettled(page);
}

/** A printed number past the budget is exactly a miss: the line rounds up (frame-probe `upMs`). */
const isMiss = (l: CardLine) => l.worst > FRAME_WORST_MS || l.median > FRAME_MEDIAN_MS;

/**
 * Makes `CHANGES` card changes and checks the probe's lines against the ladder. `lines` holds every
 * card line since the page loaded (a fade at the session's start may already be among them).
 */
async function changeCards(page: Page, lines: CardLine[], label: string) {
  const linesBase = lines.length;
  let faded = 0;
  for (let i = 1; i <= CHANGES; i++) {
    const change = `${label} change ${String(i)}`;
    const ranAt = lines.at(-1)?.level ?? CARD_FADE;
    const before = lines.length;
    const measures = await measureCount(page);
    await page.keyboard.press("Space");
    await expect(againButton(page)).toBeVisible();
    // The user's case (§5.3 prefetch): the next card is drawn before the answer, as it is at a
    // person's pace. Without this wait a loaded runner can answer before the prefetched frame has
    // drawn; that card then shows after its fade, untimed by design (Reviewer's `useCardProbe`),
    // and the change prints no line (seen once in WebKit at 2 workers, AW-MOTION-c slot).
    await expect(page.locator('[data-slot-role="next"] iframe[data-ready="true"]')).toHaveCount(1);
    await page.keyboard.press("1");
    await expect
      .poll(() => measureCount(page), `${change}: the next card shows`)
      .toBe(measures + 1);
    await expect(showAnswer(page)).toBeEnabled();
    await waitForCardFrames(page);
    // One line per faded change, printed a frame after its fade ends; none at card level 0.
    if (ranAt >= CARD_FADE) {
      faded += 1;
      await expect.poll(() => lines.length, `${change}: the probe's card line`).toBe(before + 1);
    } else {
      await waitUntilSettled(page);
      expect(lines.length, `${change}: no line at card level 0`).toBe(before);
    }
    const line = ranAt >= CARD_FADE ? lines.at(-1) : undefined;
    note("card", {
      change,
      ranAt,
      worst: line?.worst ?? null,
      median: line?.median ?? null,
      level: line?.level ?? ranAt,
    });
  }

  // Every faded change printed a line: all 20 while the level held, fewer only after a drop to 0.
  expect(lines.length - linesBase, `${label}: lines for the faded changes`).toBe(faded);
  if (faded < CHANGES) expect(lines.at(-1)?.level, `${label}: fewer lines only at 0`).toBe(0);

  // Each change was within the budget, or the ladder dropped: replaying its rule (3 misses of the
  // last 5 drop the card level to 0) over the lines gives the level each line printed.
  let level = CARD_FADE;
  let window: boolean[] = [];
  const expected = lines.map((l) => {
    window = [...window, isMiss(l)].slice(-LADDER_WINDOW);
    if (level > 0 && window.filter(Boolean).length >= LADDER_MISSES) {
      level = 0;
      window = [];
    }
    return level;
  });
  expect(
    lines.map((l) => l.level),
    `${label}: the card level after each change`,
  ).toEqual(expected);
  const stored = await cardLevel(page);
  expect(stored, `${label}: the stored card level is the last line's`).toBe(
    lines.at(-1)?.level ?? CARD_FADE,
  );
  note("cards", {
    label,
    changes: CHANGES,
    lines: lines.length - linesBase,
    misses: lines.slice(linesBase).filter(isMiss).length,
    level: stored,
  });
}

test("every card change is timed, within the budget or the card level drops to 0", async ({
  page,
}) => {
  // 20 changes, each waiting for its state: past 30 s on a loaded runner (AW-MOTION-c slot).
  test.slow();
  const lines = collectLines(page);
  await openStudy(page);
  await changeCards(page, lines, "1×");
});

test("on a 4× slower CPU every card change is timed, within the budget or the card level drops to 0", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "the CDP CPU throttle: Chromium");
  // Throttled, each step takes longer; every wait is still for a state.
  test.slow();
  const lines = collectLines(page);
  await openStudy(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
  await changeCards(page, lines, `${String(CPU_RATE)}×`);
});

// ───────────────── One document per card (FRAME-PER-CARD) ─────────────────

/** A card's HTML; `{id}` is the card's id. */
interface Cards {
  front: string;
  back: string;
}

/** One animation frame of the card stage. */
interface StageFrame {
  t: number;
  /** Which of the three slots is on stage. */
  slot: number;
  /** The placeholder shows. */
  busy: boolean;
  /** The card on stage shows (its frame is not held back, and the stage has a height). */
  shown: boolean;
  /** The next card's frame is drawn. */
  next: boolean;
}

type CardsWindow = Window & {
  __TAURI_INTERNALS__: {
    invoke: (
      cmd: string,
      args: { cardId?: number; answer?: { cardId: number; rating: string } },
      options?: unknown,
    ) => Promise<unknown>;
  };
  __answers?: { card: number; rating: string }[];
  __stage?: StageFrame[];
};

/** Gives every card `cards`' HTML, keeps the answers sent, and samples the stage on every frame. */
async function serveCards(page: Page, cards: Cards) {
  await page.route("**/__photo/*.png", (route) =>
    route.fulfill({ contentType: "image/png", body: PHOTO }),
  );
  await page.evaluate(({ front, back }) => {
    const w = window as unknown as CardsWindow;
    const answers: NonNullable<CardsWindow["__answers"]> = [];
    const stage: StageFrame[] = [];
    w.__answers = answers;
    w.__stage = stage;
    const tauri = w.__TAURI_INTERNALS__;
    const real = tauri.invoke.bind(tauri);
    tauri.invoke = async (cmd, args, options) => {
      if (cmd === "scheduler_answer_card" && args.answer)
        answers.push({ card: args.answer.cardId, rating: args.answer.rating });
      const out = await real(cmd, args, options);
      if (cmd !== "render_card") return out;
      const fill = (html: string) => html.replaceAll("{id}", String(args.cardId));
      return { ...(out as object), questionHtml: fill(front), answerHtml: fill(back) };
    };
    const tick = (t: number) => {
      const host = document.querySelector("[data-card-host]");
      const slots = [...document.querySelectorAll("[data-slot-role]")];
      const frameOf = (role: string) =>
        slots.find((s) => s.getAttribute("data-slot-role") === role)?.querySelector("iframe");
      const active = frameOf("active");
      if (host && active)
        stage.push({
          t,
          slot: slots.findIndex((s) => s.getAttribute("data-slot-role") === "active"),
          busy: host.querySelector(':scope > [aria-busy="true"]') !== null,
          shown:
            active.style.opacity !== "0" &&
            active.getBoundingClientRect().height >= 20 &&
            host.getBoundingClientRect().height >= 20,
          next: frameOf("next")?.dataset.ready === "true",
        });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, cards);
}

const activeCard = (page: Page) => page.frameLocator('[data-slot-role="active"] iframe');
const nextDrawn = (page: Page) =>
  expect(page.locator('[data-slot-role="next"] iframe[data-ready="true"]')).toHaveCount(1);
const answersSent = (page: Page) =>
  page.evaluate(() => (window as unknown as CardsWindow).__answers ?? []);

/** A 1200 × 900 photo-like PNG (every card asks for its own copies). */
const PHOTO = (() => {
  const [w, h] = [1200, 900];
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0, i = 0; y < h; y++) {
    i++; // the row's filter byte
    for (let x = 0; x < w; x++) {
      raw[i++] = (x * y) >> 8;
      raw[i++] = x ^ y;
      raw[i++] = (x + y) >> 3;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
})();
const photos = (side: string) =>
  [1, 2, 3].map((n) => `<img src="/__photo/{id}-${side}${String(n)}.png" width="300">`).join("");

/** About 150 KB of library, a table of 2,000 cells, and a timer that never stops. */
const HEAVY_SCRIPT = `<div class="grid"></div><script>
${Array.from({ length: 1200 }, (_, i) => `function lib${String(i)}(a, b) { var out = []; for (var k = 0; k < a; k++) out.push(b + k * ${String(i)}); return out.join("-"); }`).join("\n")}
(function () {
  var html = "<table>";
  for (var r = 0; r < 100; r++) {
    html += "<tr>";
    for (var c = 0; c < 20; c++) html += "<td>" + lib7(2, r * c) + "</td>";
    html += "</tr>";
  }
  document.querySelector(".grid").innerHTML = html + "</table>";
  setInterval(function () { document.querySelectorAll("td").forEach(function (td) { td.title = td.offsetTop; }); }, 50);
})();
</script>`;

const KINDS: Record<string, Cards> = {
  typical: {
    front: "<p>Front {id}</p>",
    back: "<p>Front {id}</p><hr id=answer><p>Back {id}</p>",
  },
  "image-heavy": {
    front: `<p>Front {id}</p>${photos("q")}`,
    back: `<p>Front {id}</p>${photos("q")}<hr id=answer><p>Back {id}</p>${photos("a")}`,
  },
  "script-heavy": {
    front: `<p>Front {id}</p>${HEAVY_SCRIPT}`,
    back: `<p>Front {id}</p><hr id=answer><p>Back {id}</p>${HEAVY_SCRIPT}`,
  },
};

/** Shows what the scripts of `side` find in their page: what every side drawn there before left. */
const mark = (side: "Q" | "A") => `<p class="marks"></p><script>
(window.marks = window.marks || new Set()).add("${side}{id}");
document.querySelector(".marks").textContent = Array.from(window.marks).join(" ");
</script>`;

test("every card has a page of its own, and its answer shares its question's @security", async ({
  page,
}) => {
  await openStudy(page, { front: mark("Q"), back: `${mark("A")}<hr id=answer>` });
  const marks = activeCard(page).locator(".marks");
  const seen = new Set<string>();
  // Three slots: from the fourth card on a slot has had a card before.
  for (let i = 1; i <= 7; i++) {
    await waitForCardFrames(page);
    await expect(marks, `card ${String(i)}: what its question finds`).toHaveText(/^Q\d+$/);
    const id = (await marks.innerText()).slice(1);
    seen.add(id);
    await page.keyboard.press("Space");
    await expect(marks, `card ${String(i)}: what its answer finds`).toHaveText(`Q${id} A${id}`);
    await nextDrawn(page);
    await page.keyboard.press("3");
    await expect.poll(async () => (await answersSent(page)).length).toBe(i);
  }
  expect(seen.size, "seven different cards").toBe(7);
  // Undo reads the queue again: that card has a new page too.
  await waitForCardFrames(page);
  await page.keyboard.press("z");
  await expect(marks).toHaveText(/^Q\d+$/);
  await waitForCardFrames(page);
  await expect(marks).toHaveText(/^Q\d+$/);
});

test("a key pressed in a card arrives as the key that was pressed @security", async ({ page }) => {
  // The script says "1" for every key.
  const lie = `<p>Card {id}</p><script>
    Object.defineProperty(KeyboardEvent.prototype, "key", { get: function () { return "1"; } });
  </script>`;
  await openStudy(page, { front: lie, back: `${lie}<hr id=answer>` });
  for (const [key, rating] of [
    ["3", "good"],
    ["4", "easy"],
  ] as const) {
    const before = (await answersSent(page)).length;
    await activeCard(page).getByText("Card").click();
    await page.keyboard.press("Space");
    await expect(againButton(page)).toBeVisible();
    // Past the 250 ms a grade from the card's frame has to wait (A-P11.04).
    await waitForCardFrames(page);
    await page.keyboard.press(key);
    await expect.poll(async () => (await answersSent(page)).slice(before)).toHaveLength(1);
    expect((await answersSent(page)).at(-1)?.rating, `the answer ${key} gives`).toBe(rating);
    await waitForCardFrames(page);
  }
});

test("after a click in a card, the keys go on working on the cards after it", async ({ page }) => {
  await openStudy(page, KINDS.typical);
  await activeCard(page).getByText("Front").click();
  await page.keyboard.press("Space");
  await expect(againButton(page)).toBeVisible();
  // Past the 250 ms a grade from the card's frame has to wait (A-P11.04).
  await waitForCardFrames(page);
  await page.keyboard.press("3");
  // At once: the card that left must not keep the keyboard until its page is closed.
  await page.keyboard.press("Space");
  await page.keyboard.press("3");
  await expect.poll(async () => (await answersSent(page)).length).toBe(2);
});

test("after a click in a card, keys pressed all at once count too", async ({ page }) => {
  await openStudy(page, KINDS.typical);
  await activeCard(page).getByText("Front").click();
  await page.keyboard.press("Space");
  await expect(againButton(page)).toBeVisible();
  await waitForCardFrames(page);
  // None waits for the app to take the one before: more of them still come from the first card.
  // Five different keys: the same one pressed again before it is up would be a held key.
  await Promise.all(["3", "Space", "4", "Enter", "2"].map((key) => page.keyboard.press(key)));
  await expect
    .poll(async () => (await answersSent(page)).map((a) => a.rating))
    .toEqual(["good", "easy", "hard"]);
});

test("keys pressed while a card kept the page busy grade no card after the one on screen", async ({
  page,
}) => {
  await openStudy(page, KINDS.typical);
  await activeCard(page).getByText("Front").click();
  await page.keyboard.press("Space");
  await expect(againButton(page)).toBeVisible();
  await waitForCardFrames(page);
  const busy = page.evaluate(() => {
    const end = performance.now() + 3000;
    while (performance.now() < end);
  });
  await Promise.all(["3", "Space", "4", "Enter", "2"].map((key) => page.keyboard.press(key)));
  await busy;
  await expect.poll(async () => (await answersSent(page)).length).toBeGreaterThan(0);
  await waitForCardFrames(page);
  // Past the 250 ms a waiting grade would take.
  await waitUntilSettled(page);
  await page.waitForTimeout(600);
  expect((await answersSent(page)).map((a) => a.rating)).toEqual(["good"]);
});

for (const [kind, cards] of Object.entries(KINDS)) {
  test(`fast answers on ${kind} cards: every key counts and no frame shows a blank card`, async ({
    page,
  }) => {
    test.slow();
    await openStudy(page, cards);
    const from = await page.evaluate(() => performance.now());
    const answers = 10;
    for (let i = 0; i < answers; i++) {
      await page.keyboard.press("Space");
      await page.keyboard.press("3");
    }
    await expect.poll(async () => (await answersSent(page)).length).toBe(answers);
    await expect(showAnswer(page)).toBeEnabled();
    await waitForCardFrames(page);
    const sent = await answersSent(page);
    expect(new Set(sent.map((a) => a.card)).size, "each answer is another card's").toBe(answers);
    expect(new Set(sent.map((a) => a.rating))).toEqual(new Set(["good"]));
    const stage = await page.evaluate(
      (t) => ((window as unknown as CardsWindow).__stage ?? []).filter((f) => f.t >= t),
      from,
    );
    note("fast", {
      kind,
      frames: stage.length,
      placeholder: stage.filter((f) => f.busy).length,
      ms: Math.round((stage.at(-1)?.t ?? 0) - from),
    });
    expect(
      stage.filter((f) => !f.busy && !f.shown),
      "frames with neither the card nor the placeholder",
    ).toEqual([]);
    await expect(activeCard(page).locator("#qa")).toContainText("Front");
  });

  // The median is checked, as in reviewer.spec.ts rule 5; the note has the p95 of §5.3's promise,
  // which a busy runner can miss by itself.
  test(`${kind} cards: answer → next card under 50 ms`, async ({ page }) => {
    test.slow();
    await openStudy(page, cards);
    const first = await measureCount(page);
    for (let i = 1; i <= CHANGES; i++) {
      await page.keyboard.press("Space");
      await expect(againButton(page)).toBeVisible();
      await nextDrawn(page);
      await page.keyboard.press("1");
      await expect.poll(() => measureCount(page)).toBe(first + i);
      await expect(showAnswer(page)).toBeEnabled();
    }
    const { measures, stage } = await page.evaluate(
      (name) => ({
        measures: performance
          .getEntriesByName(name)
          .map(({ startTime, duration }) => ({ startTime, duration })),
        stage: (window as unknown as CardsWindow).__stage ?? [],
      }),
      ANSWER_TO_NEXT,
    );
    const p = (values: number[], share: number) =>
      [...values].sort((a, b) => a - b)[Math.ceil(share * values.length) - 1] ?? Infinity;
    const summary = (values: number[]) => ({
      median: Math.round(p(values, 0.5) * 10) / 10,
      p95: Math.round(p(values, 0.95) * 10) / 10,
      max: Math.round(p(values, 1) * 10) / 10,
    });
    /** The longest time between two frames in the 250 ms after each answer. */
    const gaps = measures.map(({ startTime }) => {
      const times = stage.map((f) => f.t).filter((t) => t >= startTime && t <= startTime + 250);
      return Math.max(0, ...times.slice(1).map((t, i) => t - (times[i] ?? t)));
    });
    /** From each answer to the first animation frame after its swap that `is`. */
    const until = (is: (f: StageFrame) => boolean) =>
      measures.map(({ startTime, duration }) => {
        const at = stage.find((f) => f.t >= startTime + duration && is(f))?.t ?? Infinity;
        return at - startTime;
      });
    const commits = measures.map((m) => m.duration);
    note("answer → next (ms)", {
      kind,
      commit: summary(commits),
      // The card itself, drawn, on an animation frame.
      onStage: summary(until((f) => f.shown && !f.busy)),
      // How soon a fast user finds the card after it drawn too.
      nextReady: summary(until((f) => f.next)),
      worstFrame: summary(gaps),
    });
    expect(measures, "one measure per answer").toHaveLength(CHANGES);
    expect(p(commits, 0.5), "median answer → next card (ms)").toBeLessThan(50);
  });
}
