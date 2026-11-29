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
  for (const v of ["a", "b", "c"]) {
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
  const idx = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  idx.on("console", (m) => m.type() === "error" && problems.push(`index: ${m.text()}`));
  idx.on("pageerror", (e) => problems.push(`index: ${e.message}`));
  await idx.goto(`file://${path.resolve(protoDir, "index.html")}?theme=light`);
  await idx.waitForTimeout(500);
  await idx.screenshot({ path: path.join(outDir, "index-light.png") });
  await browser.close();
  console.log(problems.length ? "PROBLEMS:\n" + problems.join("\n") : "no console errors, no page errors, no failed requests");
})();
