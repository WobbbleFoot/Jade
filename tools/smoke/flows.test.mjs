// The real-app walk (REAL-APP-WALK), scenarios 7 to 13: what only a real desktop shows. Windows
// that must follow each other, links, two starts at once, an input method, a dropped file, and
// cards made by Anki. See README.md.

import assert from "node:assert/strict";
import { soon } from "./page.mjs";
import { give, scenario } from "./scenario.mjs";
import { sleep } from "./webdriver.mjs";

const noErrors = async (app) => assert.deepEqual(await app.seen("errors"), []);
const gone = (app, window) => soon("the window to close", async () => !(await app.wd.windows()).includes(window));
const keyboard = (app) => soon("the window to have the keyboard", () => app.wd.exec("return document.hasFocus()"));
const fieldTexts = (app) => app.wd.exec("return [...document.querySelectorAll('.ProseMirror')].map((e) => e.innerText.trim())");

/** Imports the deck the app was started with, up to the summary's Done. */
async function importOpened(app) {
  await app.welcome("Start empty");
  await app.click("Import");
  await app.sees("Browse Imported", 30_000);
  await app.click("Done");
}

scenario("7 Add follows the deck", (check, app) => {
  let main;
  let add;
  const deckShown = () => app.wd.exec("return [...document.querySelectorAll('[role=combobox]')].find((e) => e.getAttribute('aria-labelledby')?.includes('add-deck'))?.value ?? ''");
  const shows = (deck) => soon(`Add for ${deck}`, async () => (await deckShown()).includes(deck), 5000).catch(async (err) => {
    throw new assert.AssertionError({ message: `${err.message}; Add shows "${await deckShown()}"` });
  });
  const addFor = async (deck) => {
    await app.wd.switchTo(main);
    await app.click(`More actions for ${deck}`);
    await app.click("Add Cards…");
  };

  check("7 Add Cards on a deck opens Add for it", async () => {
    await app.welcome("Try the sample deck");
    await app.sees("Study Now");
    [main] = await app.wd.windows();
    await app.click("Decks");
    add = await app.newWindow(() => addFor("Learn the app"));
    await shows("Learn the app");
  }, { step: true });

  check("7 Add Cards on another deck moves the open Add to it", async () => {
    await addFor("World capitals");
    assert.equal((await app.wd.windows()).length, 2, "a second Add opened");
    await app.wd.switchTo(add);
    await shows("World capitals");
  });

  check("7 the note goes to that deck", async () => {
    await keyboard(app);
    await app.clickCss(".ProseMirror");
    await app.s.type("walk front");
    await app.s.press("Tab");
    await app.s.type("walk back");
    await soon("both fields", async () => (await fieldTexts(app)).slice(0, 2).join() === "walk front,walk back");
    await app.click("Add", { kinds: "button" });
    const deck = () => app.rows("select replace(d.name, char(31), '::') as name from cards c join notes n on n.id = c.nid join decks d on d.id = c.did where n.flds like 'walk front%'");
    await soon("the note", () => deck().length === 1);
    assert.match(deck()[0].name, /World capitals$/);
  });

  check("7 Ctrl+N keeps that deck, from Add and from the main window", async () => {
    await app.s.press("ctrl+n");
    await sleep(1000);
    await shows("World capitals");
    await app.wd.switchTo(main);
    await app.click("Today");
    // Whichever window has the keyboard: Ctrl+N reaches the menu of either.
    await app.s.press("ctrl+n");
    await sleep(1000);
    await app.wd.switchTo(add);
    await shows("World capitals");
    assert.equal((await app.wd.windows()).length, 2);
  });
});

scenario("8 closing Browse with an unsaved edit", (check, app) => {
  let main;
  let browse;
  const like = (text) => app.rows("select id from notes where flds like ?", `%${text}%`).length;
  const openBrowse = async () => {
    await app.wd.switchTo(main);
    browse = await app.newWindow(() => app.click("Open in New Window"));
    await app.clickCss("[role=row][aria-rowindex='2'], [role=row][data-index='0']");
    await soon("the editor", async () => (await app.wd.find(".ProseMirror")).length > 0);
    await keyboard(app);
    await app.clickCss(".ProseMirror");
    await app.s.press("End");
  };

  check("8 closing right after typing saves the edit", async () => {
    await app.welcome("Try the sample deck");
    await app.sees("Study Now");
    [main] = await app.wd.windows();
    await app.click("Browse");
    await openBrowse();
    await app.s.type(" closed");
    await app.s.press("ctrl+w");
    await gone(app, browse);
    await soon("the edit in the collection", () => like("closed") === 1, 5000);
  });

  check("8 Quit right after typing saves the edit", async () => {
    await openBrowse();
    app.s.collection();
    await app.s.type(" quitting");
    app.db = app.s.collection();
    await app.s.press("ctrl+q");
    await soon("the app to end", () => app.s.appPid() === null);
    assert.equal(like("quitting"), 1, "the edit is lost");
    assert.equal(app.integrity(), "ok");
  });
});

scenario("9 links and second launches", (check, app) => {
  const link = "jade://study/Sample%3A%3AWorld%20capitals";
  const studies = () => soon("the deck of the link", async () => {
    const front = (await app.cardText())?.trim();
    if (!front) return false;
    const [row] = app.rows("select replace(d.name, char(31), '::') as name from cards c join notes n on n.id = c.nid join decks d on d.id = c.did where n.flds like ? || char(31) || '%'", front);
    return row?.name === "Sample::World capitals" || (await app.text()).includes("World capitals");
  }, 15_000);
  const oneApp = async () => {
    await soon("one app only", () => app.s.appPids().length === 1, 10_000);
    await sleep(1500);
    assert.equal(app.s.appPids().length, 1);
  };

  check("9 a link opens its deck in the running app", async () => {
    await app.welcome("Try the sample deck");
    await app.sees("Study Now");
    await app.click("Today");
    const second = app.s.startAgain(link);
    await studies();
    await soon("the second launch to end", () => second.exitCode !== null);
    assert.equal(second.exitCode, 0, second.tail);
    await oneApp();
  });

  check("9 a link starts the closed app at its deck", async () => {
    await app.s.press("ctrl+q");
    await soon("the app to end", () => app.s.appPid() === null);
    await app.wd.stop();
    await app.launch([link]);
    await studies();
  });

  check("9 a file opened while the app runs shows Import", async () => {
    app.s.startAgain(give(app, "walk.apkg"));
    await app.sees("walk.apkg");
    await oneApp();
    await app.s.press("Escape");
  });

  check("9 two starts at once give one app", async () => {
    const db = app.s.collection();
    await app.s.press("ctrl+q");
    await soon("the app to end", () => app.s.appPid() === null);
    await app.wd.stop();
    const both = [app.s.startAgain(), app.s.startAgain()];
    await soon("the app", () => app.s.appPids().length >= 1, 10_000);
    await soon("one of them to end", () => both.filter((c) => c.exitCode !== null).length === 1, 20_000);
    await soon("the collection to be open", () => app.s.collection() === db, 20_000);
    await oneApp();
    const [ended] = both.filter((c) => c.exitCode !== null);
    assert.equal(ended.exitCode, 0, ended.tail);
    app.db = db;
    await app.s.press("ctrl+q");
    await soon("the app to end", () => app.s.appPids().length === 0);
    assert.equal(app.integrity(), "ok");
  });
});

scenario("10 an input method", (check, app) => {
  let main;
  const KA = "\u304b";

  // wry gives the input method no preedit (webkitgtk/mod.rs, set_enable_preedit(false)): what is
  // being composed is in the input method's own window, and the page gets it when it is committed.
  check("10 Add takes composed text, and Return only commits it", async () => {
    await importOpened(app);
    [main] = await app.wd.windows();
    await app.newWindow(() => app.s.press("ctrl+n"));
    await keyboard(app);
    await app.clickCss(".ProseMirror");
    await app.s.press("k", "a");
    await sleep(500);
    assert.equal((await fieldTexts(app))[0], "", "letters of the composition are in the field");
    await app.s.press("Return");
    await soon("the syllable", async () => (await fieldTexts(app))[0] === KA);
    await app.s.press("k", "a", "Return");
    await soon("both syllables on one line", async () => (await fieldTexts(app))[0] === KA + KA);
    await sleep(1000);
    await app.s.press("ctrl+w");
    await app.click("Discard Changes");
    await soon("Add to close", async () => (await app.wd.windows()).length === 1);
    await app.wd.switchTo(main);
  }, { step: true });

  check("10 the type-in box takes composed text, and Return only commits it", async () => {
    await app.click("Study All");
    await app.card("Font front");
    const value = () => app.inCard("const e = document.querySelector('input#typeans'); return e ? e.value : null");
    await soon("the type-in box", async () => (await value()) === "");
    await keyboard(app);
    await app.s.press("k", "a", "Return");
    await soon("the syllable", async () => (await value()) === KA);
    await sleep(800);
    assert.equal(await value(), KA, "the Return that commits showed the answer");
    await app.s.press("Return");
    await soon("the answer", async () => (await app.inCard("return document.getElementById('typeans').innerText"))?.includes(KA));
  }, { knownBug: "WALK-IME: no input method in the type-in box until it is clicked" });
}, { opening: ["typed-font.apkg"], inputMethod: true });

scenario("11 cards made by Anki", (check, app) => {
  check("11 the typed answer has the font and size of its field", async () => {
    await importOpened(app);
    await app.click("Study All");
    await app.card("Font front");
    const style = () => app.inCard("const c = getComputedStyle(document.getElementById('typeans')); return [c.fontFamily.replaceAll('\"', ''), c.fontSize]");
    assert.deepEqual(await style(), ["DejaVu Sans Mono", "31px"], "the box");
    await app.s.type("mono ward"); // the box has the focus; the frame hides that from scripts
    await soon("the typing", () => app.inCard("return document.getElementById('typeans').value === 'mono ward'"));
    await app.s.press("Return");
    await soon("the comparison", async () => (await app.inCard("return document.getElementById('typeans').innerText"))?.includes("mono word"));
    // The reference puts it in a <code>, so only the size of the field shows (qt/aqt/reviewer.py:781).
    assert.deepEqual(await style(), ["monospace", "31px"], "the comparison");
  });
  check("11 nothing failed in the page", () => noErrors(app));
}, { opening: ["typed-font.apkg"] });

scenario("12 image occlusion from Anki", (check, app) => {
  const look = () => app.inCard(`
    const i = document.querySelector('#image-occlusion-container img');
    const c = document.querySelector('#image-occlusion-canvas');
    if (!i || !c || !c.width) return null;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let painted = 0;
    for (let n = 3; n < d.length; n += 4) if (d[n]) painted++;
    const a = i.getBoundingClientRect(), b = c.getBoundingClientRect();
    return { picture: [i.naturalWidth, i.naturalHeight], covered: painted / (d.length / 4), off: Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) }`);

  check("12 the picture is drawn under its masks, and the answer uncovers it", async () => {
    await importOpened(app);
    await app.click("Study All");
    const question = await soon("the masks", async () => {
      const seen = await look();
      return seen?.covered > 0 && seen;
    });
    assert.deepEqual(question.picture, [400, 300]);
    assert.ok(question.off <= 1, `the masks lie ${question.off} px beside the picture`);
    await app.showAnswer();
    await soon("less to be covered", async () => {
      const seen = await look();
      return seen && seen.covered < question.covered;
    });
  });
  check("12 nothing failed in the page", () => noErrors(app));
}, { opening: ["../../crates/testkit/fixtures/parity/packages/io_shapes.apkg"] });

scenario("13 a file dropped on a field", (check, app) => {
  check("13 a picture dropped on a field is added to it", async () => {
    await app.welcome("Start empty");
    await app.newWindow(() => app.s.press("ctrl+n"));
    await app.clickCss(".ProseMirror");
    await app.wd.exec("window.__at = null; addEventListener('mousemove', (e) => (window.__at = [e.clientX, e.clientY]), true)");
    const source = await app.s.startHelper("dragsource.py", give(app, "../../app/src-tauri/icons/32x32.png"));
    // The pointer counts from the screen's corner; each window says where it sees it.
    let at = [0, 0];
    const to = async (x, y) => {
      await app.s.move(x - at[0], y - at[1]);
      at = [x, y];
    };
    await app.s.move(-9000, -9000);
    await sleep(500);
    let page;
    let files;
    for (let y = 20; y < 1000 && !(page && files); y += 60) {
      for (let x = 20; x < 1400 && !(page && files); x += 60) {
        source.lines.length = 0;
        await app.wd.exec("window.__at = null"); // only what this very point gives counts
        await to(x, y);
        await sleep(20);
        if (source.lines.length) files ??= [x, y];
        const seen = await app.wd.exec("return window.__at");
        if (seen) page ??= [x - seen[0], y - seen[1]];
      }
    }
    assert.ok(page && files, `the pointer never came over the ${page ? "files" : "page"}`);
    const box = await app.wd.exec("const b = document.querySelector('.ProseMirror').getBoundingClientRect(); return [b.x + 60, b.y + b.height / 2]");
    const target = [page[0] + box[0], page[1] + box[1]];
    await to(...files);
    await sleep(200);
    await app.s.button(true);
    await sleep(100);
    for (let n = 1; n <= 40; n++) {
      await to(files[0] + ((target[0] - files[0]) * n) / 40, files[1] + ((target[1] - files[1]) * n) / 40);
      await sleep(20);
    }
    await sleep(500);
    await app.s.button(false);
    await soon("the end of the drag", () => source.lines.includes("ended"));
    const way = JSON.stringify({ page, files, target, said: source.lines.slice(-6) });
    assert.ok(!source.lines.includes("refused"), `the window refused the file: ${way}`);
    await soon("the picture in the field", () => app.wd.exec("return document.querySelector('.ProseMirror img[src]')?.naturalWidth === 32"));
  });
});
