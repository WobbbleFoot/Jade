// Click-through check for the AW-EXPLORE prototypes.
// For each version and theme: Today -> study -> six cards with keys and clicks -> end -> back,
// plus undo, the deck page, and a run with Reduce Motion on.
// Usage: node click.cjs <prototype dir> [engine]
const path = require("path");
const { createRequire } = require("module");
const [, , protoDir, engineName = "chromium"] = process.argv;
const req = createRequire(path.resolve(protoDir, "../../../../../app/") + "/");
const pw = req("@playwright/test");

const view = (page) => page.evaluate(() => document.documentElement.dataset.view);
const state = (page) => page.evaluate(() => ({ ...window.Proto.S, given: [...window.Proto.S.given] }));

(async () => {
  const browser = await pw[engineName].launch();
  const out = [];
  let failed = 0;
  const check = (label, ok, detail = "") => {
    if (!ok) failed += 1;
    out.push(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : " — " + detail}`);
  };

  for (const v of ["a", "b", "c"]) {
    for (const mode of ["light", "dark", "reduced"]) {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        reducedMotion: mode === "reduced" ? "reduce" : "no-preference",
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      const theme = mode === "dark" ? "dark" : "light";
      await page.goto(`file://${path.resolve(protoDir, v + ".html")}?theme=${theme}`);
      await page.waitForFunction(() => window.__ready === true);
      const tag = `${v} ${mode}:`;

      check(`${tag} opens on Today`, (await view(page)) === "today");
      // One click from Today to the first card.
      await page.locator("#app [data-go=study]").first().click();
      check(`${tag} one click reaches the first card`, (await view(page)) === "study");

      // Card 1 by mouse: reveal, then Good.
      await page.locator("#app [data-act=reveal]").first().click();
      check(`${tag} click shows the answer`, (await state(page)).phase === "a");
      await page.locator('#app [data-act="answer:2"]').click();
      let s = await state(page);
      check(`${tag} click on Good goes to card 2`, s.i === 1 && s.phase === "q", JSON.stringify(s));

      // Undo is on screen and takes the answer back.
      const undo = page.locator("#app [data-act=undo]").first();
      check(`${tag} undo is offered after an answer`, await undo.isVisible());
      await page.keyboard.press("z");
      s = await state(page);
      check(`${tag} Z takes the answer back`, s.i === 0 && s.given.length === 0 && s.phase === "a", JSON.stringify(s));

      // The whole session by keyboard: 1, 2, Space, 4, then Space for the last two.
      await page.keyboard.press("1");
      for (const key of ["2", " ", "4", " ", " "]) {
        await page.keyboard.press(" ");
        check(`${tag} Space shows the answer`, (await state(page)).phase === "a");
        await page.keyboard.press(key);
      }
      s = await state(page);
      check(`${tag} six answers end the session`, (await view(page)) === "done" && s.given.length === 6, JSON.stringify(s));
      check(`${tag} keys gave Again, Hard, Good, Easy, Good, Good`, s.given.join("") === "012322", s.given.join(""));

      // Back to Today: today's progress moved.
      await page.locator("#app [data-go=today]").first().click();
      s = await state(page);
      check(`${tag} back on Today with 6 done`, (await view(page)) === "today" && s.done === 6, JSON.stringify(s));

      // Deck page and back with Escape.
      await page.locator(".proto-bar [data-jump=deck]").click();
      check(`${tag} deck page opens`, (await view(page)) === "deck");
      await page.keyboard.press("Escape");
      check(`${tag} Escape returns to Today`, (await view(page)) === "today");

      // Nothing under 12 px at rest on any screen (prototype bar excluded).
      for (const jump of ["today", "deck", "study", "done"]) {
        await page.locator(`.proto-bar [data-jump=${jump}]`).click();
        const small = await page.evaluate(() => {
          const bad = [];
          for (const el of document.querySelectorAll("#app *")) {
            const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
            if (!text) continue;
            const px = parseFloat(getComputedStyle(el).fontSize);
            if (px < 12) bad.push(`${el.tagName}.${el.className}:${px}`);
          }
          return bad;
        });
        check(`${tag} no text under 12 px on ${jump}`, small.length === 0, small.join(", "));
      }

      check(`${tag} no console or page errors`, errors.length === 0, errors.join(" | "));
      await ctx.close();
    }
  }
  await browser.close();
  const fails = out.filter((l) => l.startsWith("FAIL"));
  console.log(`${engineName}: ${out.length} checks, ${failed} failed`);
  if (fails.length) console.log(fails.join("\n"));
})();
