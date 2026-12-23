// Scenario 0 of the real-app walk: real keys on the private display. Do they reach the page, the
// native menu and the GTK file dialogs, and does the menu take keys the page needs (audit S1)?

import assert from "node:assert/strict";
import { give, scenario } from "./scenario.mjs";
import { soon } from "./page.mjs";
import { sleep } from "./webdriver.mjs";

/** Presses `combo` and gives what arrived: keydowns in the page and menu actions. */
async function press(app, combo) {
  await app.seen("keys");
  await app.seen("menu");
  await app.s.press(combo);
  await sleep(400); // Also for a key that must NOT arrive, so there is nothing to wait for.
  const got = { page: (await app.seen("keys")).filter((k) => !/Control|Shift|Alt/.test(k)), menu: await app.seen("menu") };
  console.log(`key ${combo}: page ${JSON.stringify(got.page)}, menu ${JSON.stringify(got.menu)}`);
  return got;
}

scenario("0 keys", (check, app) => {
  check("a bare key reaches the page", async () => {
    await app.welcome("Start empty");
    assert.deepEqual((await press(app, "Tab")).page, ["Tab"]);
  });

  check("a menu shortcut opens Import, and real keys drive the file dialog", async () => {
    const file = give(app, "walk.apkg");
    assert.deepEqual((await press(app, "ctrl+shift+i")).menu, ["import"]);
    await app.click("Choose File…");
    await app.pickFile(file);
    await app.sees("walk.apkg");
    await app.click("Import");
    await app.sees("Browse Imported");
    await app.click("Done");
  });

  let main;
  check("Ctrl+B in Add's editor makes the text bold", async () => {
    [main] = await app.wd.windows();
    await app.newWindow(() => app.s.press("ctrl+n"));
    await app.clickCss(".ProseMirror");
    await app.s.type("word");
    await app.s.press("ctrl+a");
    const before = (await app.wd.windows()).length;
    const got = await press(app, "ctrl+b");
    const html = await app.wd.exec("return document.querySelector('.ProseMirror').innerHTML");
    console.log(`editor after ctrl+b: ${html}; windows ${before} -> ${(await app.wd.windows()).length}`);
    assert.match(html, /<(b|strong)>word/, `the menu got ${JSON.stringify(got.menu)}`);
  });

  check("Ctrl+F in Browse goes to its search field", async () => {
    await app.wd.switchTo(main);
    await app.click("Browse");
    await soon("the list", () => app.wd.exec("return document.querySelectorAll('[role=grid] [role=row]').length > 1"));
    await app.clickCss("[role=grid] [role=row]:nth-child(2)");
    await press(app, "ctrl+f");
    const focus = await app.wd.exec("return document.activeElement.getAttribute('aria-label') + ' in ' + !!document.activeElement.closest('[role=dialog]')");
    assert.match(focus, /^Search.* in false$/, focus);
  });

  for (const n of [1, 2, 3, 4, 5, 6, 7])
    check(`Ctrl+${n} in Browse sets a flag on the selected card`, async () => {
      await app.s.press("Escape");
      await app.clickCss("[role=grid] [role=row]:nth-child(2)");
      const got = await press(app, `ctrl+${n}`);
      await soon(`flag ${n}`, () => app.rows("select 1 from cards where flags & 7 = ?", n).length === 1, 2000).catch((err) => {
        err.message += `; the menu got ${JSON.stringify(got.menu)}`;
        throw err;
      });
    });

  check("Ctrl+Backspace in Browse deletes the selected note", async () => {
    await app.clickCss("[role=grid] [role=row]:nth-child(2)");
    const notes = app.count("notes");
    const got = await press(app, "ctrl+BackSpace");
    const asked = await app.wd.exec("return !!document.querySelector('[role=alertdialog], [role=dialog]')");
    assert.ok(asked || app.count("notes") < notes, `nothing happened; the menu got ${JSON.stringify(got.menu)}`);
  });
});
