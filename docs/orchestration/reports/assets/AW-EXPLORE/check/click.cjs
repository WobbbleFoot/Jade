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

  for (const v of ["a", "b", "c", "d"]) {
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
      // The mix page hides the prototype bar (the owner asked); the checks ask for it with ?bar=1.
      await page.goto(`file://${path.resolve(protoDir, v + ".html")}?theme=${theme}${v === "d" ? "&bar=1" : ""}`);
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

      // The mix page only: its switches, what Study must keep, and a question that stays put.
      if (v === "d") {
        const ds = await page.evaluate(() => ({ ...document.documentElement.dataset }));
        check(`${tag} glow is whisper and buttons are owl by default`, ds.aura === "whisper" && ds.accent === "owl", JSON.stringify(ds));
        await page.locator(".proto-bar [data-jump=today]").click();
        const pill = () => page.evaluate(() => getComputedStyle(document.querySelector("#app .pill.primary")).backgroundColor);
        const glow = () => page.evaluate(() => getComputedStyle(document.body, "::before").opacity);
        // A colour eases to its new value, so each check waits for the state it expects (never a sleep).
        const settles = (fn, arg) =>
          page.waitForFunction(fn, arg, { timeout: 3000 }).then(
            () => true,
            () => false,
          );
        const pillIs = ([want, same]) => (getComputedStyle(document.querySelector("#app .pill.primary")).backgroundColor === want) === same;
        const glowIs = (want) => getComputedStyle(document.body, "::before").opacity === want;
        const owl = await pill();
        await page.locator('.proto-bar [data-act="accent:gold"]').click();
        check(`${tag} the Buttons switch changes the pill`, await settles(pillIs, [owl, false]), await pill());
        await page.locator('.proto-bar [data-act="accent:owl"]').click();
        check(`${tag} and back`, await settles(pillIs, [owl, true]), await pill());
        const whisper = await glow();
        await page.locator('.proto-bar [data-act="aura:off"]').click();
        check(`${tag} the Glow switch turns the tint off`, await settles(glowIs, "0"), await glow());
        await page.locator('.proto-bar [data-act="aura:whisper"]').click();
        check(`${tag} whisper is a thin layer`, (await settles(glowIs, whisper)) && Number(whisper) > 0 && Number(whisper) <= 0.5, whisper);

        await page.locator(".proto-bar [data-jump=study]").click();
        check(
          `${tag} Study keeps "More actions", the card area and labelled counts`,
          (await page.getByRole("button", { name: "More actions" }).isVisible()) &&
            (await page.getByRole("article", { name: "Card area" }).isVisible()) &&
            (await page.getByRole("group", { name: /new, \d+ learning, \d+ to review/ }).isVisible()),
        );
        const qTop = () => page.evaluate(() => document.querySelector("#app .q").getBoundingClientRect().top);
        const y0 = await qTop();
        await page.keyboard.press(" ");
        const y1 = await qTop();
        check(`${tag} showing the answer does not move the question`, Math.abs(y1 - y0) < 0.5, `${y0} -> ${y1}`);
        await page.locator(".proto-bar [data-jump=done]").click();
        check(`${tag} the end ring says 6 of 14`, await page.getByRole("img", { name: "6 of 14 done" }).isVisible());
      }

      check(`${tag} no console or page errors`, errors.length === 0, errors.join(" | "));
      await ctx.close();
    }
  }

  // The mix page as the owner opens it: no prototype bar, and every screen reachable without it.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`file://${path.resolve(protoDir, "d.html")}?theme=light`);
    await page.waitForFunction(() => window.__ready === true);
    check("d plain: no prototype bar on the page", !(await page.locator(".proto-bar").isVisible()));
    await page.locator("#app .deck .open").first().click();
    check("d plain: a deck's name opens its page", (await view(page)) === "deck");
    await page.keyboard.press("Escape");
    check("d plain: Escape returns to Today", (await view(page)) === "today");
    await page.locator("#app [data-go=study]").first().click();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press(" ");
      await page.keyboard.press(" ");
    }
    check("d plain: six cards by keyboard reach the end", (await view(page)) === "done");
    await page.locator("#app [data-go=today]").first().click();
    check("d plain: and back to Today, with no error", (await view(page)) === "today" && errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // The mix page with the worst realistic data, wide and narrow: nothing may stick out of the
  // window, shrink under 12 px, or throw.
  for (const data of ["worst", "empty", "many", "one"]) {
    for (const width of [1280, 700]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`file://${path.resolve(protoDir, "d.html")}?data=${data}&theme=light&bar=1`);
      await page.waitForFunction(() => window.__ready === true);
      const tag = `d ${data} ${width}px:`;
      for (const jump of data === "empty" ? ["today"] : ["today", "deck", "study", "done"]) {
        await page.locator(`.proto-bar [data-jump=${jump}]`).click();
        if (jump === "study") await page.keyboard.press(" ");
        const r = await page.evaluate(() => {
          const w = window.innerWidth;
          const out = [];
          const small = [];
          const spill = [];
          for (const el of document.querySelectorAll("#app *")) {
            const b = el.getBoundingClientRect();
            const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
            if (text && b.width > 0 && (b.right > w + 0.5 || b.left < -0.5)) out.push(`${el.tagName}.${el.className}:${Math.round(b.left)}..${Math.round(b.right)}`);
            if (text && parseFloat(getComputedStyle(el).fontSize) < 12) small.push(`${el.tagName}.${el.className}`);
            const t = text && b.width > 0 && el.closest(".tile")?.getBoundingClientRect();
            if (t && (b.right > t.right + 0.5 || b.left < t.left - 0.5)) spill.push(`${el.tagName}.${el.className}:${Math.round(b.left)}..${Math.round(b.right)} in ${Math.round(t.left)}..${Math.round(t.right)}`);
          }
          return { w, scroll: document.documentElement.scrollWidth, out: out.slice(0, 4), small: small.slice(0, 4), spill: spill.slice(0, 4) };
        });
        check(`${tag} nothing wider than the window on ${jump}`, r.scroll <= r.w && r.out.length === 0, `scroll ${r.scroll} of ${r.w}; ${r.out.join(", ")}`);
        check(`${tag} nothing sticks out of its tile on ${jump}`, r.spill.length === 0, r.spill.join(", "));
        check(`${tag} no text under 12 px on ${jump}`, r.small.length === 0, r.small.join(", "));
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
