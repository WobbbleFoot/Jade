// Check screenshots for the AW-EXPLORE prototypes: every state, light and dark,
// console errors collected, one contact sheet per version.
// Usage: node shoot.cjs <prototype dir> <out dir> [engine]
const path = require("path");
const fs = require("fs");
const { createRequire } = require("module");
const [, , protoDir, outDir, engineName = "chromium"] = process.argv;
const req = createRequire(path.resolve(protoDir, "../../../../../app/") + "/");
const pw = req("@playwright/test");

const STATES = [
  ["today", "view=today"],
  ["deck", "view=deck"],
  ["question", "view=study&card=2"],
  ["answer", "view=study&card=2&phase=a"],
  ["end", "view=done"],
];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await pw[engineName].launch();
  const problems = [];
  for (const v of ["a", "b", "c", "d"]) {
    const cells = [];
    for (const theme of ["light", "dark"]) {
      for (const [name, qs] of STATES) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        page.on("console", (m) => m.type() === "error" && problems.push(`${v} ${name} ${theme}: ${m.text()}`));
        page.on("pageerror", (e) => problems.push(`${v} ${name} ${theme}: ${e.message}`));
        page.on("requestfailed", (r) => problems.push(`${v} ${name} ${theme}: failed ${r.url()}`));
        await page.goto(`file://${path.resolve(protoDir, v + ".html")}?${qs}&theme=${theme}`);
        await page.waitForFunction(() => window.__ready === true);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(1500); // let entrances and the ring finish
        const file = path.join(outDir, `${v}-${name}-${theme}.png`);
        await page.screenshot({ path: file });
        cells.push(file);
        await page.close();
      }
    }
    const sheet = await browser.newPage({ viewport: { width: 2600, height: 700 } });
    // A page set with setContent may not load file:// images, so the sheet is a real file.
    const sheetHtml = path.join(outDir, `sheet-${v}.html`);
    fs.writeFileSync(
      sheetHtml,
      `<body style="margin:0;background:#888;display:grid;grid-template-columns:repeat(5,1fr);gap:8px;padding:8px">${cells
        .map((f) => `<img src="${path.basename(f)}" style="width:100%;display:block">`)
        .join("")}</body>`,
    );
    await sheet.goto(`file://${path.resolve(sheetHtml)}`);
    await sheet.waitForLoadState("load");
    await sheet.screenshot({ path: path.join(outDir, `sheet-${v}.png`), fullPage: true });
    await sheet.close();
  }
  // The mix page's own switches and its worst-case data, each on a sheet of whole-page pictures.
  const EXTRA = {
    "d-choices": [
      ["owl-today-light", "view=today&accent=owl&theme=light"],
      ["gold-today-light", "view=today&accent=gold&theme=light"],
      ["owl-today-dark", "view=today&accent=owl&theme=dark"],
      ["gold-today-dark", "view=today&accent=gold&theme=dark"],
      ["owl-answer-light", "view=study&card=2&phase=a&accent=owl&theme=light"],
      ["gold-answer-light", "view=study&card=2&phase=a&accent=gold&theme=light"],
      ["owl-answer-dark", "view=study&card=2&phase=a&accent=owl&theme=dark"],
      ["gold-answer-dark", "view=study&card=2&phase=a&accent=gold&theme=dark"],
      ["glow-off-light", "view=today&aura=off&theme=light"],
      ["glow-soft-light", "view=today&aura=soft&theme=light"],
      ["glow-off-dark", "view=today&aura=off&theme=dark"],
      ["glow-soft-dark", "view=today&aura=soft&theme=dark"],
    ],
    "d-worst": [
      ["worst-today-light", "data=worst&view=today&theme=light"],
      ["worst-today-dark", "data=worst&view=today&theme=dark"],
      ["worst-deck-light", "data=worst&view=deck&theme=light"],
      ["worst-answer-light", "data=worst&view=study&phase=a&theme=light"],
      ["worst-end-light", "data=worst&view=done&theme=light"],
      ["many-today-light", "data=many&view=today&theme=light"],
      ["empty-today-light", "data=empty&view=today&theme=light"],
      ["one-end-light", "data=one&view=done&theme=light"],
      ["worst-today-700", "data=worst&view=today&theme=light", 700],
      ["worst-deck-700", "data=worst&view=deck&theme=light", 700],
      ["worst-answer-700", "data=worst&view=study&phase=a&theme=light", 700],
      ["worst-end-700", "data=worst&view=done&theme=light", 700],
    ],
  };
  for (const [sheetName, shots] of Object.entries(EXTRA)) {
    const cells = [];
    for (const [name, qs, width = 1280] of shots) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      page.on("console", (m) => m.type() === "error" && problems.push(`${name}: ${m.text()}`));
      page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
      page.on("requestfailed", (r) => problems.push(`${name}: failed ${r.url()}`));
      await page.goto(`file://${path.resolve(protoDir, "d.html")}?${qs}`);
      await page.waitForFunction(() => window.__ready === true);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(800);
      const file = path.join(outDir, `d-${name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      cells.push(file);
      await page.close();
    }
    const sheet = await browser.newPage({ viewport: { width: 2600, height: 700 } });
    const sheetHtml = path.join(outDir, `sheet-${sheetName}.html`);
    fs.writeFileSync(
      sheetHtml,
      `<body style="margin:0;background:#888;display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:8px;align-items:start">${cells
        .map((f) => `<img src="${path.basename(f)}" style="width:100%;display:block">`)
        .join("")}</body>`,
    );
    await sheet.goto(`file://${path.resolve(sheetHtml)}`);
    await sheet.waitForLoadState("load");
    await sheet.screenshot({ path: path.join(outDir, `sheet-${sheetName}.png`), fullPage: true });
    await sheet.close();
  }

  const idx = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  idx.on("console", (m) => m.type() === "error" && problems.push(`index: ${m.text()}`));
  idx.on("pageerror", (e) => problems.push(`index: ${e.message}`));
  await idx.goto(`file://${path.resolve(protoDir, "index.html")}?theme=light`);
  await idx.waitForTimeout(500);
  await idx.screenshot({ path: path.join(outDir, "index-light.png") });
  await browser.close();
  console.log(problems.length ? "PROBLEMS:\n" + problems.join("\n") : "no console errors, no page errors, no failed requests");
})();
