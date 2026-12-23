// The real-app walk (REAL-APP-WALK), scenarios 1 to 6: what a person does every day, in the real
// app with a real collection. See README.md. `knownBug` names the row of the never-wired audit
// (docs/helper/NEVER-WIRED-AUDIT.md on the record branch).

import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { soon } from "./page.mjs";
import { give, scenario } from "./scenario.mjs";

const PICTURE_WIDTH = 48; // gen_walk.py

const backups = (app) => {
  const dir = path.join(path.dirname(app.s.collection()), "backups");
  return existsSync(dir) ? readdirSync(dir).length : 0;
};
const noErrors = async (app) => assert.deepEqual(await app.seen("errors"), []);

/** File › Import… up to the sheet's options, for a file of this scenario. */
async function openImport(app, file) {
  await app.s.press("ctrl+shift+i");
  await app.click("Choose File…");
  await app.pickFile(file);
  await app.sees(path.basename(file));
}

scenario("1-2-6 import, study, quit", (check, app) => {
  check("1 importing a deck shows what came in", async () => {
    await app.welcome("Start empty");
    await app.sees("Start by importing a deck");
    app.backupsBefore = backups(app);
    // Opening the file itself waits for DEEPLINK-WIRE (audit row 1): the Import button until then.
    await app.click("Import…");
    await app.click("Choose File…");
    await app.pickFile(give(app, "walk.apkg"));
    await app.sees("walk.apkg");
    await app.click("Import");
    await app.sees("Browse Imported", 30_000);
    const groups = await app.wd.exec("return Object.fromEntries([...document.querySelectorAll('[role=dialog] dl > div')].map((d) => [d.querySelector('dt').innerText, d.querySelector('dd').innerText]))");
    assert.deepEqual(groups, { Added: "5", Updated: "0", Duplicates: "0", Skipped: "0" });
    assert.equal(app.count("notes"), 5);
    assert.equal(app.count("cards"), 5);
  }, { step: true });

  check(
    "1 the promised backup was made",
    () => soon("a new backup file", () => backups(app) > app.backupsBefore, 5000),
    { knownBug: "audit row 5" },
  );

  check(
    "1 Today shows the new cards at once",
    async () => {
      await app.click("Done");
      await app.sees("Study All", 5000);
    },
    { knownBug: "audit row 10" },
  );

  check("2 Study All opens the first card", async () => {
    if (!(await app.text()).includes("Study All")) {
      await app.wd.exec("location.reload()"); // around row 10
      await app.sees("Study All");
      await app.watch();
    }
    await app.click("Study All");
    await app.card("Picture front");
  }, { step: true });

  check(
    "2 the card's picture is drawn",
    async () => {
      const picture = () => app.inCard("const i = document.querySelector('#qa img'); return [i.naturalWidth, i.src]");
      const drawn = await soon("the picture", async () => (await picture())?.[0] === PICTURE_WIDTH, 5000).catch(() => false);
      assert.ok(drawn, `the card's picture is empty: ${await picture()}`);
    },
    { knownBug: "CARD-MEDIA-BASE" },
  );

  check("2 a grade is saved, and undo takes it back", async () => {
    const id = app.rows("select c.id from cards c join notes n on n.id = c.nid where n.flds like 'Picture%'")[0].id;
    const row = () => app.rows("select * from cards where id = ?", id)[0];
    const before = row();
    await app.showAnswer();
    await app.card("Picture back");
    await app.grade("easy");
    await soon("one review", () => app.count("revlog") === 1);
    assert.notDeepEqual(row(), before);
    await app.s.press("ctrl+z");
    await soon("no review", () => app.count("revlog") === 0);
    assert.deepEqual(row(), before);
    await app.card("Picture front");
    await app.showAnswer();
    await app.seen("audio"); // the next card's sound, from before the undo
    await app.grade("easy");
    await soon("one review", () => app.count("revlog") === 1);
    assert.deepEqual(app.rows("select cid, ease from revlog"), [{ cid: id, ease: 4 }]);
  });

  check(
    "2 the card's sound plays",
    async () => {
      await app.card("Sound front");
      const heard = [...(await app.seen("audio"))];
      await soon("the sound to end", async () => {
        heard.push(...(await app.seen("audio")));
        return heard.includes("audio:end");
      }, 5000);
      assert.deepEqual(heard, ["audio:start", "audio:end"]);
    },
    { knownBug: "CARD-MEDIA-BASE" },
  );

  check(
    "2 a formula is drawn",
    async () => {
      if ((await app.cardText()).includes("Sound front")) {
        await app.showAnswer();
        await app.grade("easy");
      }
      await app.card("Formula front");
      await soon("a formula", () => app.inCard("return !!document.querySelector('#qa mjx-container, #qa math, #qa svg') && !document.getElementById('qa').innerText.includes('\\\\(')"), 5000);
    },
    { knownBug: "audit row 3" },
  );

  check("2 a cloze hides its word, then shows it", async () => {
    await app.showAnswer();
    await app.grade("easy");
    assert.match(await app.card("Cloze front"), /Cloze front \[\.\.\.\] end/);
    await app.showAnswer();
    await app.card("Cloze front hidden end");
    await app.grade("easy");
  });

  check(
    "2 a typed answer is compared with the right one",
    async () => {
      await app.card("Type front");
      const typed = await app.inCard("return !!document.querySelector('input#typeans')");
      if (!typed) throw new Error("no field to type the answer in");
      await app.s.type("typed wurd"); // the card gives the field the focus
      let value;
      const arrived = async () => (value = await app.inCard("return document.getElementById('typeans').value")) === "typed wurd";
      if (!(await soon("the typing", arrived, 3000).catch(() => false))) throw new Error(`the answer field has "${value}"`);
      await app.showAnswer();
      await soon("the comparison", async () => (await app.inCard("return document.getElementById('typeans').innerText"))?.includes("typed word"), 5000);
    },
    { knownBug: "audit row 2" },
  );

  check("2 the session ends after the last card, with five reviews", async () => {
    if (await app.wd.exec("return !!document.querySelector('[data-show-answer]:not([disabled])')")) await app.showAnswer();
    await app.grade("easy");
    await app.sees("Session complete");
    assert.equal(app.count("revlog"), 5);
    assert.deepEqual(app.rows("select distinct type, queue from cards"), [{ type: 2, queue: 2 }]);
  });

  check("2 nothing failed in the page", () => noErrors(app));

  check("6 Ctrl+Q ends the app cleanly", async () => {
    const s = app.s;
    s.assertIsolated(); // while it still runs
    app.db = s.collection();
    app.size = await app.wd.exec("return [outerWidth, outerHeight]");
    app.tables = Object.fromEntries(["notes", "cards", "revlog"].map((t) => [t, app.rows(`select * from ${t} order by id`)]));
    await s.press("ctrl+q");
    await soon("the app to end", () => s.appPid() === null);
    // GTK's and WebKit's own lines start with "(" or "**"; the rest is the app's.
    const said = s.log("driver").split("\n").filter((l) => !/^(\(|\*\*|---|$)/.test(l) && !/a11y/.test(l));
    assert.deepEqual(said, []);
    assert.ok(!existsSync(`${app.db}-wal`), "the collection was not closed");
    assert.equal(app.integrity(), "ok");
  });

  check("6 the same collection is there after a restart", async () => {
    await app.wd.stop();
    await app.launch();
    await app.sees("Everything due is studied.");
    assert.ok(!(await app.text()).includes("Welcome to"), "the first-start guide came back");
    assert.equal(app.s.collection(), app.db);
    for (const [table, rows] of Object.entries(app.tables)) assert.deepEqual(app.rows(`select * from ${table} order by id`), rows, table);
  });

  check("6 the window has the size it had", async () => {
    assert.deepEqual(await app.wd.exec("return [outerWidth, outerHeight]"), app.size);
  }, { knownBug: "REAL-APP-WALK new finding 2" });
});

scenario("3 text file", (check, app) => {
  const fields = (tag) => app.rows("select flds from notes where tags like ? order by id", `% ${tag} %`).map((r) => r.flds.split("\x1f"));

  check("3 a text file is read, and its columns can be changed", async () => {
    await app.welcome("Start empty");
    app.backupsBefore = backups(app);
    await openImport(app, give(app, "columns.csv", "one,two,three\nuno,dos,tres\n"));
    const mapping = "[role=dialog]";
    await soon("the columns", () => app.find("Front", { kinds: "[role=combobox]", within: mapping }));
    await app.choose("Front", "Column 2", { within: mapping });
    await app.choose("Back", "Column 3", { within: mapping });
    const shown = (label) => app.wd.exec("return document.querySelector('[role=dialog]').innerText.includes(arguments[0])", [label]);
    assert.ok(await shown("Column 3"));
    const tags = await app.find("Tags for all notes", { kinds: "input" });
    await app.wd.click(tags);
    await app.s.type("walk");
    await app.click("Import");
    await app.sees("Browse Imported", 30_000);
    await soon("two notes", () => fields("walk").length === 2);
  }, { step: true });

  check(
    "3 each field holds the column that was chosen",
    () => assert.deepEqual(fields("walk"), [["two", "three"], ["dos", "tres"]]),
    { knownBug: "audit row 4" },
  );

  check("3 the promised backup was made", () => soon("a new backup file", () => backups(app) > app.backupsBefore, 5000), { knownBug: "audit row 5" });

  check(
    "3 a file that names its note types can be imported as it is",
    async () => {
      await app.click("Done");
      await openImport(app, give(app, "typed.csv", "#separator:comma\n#notetype column:1\nBasic,alpha,beta\n"));
      await soon("Import to be offered", () => app.wd.exec("return [...document.querySelectorAll('[role=dialog] button')].some((b) => b.innerText.trim() === 'Import' && !b.disabled)"), 5000);
    },
    { knownBug: "audit row 25" },
  );

  check(
    "3 changing the separator keeps the tags",
    async () => {
      await app.s.press("Escape");
      await soon("the sheet to close", () => app.wd.exec("return !document.querySelector('[role=dialog]')"));
      await openImport(app, give(app, "columns2.csv", "a;b,c;d\n"));
      const field = () => app.find("Tags for all notes", { kinds: "input" });
      await app.wd.click(await soon("the tags field", field));
      await app.s.type("keep");
      await app.choose("Separated by", "Semicolon");
      const id = await soon("the tags field", field);
      const kept = () => app.wd.exec("return document.querySelector('[role=dialog]').innerText.includes('Semicolon')");
      await soon("the new separator", kept);
      assert.equal(await app.wd.exec("return [...document.querySelectorAll('[role=dialog] input')].find((i) => i.getAttribute('aria-label') === 'Tags for all notes').value"), "keep", id);
    },
    { knownBug: "audit row 26" },
  );
});

/** `newPerDay` of each preset, as stored. */
const newPerDay = (app) => app.rows("select config from deck_config order by id").map((r) => JSON.parse(r.config).newPerDay);

scenario("4 deck options", (check, app) => {
  let main;
  const optionsFor = async (deck) => {
    await app.wd.switchTo(main);
    await app.click(`More actions for ${deck}`);
    await app.click("Options…");
  };
  // The window has a hidden heading of its own before the one with the deck.
  const title = () => app.wd.exec("return [...document.querySelectorAll('h1')].map((h) => h.textContent).find((t) => t.startsWith('Options for')) || ''");

  check("4 Options opens for the deck that was asked", async () => {
    await app.welcome("Try the sample deck");
    await app.sees("Study Now"); // the first sample deck's page
    [main] = await app.wd.windows();
    await app.click("Decks");
    app.options = await app.newWindow(() => optionsFor("World capitals"));
    await soon("its title", async () => (await title()).includes("World capitals"));
  }, { step: true });

  check("4 a saved change is in the collection", async () => {
    const [before] = newPerDay(app);
    await app.click("Increase New cards/day");
    await app.sees("Unsaved changes");
    assert.equal(newPerDay(app)[0], before);
    await app.click("Save");
    await soon("the new limit", () => newPerDay(app)[0] === before + 1);
  });

  check(
    "4 a limit can be set for today only",
    () => soon("the choice", () => app.wd.exec("return [...document.querySelectorAll('[role=radio]')].some((r) => r.innerText.trim() === 'Today only' && !r.hasAttribute('data-disabled') && r.getAttribute('aria-disabled') !== 'true')"), 3000),
    { knownBug: "audit row 27" },
  );

  check(
    "4 opening another deck's options shows that deck",
    async () => {
      await optionsFor("Learn the app");
      await app.wd.switchTo(app.options);
      await soon("the other deck", async () => (await title()).includes("Learn the app"), 5000);
    },
    { knownBug: "audit row 9" },
  );

  check(
    "4 closing with an unsaved change asks first",
    async () => {
      await app.wd.switchTo(app.options);
      await app.click("Increase New cards/day");
      await app.sees("Unsaved changes");
      await app.s.press("ctrl+w");
      await soon("the question", async () => {
        if (!(await app.wd.windows()).includes(app.options)) assert.fail("the window closed and dropped the change");
        return (await app.text()).includes("Save changes to these options?");
      }, 5000);
    },
    { knownBug: "audit row 8" },
  );

  check("4 Options from Study shows the deck of the card", async () => {
    if ((await app.wd.windows()).includes(app.options)) {
      await app.wd.switchTo(app.options);
      await app.click("Don’t Save");
    }
    // Make another deck the current one, then study the whole collection.
    await app.newWindow(() => optionsFor("World capitals"));
    await soon("a title", async () => (await title()) !== "");
    await app.closeWindow(main);
    await app.click("Today");
    await app.click("Study All");
    const front = await app.card("?");
    const deck = app.rows(
      "select replace(d.name, char(31), '::') as name from cards c join notes n on n.id = c.nid join decks d on d.id = c.did where n.flds like ? || char(31) || '%'",
      front.trim(),
    )[0].name;
    if (deck.endsWith("World capitals")) throw new Error("the first card is in the current deck: this proves nothing");
    app.options = await app.newWindow(() => app.s.press("o"));
    await soon("a title", async () => (await title()) !== "");
    assert.ok((await title()).endsWith(deck), `the card is in ${deck}; the window says: ${await title()}`);
  }, { knownBug: "audit S3" });

  let filtered;
  check("4 a filtered deck can be built", async () => {
    await app.closeWindow(main);
    await app.s.press("ctrl+alt+n");
    await app.click("Search", { kinds: "[role=dialog] input, [role=dialog] textarea", within: "body" });
    await app.s.press("ctrl+a");
    await app.s.type("is:new");
    await app.click("Build");
    const deck = () => app.rows("select replace(name, char(31), '::') as name from decks where id in (select did from cards where odid != 0)");
    filtered = (await soon("cards in a filtered deck", () => deck()[0])).name;
  }, { step: true });

  check("4 Options of a filtered deck opens its settings", async () => {
    await app.click("Decks");
    await optionsFor(filtered);
    await soon("its settings", async () => {
      const windows = await app.wd.windows();
      if (windows.length > 1) {
        await app.wd.switchTo(windows.find((w) => w !== main));
        const text = await app.text();
        if (text.includes("Options couldn’t be loaded")) assert.fail("the window says: Options couldn’t be loaded");
      }
      return (await app.text()).includes("Edit Filtered Deck");
    }, 5000);
  }, { knownBug: "audit row 22" });
});

scenario("4b a window opened again", (check, app) => {
  let main;
  const open = async () => {
    await app.newWindow(() => app.click("Options"));
    await app.sees("Options for");
  };

  check("4b it has the size it had", async () => {
    await app.welcome("Try the sample deck");
    await app.sees("Study Now");
    [main] = await app.wd.windows();
    const size = () => app.wd.exec("return [outerWidth, outerHeight]");
    await open();
    const before = await size();
    await app.closeWindow(main);
    await open();
    const after = await size();
    await app.closeWindow(main);
    assert.deepEqual(after, before);
  }, { knownBug: "REAL-APP-WALK new finding 2" });

  check("4b it has its menu and shortcuts", async () => {
    // Not in every run, and at the third to ninth window when it happens: the menu library knows a closed window by its
    // address, and a new window can get the same address (muda gtk/mod.rs:125-139).
    for (let n = 3; n <= 12; n++) {
      await open();
      await app.seen("menu");
      await app.s.press("ctrl+k");
      const came = await soon("the menu's answer", async () => (await app.seen("menu")).includes("commandPalette"), 2000).catch(() => false);
      await app.closeWindow(main);
      assert.ok(came, `window ${n} has no menu: Ctrl+K did nothing`);
    }
  }, { knownBug: "REAL-APP-WALK new finding 1", sometimes: true });
});

scenario("5 first start", (check, app) => {
  check("5 the sample decks are there and can be studied", async () => {
    await app.sees("Remember more, review less");
    await app.click("Next");
    await app.click("Next");
    await app.click("Next");
    await app.click("Try the sample deck");
    await app.sees("Study Now"); // the first sample deck's page
    assert.deepEqual(
      app.rows("select replace(name, char(31), '::') as name from decks where name like 'Sample%' order by name collate binary").map((d) => d.name),
      ["Sample", "Sample::Learn the app", "Sample::World capitals"],
    );
    assert.equal(app.count("cards"), 19);
    await app.click("Study Now");
    await app.card("?");
    await app.showAnswer();
    await app.grade("good");
    await soon("one review", () => app.count("revlog") === 1);
    await app.card("?");
  });
  check("5 nothing failed or was refused in the page", () => noErrors(app));
});
