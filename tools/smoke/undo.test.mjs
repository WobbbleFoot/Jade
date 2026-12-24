// The real-app walk (REAL-APP-WALK), scenario 14: Ctrl+Z belongs to the editor with the focus
// (UNDO-ROUTE). On Linux the native menu takes the key before the page sees it, so only the real app
// shows where it ends up. See README.md.

import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import path from "node:path";
import { soon } from "./page.mjs";
import { scenario } from "./scenario.mjs";
import { ref, sleep } from "./webdriver.mjs";

const NOTES = 2;

scenario("14 undo in the editors", (check, app) => {
  const fields = () => app.wd.exec("return [...document.querySelectorAll('.ProseMirror')].map((e) => e.innerText.trim())");
  const bold = () => app.wd.exec("return document.querySelectorAll('.ProseMirror :is(b, strong)').length");
  const masks = () => app.wd.exec("return document.querySelectorAll('svg[tabindex] [role=button]').length");
  const notes = () => app.count("notes");
  const left = async (n) => assert.deepEqual({ masks: await masks(), notes: notes() }, { masks: n, notes: NOTES });
  const shows = (front, back) => soon(`the fields "${front}" and "${back}"`, async () => {
    const [a, b] = await fields();
    return a === front && b === back;
  }, 5000).catch(async (err) => {
    throw new assert.AssertionError({ message: `${err.message}; they are ${JSON.stringify(await fields())}` });
  });
  const goTo = (n) => app.wd.exec("document.querySelectorAll('.ProseMirror')[arguments[0]].focus()", [n]);
  const typeIn = async (n, text) => {
    await goTo(n);
    await app.s.press("ctrl+a", "BackSpace");
    await app.s.type(text);
    await soon(`"${text}"`, async () => (await fields())[n] === text, 5000); // all keys are in
  };
  /** Puts these texts in the two fields, whatever is in them, with the focus in the second. */
  const fill = async (front, back) => {
    for (const [n, text] of [front, back].entries()) await typeIn(n, text);
    await shows(front, back);
    await sleep(700); // the history takes what comes later as a step of its own
  };
  /** Presses `combo` and says that the menu took it, not the page. */
  const menuKey = async (combo, action) => {
    await app.seen("menu");
    // Real keys only: the app hands the menu's undo to a field as a key it made up.
    await app.wd.exec(`window.__real ??= addEventListener("keydown", (e) => {
      if (e.isTrusted && e.key !== "Control") window.__real.push(e.key);
    }, true) ?? [];
    window.__real.length = 0;`);
    await app.s.press(combo);
    await soon(`the menu's ${action}`, async () => (await app.seen("menu")).includes(action), 3000);
    assert.deepEqual(await app.wd.exec("return window.__real"), [], `${combo} also reached the page`);
    await sleep(400); // what a wrong undo would do shows by then
  };

  check("14 Add is open, with notes to lose", async () => {
    await app.welcome("Start empty");
    [app.main] = await app.wd.windows();
    await app.newWindow(() => app.s.press("ctrl+n"));
    await app.clickCss(".ProseMirror");
    for (let n = 1; n <= NOTES; n++) {
      await typeIn(0, `front ${n}`);
      await typeIn(1, `back ${n}`);
      await app.s.press("ctrl+Return");
      await soon("the note", () => notes() === n);
      await shows("", "");
    }
  }, { step: true });

  check("14 undo after a cut in the second field gives back that text, and the first field keeps its own", async () => {
    await fill("hello", "world");
    await app.s.press("ctrl+a", "ctrl+x");
    await shows("hello", "");
    await menuKey("ctrl+z", "undo");
    await shows("hello", "world");
  });

  check("14 undo and redo after a paste", async () => {
    await fill("hello", "world");
    await app.s.press("ctrl+a", "ctrl+c", "Right", "ctrl+v");
    await shows("hello", "worldworld");
    await menuKey("ctrl+z", "undo");
    await shows("hello", "world");
    await menuKey("ctrl+y", "redo");
    await shows("hello", "worldworld");
    await menuKey("ctrl+z", "undo");
    await shows("hello", "world");
  });

  check("14 undo after bold takes the bold off", async () => {
    await fill("hello", "world");
    await app.s.press("ctrl+a", "ctrl+b");
    await soon("bold text", async () => (await bold()) === 1, 5000);
    await menuKey("ctrl+z", "undo");
    assert.equal(await bold(), 0);
    await shows("hello", "world");
  });

  check("14 undo with nothing left in a field changes nothing", async () => {
    await fill("hello", "world");
    await goTo(0);
    await app.wd.exec("document.querySelector('.ProseMirror').editor.commands.focus('end')");
    for (let n = 0; n < 12 && (await fields())[0] !== ""; n++) await menuKey("ctrl+z", "undo");
    await menuKey("ctrl+z", "undo");
    await shows("", "world");
    assert.equal(notes(), NOTES);
  });

  check("14 undo on a mask takes the mask back, never a note", async () => {
    await app.choose("Note type", "Image Occlusion");
    // Under the driver the page's own file input opens no dialog, but takes a path.
    const input = await soon("the picture's input", async () => (await app.wd.find("input[type=file][accept='image/*']"))[0]);
    const picture = path.join(app.s.root, "home", "picture.png");
    copyFileSync(new URL("../../app/src-tauri/icons/128x128.png", import.meta.url), picture);
    await app.wd.sendKeys(input, picture);
    await app.click("Add Rectangle");
    await soon("a mask", async () => (await masks()) === 1);
    await app.click("Add Ellipse");
    await soon("two masks", async () => (await masks()) === 2);
    await menuKey("ctrl+z", "undo"); // the pressed button has the focus
    await left(1);
    await menuKey("ctrl+y", "redo");
    await left(2);
    await app.wd.exec("document.querySelector('svg[tabindex] [role=button]').focus()");
    await menuKey("ctrl+z", "undo");
    await left(1);
    for (let n = 0; n < 3; n++) await menuKey("ctrl+z", "undo");
    await left(0);
  });

  check("14 outside the editors, undo is still the collection's", async () => {
    const id = await app.find("History", { kinds: "button" });
    await app.wd.exec("arguments[0].focus()", [ref(id)]);
    await menuKey("ctrl+z", "undo");
    await soon("the last note to go", () => notes() === NOTES - 1, 5000);
  });

  // In a page where nothing was typed the webview's own undo has nothing, so it can't help either.
  check("14 undo in a field where nothing was typed gives back what was cut, pasted or made bold", async () => {
    await app.s.press("alt+F4");
    await app.click("Discard Changes"); // the picture without masks
    await soon("Add to close", async () => (await app.wd.windows()).length === 1);
    await app.wd.switchTo(app.main);
    await app.click("Browse");
    await app.clickCss("[role=gridcell]");
    await soon("the note's fields", async () => (await fields())[1]?.startsWith("back"));
    const [front, back] = await fields();
    await goTo(0);
    await app.s.press("ctrl+a", "ctrl+x");
    await shows("", back);
    await goTo(1);
    await app.s.press("ctrl+a", "ctrl+x");
    await shows("", "");
    await menuKey("ctrl+z", "undo");
    await shows("", back);
    await goTo(0);
    await menuKey("ctrl+z", "undo");
    await shows(front, back);
    await app.s.press("ctrl+a", "ctrl+b");
    await soon("bold text", async () => (await bold()) === 1, 5000);
    await menuKey("ctrl+z", "undo");
    assert.equal(await bold(), 0);
    await goTo(1);
    await app.s.press("ctrl+a", "ctrl+c", "Right", "ctrl+v");
    await shows(front, back + back);
    await menuKey("ctrl+z", "undo");
    await shows(front, back);
    assert.equal(notes(), NOTES - 1);
  });

  check("14 nothing failed in the page", async () => assert.deepEqual(await app.seen("errors"), []));
});
