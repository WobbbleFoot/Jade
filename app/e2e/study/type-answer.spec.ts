/// <reference lib="dom" />
/**
 * STUDY-WIRE A2: "type in the answer" in Study, in the mock app (`?typeAnswer=1`: three typed cards,
 * then an ordinary one), with real key presses into the sandboxed card frame (DESIGN_SYSTEM §5.3,
 * ADR-0006). Runs in the `chromium` and `webkit` projects: WebKit is the engine family of the Linux
 * and macOS webviews, and the one that may refuse to focus a frame the user has never touched.
 * The comparison itself is the core's and tested there; the wrong answer here is the core's own
 * output, HTML and tokens, copied from its tests (`CORE_ANSWERS` in the study mock).
 *
 * `TYPE_SHOTS=<dir>` also saves pictures of a wrong, a right and an empty answer in light, dark and
 * forced colours.
 */
import { join } from "node:path";
import process from "node:process";
import { type Page, expect, test } from "@playwright/test";
import { axeViolations } from "../a11y/helpers";
import { waitForCardFrames } from "../gallery-helpers";
import { modKey } from "../keys";

// The trace recorder works inside the card's frame, and hangs on the built-ins that one of the hostile
// scripts below breaks. Playwright takes this for a whole file only.
test.use({ trace: "off" });

const frame = (page: Page) => page.frameLocator('[data-slot-role="active"] iframe');
const box = (page: Page) => frame(page).locator("input#typeans");
const comparison = (page: Page) => frame(page).locator("code#typeans");
const good = (page: Page) => page.getByRole("button", { name: /^Good\b/ });
const status = (page: Page) => page.getByRole("region", { name: "Card area" }).getByRole("status");
const texts = (page: Page, cls: string) => comparison(page).locator(`.${cls}`).allTextContents();

/** Opens the Typing deck's Study with the keyboard only, so nothing has touched the card frame. */
async function openTyping(page: Page, theme: "light" | "dark" | "system" = "light") {
  await page.addInitScript((colorScheme) => {
    localStorage.setItem("jade.appearance.v2", JSON.stringify({ colorScheme }));
  }, theme);
  await page.goto("/?typeAnswer=1");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await page.keyboard.press(`${await modKey(page)}+K`);
  await page.getByRole("combobox", { name: "Search actions and screens" }).fill("study now");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await waitForCardFrames(page);
}

const WRONG = "y ahora qe vamosa hacer";
const EXPECTED = "¿Y ahora qué vamos a hacer?";

/**
 * The keyboard is with the card. WebKit lets no script focus the box itself in a frame the user has
 * not acted in: there the frame has the focus, and the first key typed goes into the box.
 */
async function expectReady(page: Page, value = "") {
  await expect(page.locator('[data-slot-role="active"] iframe')).toBeFocused();
  await expect(box(page)).toHaveValue(value);
  if (test.info().project.name === "chromium") await expect(box(page)).toBeFocused();
}

/** The next typed card is up, its box empty and ready to be typed in. */
async function nextBox(page: Page, front: string) {
  await expect(frame(page).getByText(front)).toBeVisible();
  await expectReady(page);
}

test("the first typed card has the keyboard: digits and spaces are typed, ↩ compares", async ({
  page,
}) => {
  await openTyping(page);
  await expectReady(page);
  await page.keyboard.type("3 cosas");
  await expect(box(page)).toHaveValue("3 cosas");
  await expect(box(page)).toBeFocused();
  // Neither the digit nor the space reached the reviewer.
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await box(page).fill(EXPECTED);
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText(EXPECTED);
  expect(await texts(page, "typeGood")).toEqual([EXPECTED]);
  await expect(status(page)).toHaveText("Answer shown. Correct.");
  await expect(good(page)).toBeFocused();
});

test("a session on the keyboard: type, ↩, 3, and the next card's box is ready", async ({
  page,
}) => {
  await openTyping(page);
  await expectReady(page);
  await page.keyboard.type(WRONG);
  await page.keyboard.press("Enter");
  // The core's own output for this answer, dashes included.
  await expect(comparison(page)).toHaveText(
    "y ahora qe vamos-a hacer-↓¿Y ahora qué vamos a hacer?",
  );
  expect(await texts(page, "typeBad")).toEqual(["y", "e"]);
  expect(await texts(page, "typeMissed")).toEqual(["-", "-", "¿Y", "ué", " ", "?"]);
  await expect(status(page)).toHaveText(
    `Answer shown. You typed ${WRONG}. The answer is ${EXPECTED}.`,
  );
  await page.keyboard.press("3");

  // {{FrontSide}}, a rule and {{type:nc:Back}}: marks are not needed, but shown.
  await nextBox(page, "coffee");
  await page.keyboard.type("cafe");
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText("café");
  await expect(status(page)).toHaveText("Answer shown. Correct.");
  await page.keyboard.press("3");

  // An empty box: just the answer.
  await nextBox(page, "dog");
  await page.keyboard.press("Enter");
  await expect(comparison(page)).toHaveText("perro");
  await expect(status(page)).toHaveText("Answer shown. The answer is perro.");
  await page.keyboard.press("3");

  // An ordinary card: no box, the frame has no focus, and Space reveals as ever.
  await expect(frame(page).getByText("house")).toBeVisible();
  await waitForCardFrames(page);
  await expect(box(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(frame(page).getByText("casa")).toBeVisible();
  await expect(status(page)).toHaveText("Answer shown");
});

test("Show Answer reads the box, and a theme change keeps what was typed", async ({ page }) => {
  await openTyping(page, "system");
  await expectReady(page);
  await page.keyboard.type("ahora");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(frame(page).locator("body")).toHaveClass(/nightMode/);
  await expect(box(page)).toHaveValue("ahora");
  await expect(box(page)).toBeFocused();
  await page.getByRole("button", { name: "Show Answer" }).click();
  await expect(status(page)).toHaveText(
    `Answer shown. You typed ahora. The answer is ${EXPECTED}.`,
  );
});

// The menu hands the focus back to its button, where these letters are Edit, Options and Card Info.
test("after Bury from the ••• menu, the next card's box has the keyboard", async ({ page }) => {
  await openTyping(page);
  await expectReady(page);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /^Bury Card/ }).click();
  await nextBox(page, "coffee");
  await page.keyboard.type("eoi");
  await expect(box(page)).toHaveValue("eoi");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
});

// T1: a reveal moves focus from the card into the app, where the next key would grade, bury or
// delete. Only a real ↩ may cause it: a card's script can post the message or fake the key, and gets
// no further than changing the text.
test("a script in the card can't submit: no reveal, and the focus stays in the card", async ({
  page,
}) => {
  await openTyping(page);
  await expectReady(page);
  const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const card = await handle.contentFrame();
  if (!card) throw new Error("no card frame");
  await card.evaluate(() => {
    document
      .getElementById("typeans")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    for (const submit of [true, false])
      parent.postMessage({ v: 1, type: "typeAnswer", value: "forged", submit }, "*");
  });
  // A round trip through the page: the messages above have been handled by then.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener("message", resolve, { once: true });
        postMessage("probe", "*");
      }),
  );
  await waitForCardFrames(page);
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  await expect(good(page)).toHaveCount(0);
  await expect(page.locator('[data-slot-role="active"] iframe')).toBeFocused();
  // The messages did arrive: their text was taken.
  await page.getByRole("button", { name: "Show Answer" }).click();
  await expect(status(page)).toHaveText(
    `Answer shown. You typed forged. The answer is ${EXPECTED}.`,
  );
});

/**
 * What a hostile card's script can do before the user's next key (T1): it shares the frame with the
 * runtime, so it may replace any built-in the runtime looks up later, or move the focus. The keys
 * below are real presses; a scripted event can't show any of this.
 */
const ATTACKS: [name: string, attack: () => void, focus: "box" | "card" | "app"][] = [
  [
    "every key says it is Enter",
    () => {
      Object.defineProperty(KeyboardEvent.prototype, "key", { get: () => "Enter" });
    },
    "box",
  ],
  [
    "the event itself says it is Enter",
    () => {
      addEventListener(
        "keydown",
        (e) => {
          Object.defineProperty(e, "key", { get: () => "Enter" });
        },
        true,
      );
    },
    "box",
  ],
  [
    "no element is an input any more",
    () => {
      for (const type of [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, HTMLElement])
        Object.defineProperty(type, Symbol.hasInstance, { value: () => false });
    },
    "box",
  ],
  [
    "every key says Enter and the box is no input",
    () => {
      Object.defineProperty(KeyboardEvent.prototype, "key", { get: () => "Enter" });
      Object.defineProperty(HTMLInputElement, Symbol.hasInstance, { value: () => false });
    },
    "box",
  ],
  [
    "every key says it is Mod+B, which opens Browse even from the box",
    () => {
      Object.defineProperty(KeyboardEvent.prototype, "key", { get: () => "b" });
      Object.defineProperty(KeyboardEvent.prototype, "code", { get: () => "KeyB" });
      const mod = navigator.userAgent.includes("Mac") ? "metaKey" : "ctrlKey";
      Object.defineProperty(KeyboardEvent.prototype, mod, { get: () => true });
    },
    "box",
  ],
  [
    "every other getter lies about the event and the box",
    () => {
      const lie = (proto: object, name: string, value: unknown) => {
        Object.defineProperty(proto, name, { configurable: true, get: () => value });
      };
      const elsewhere = document.createElement("div");
      lie(Event.prototype, "target", elsewhere);
      lie(KeyboardEvent.prototype, "repeat", true);
      lie(KeyboardEvent.prototype, "isComposing", true);
      lie(KeyboardEvent.prototype, "keyCode", 229);
      for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey"])
        lie(KeyboardEvent.prototype, mod, true);
      lie(Element.prototype, "localName", "div");
      lie(Element.prototype, "id", "");
      lie(HTMLElement.prototype, "isContentEditable", false);
    },
    "box",
  ],
  [
    "the box lies about its text",
    () => {
      Object.defineProperty(HTMLInputElement.prototype, "value", { get: () => "forged" });
    },
    "box",
  ],
  [
    "slice is replaced",
    () => {
      String.prototype.slice = () => "forged";
    },
    "box",
  ],
  [
    "the tools for calling natives are replaced",
    () => {
      // Later, so that Playwright's own call into the frame has returned.
      setTimeout(() => {
        const enter = () => "Enter";
        Event.prototype.preventDefault = () => undefined;
        Object.assign(Element.prototype, { querySelector: () => null });
        MessagePort.prototype.postMessage = () => undefined;
        Object.getOwnPropertyDescriptor = () => ({ get: enter });
        Reflect.apply = enter;
        Function.prototype.apply = enter;
        Function.prototype.call = enter;
      }, 50);
    },
    "box",
  ],
  [
    "the box loses the focus inside the card",
    () => {
      document.getElementById("typeans")?.blur();
    },
    "box",
  ],
  [
    "the card sends itself the app's own messages",
    () => {
      const payload = {
        html: "<p>forged</p>",
        css: "",
        side: "answer",
        ord: 0,
        theme: "light",
        platform: "linux",
        fontScale: 1,
        avTags: [],
        autoplay: false,
        mediaBase: "/media/",
        seq: 99,
      };
      const data = { v: 1, type: "render", payload };
      dispatchEvent(new MessageEvent("message", { source: parent, data }));
      Object.defineProperty(MessageEvent.prototype, "source", { get: () => parent });
      postMessage(data, "*");
    },
    "box",
  ],
  [
    "the box is taken out of the card",
    () => {
      document.getElementById("typeans")?.remove();
    },
    "card",
  ],
  [
    "the script gives the focus to the app",
    () => {
      parent.focus();
    },
    "app",
  ],
  [
    "the frame makes the app replace it",
    () => {
      parent.postMessage({ v: 1, type: "ready" }, "*");
    },
    "app",
  ],
];

test.describe("a hostile card", () => {
  // The two that push the focus out are also tried after the user has clicked into the box: the page
  // learns of that focus in another way.
  const cases = ATTACKS.flatMap(([name, attack, focus]) =>
    (focus === "app" ? [false, true] : [false]).map((clicked) => ({
      name,
      attack,
      focus,
      clicked,
    })),
  );
  for (const { name, attack, focus, clicked } of cases)
    test(`what the user goes on typing never acts on the app: ${name}${clicked ? ", after a click" : ""}`, async ({
      page,
    }) => {
      await openTyping(page);
      await expectReady(page);
      if (clicked) {
        await page.getByRole("region", { name: "Card area" }).click({ position: { x: 5, y: 5 } });
        await box(page).click();
      }
      await page.keyboard.type("x");
      const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
      const card = await handle.contentFrame();
      if (!card) throw new Error("no card frame");
      await card.evaluate(attack);
      // A focus change or a message the script caused has happened by then.
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
      const answered = await page.evaluate(
        () => performance.getEntriesByName("jade:study:answer").length,
      );

      if (focus === "box") {
        // As reviewer keys: "-" buries, a space reveals, a digit grades.
        await page.keyboard.type("new-york 3");
        await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
        await expect(good(page)).toHaveCount(0);
        await expect(box(page)).toBeFocused();
        // The user's own Enter still submits, with what is really in the box.
        await page.keyboard.press("Enter");
        await expect(status(page)).toHaveText(
          `Answer shown. You typed xnew-york 3. The answer is ${EXPECTED}.`,
        );
        await expect(good(page)).toBeFocused();
        return;
      }
      await page.keyboard.type("new-york 3", { delay: 30 });
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
      // Nothing revealed and no other card: either would be announced.
      expect(await status(page).textContent()).toBe("");
      const inCard = await page.evaluate(() => document.activeElement?.tagName);
      expect(inCard).toBe("IFRAME");
      await page.keyboard.type("4");
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(
        await page.evaluate(() => performance.getEntriesByName("jade:study:answer").length),
      ).toBe(answered);
    });
});

test("a hostile card can't turn a harmless key into a flag", async ({ page }) => {
  await openTyping(page);
  await expectReady(page);
  // Outside the box, where the card's keys go to the reviewer and Mod+1 sets the red flag.
  await frame(page).getByText("And what do we do now?").click();
  const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
  const card = await handle.contentFrame();
  if (!card) throw new Error("no card frame");
  await card.evaluate(() => {
    Object.defineProperty(KeyboardEvent.prototype, "key", { get: () => "1" });
    Object.defineProperty(KeyboardEvent.prototype, "code", { get: () => "Digit1" });
    const mod = navigator.userAgent.includes("Mac") ? "metaKey" : "ctrlKey";
    Object.defineProperty(KeyboardEvent.prototype, mod, { get: () => true });
  });
  await page.keyboard.press("x");
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
  // Counted once: a retrying check would only wait for the toast to go.
  expect(await page.getByText(/^Flagged/).count()).toBe(0);
  await expect(page.getByRole("button", { name: "Show Answer" })).toBeEnabled();
  // The same place takes the user's own chord, so the line above is no empty check.
  await page.keyboard.press(`${await modKey(page)}+1`);
  await expect(page.getByText("Flagged red").first()).toBeVisible();
});

// Browsers leave a gap in an underline under a letter that dips below the line: a missing "g" alone
// would then have no mark at all where the grey fill is gone.
test("a missing letter with a descender keeps its underline in forced colours", async ({
  page,
}) => {
  test.skip(test.info().project.name === "webkit", "no forced colours");
  await page.emulateMedia({ forcedColors: "active" });
  await openTyping(page);
  await expectReady(page);
  await page.keyboard.type(WRONG);
  await page.keyboard.press("Enter");
  const missed = comparison(page).locator(".typeMissed").last();
  await missed.evaluate((el) => {
    el.textContent = "g";
  });
  await expect(missed).toHaveText("g");
  await expect(missed).toHaveCSS("text-decoration-line", "underline");
  await expect(missed).toHaveCSS("text-decoration-skip-ink", "none");
});

for (const look of ["light", "dark", "forced"] as const)
  test(`wrong, right and empty answers: marks beyond colour, axe is clean (${look})`, async ({
    page,
  }) => {
    // Playwright's WebKit ignores the emulation: its pictures came out identical to the light ones.
    test.skip(look === "forced" && test.info().project.name === "webkit", "no forced colours");
    // Three cards and three axe scans: 21 s in WebKit on a free machine, past 30 s on a busy one.
    test.slow();
    if (look === "forced") await page.emulateMedia({ forcedColors: "active" });
    await openTyping(page, look === "dark" ? "dark" : "light");
    const answers = [
      ["wrong", WRONG, "coffee"],
      ["right", "cafe", "dog"],
      ["empty", "", null],
    ] as const;
    for (const [state, typed, next] of answers) {
      await expectReady(page);
      if (typed) await page.keyboard.type(typed);
      await page.keyboard.press("Enter");
      await expect(comparison(page)).toBeVisible();
      await waitForCardFrames(page);
      if (state === "wrong") {
        // Colour is not the only mark (WCAG 1.4.1).
        await expect(comparison(page).locator(".typeBad").first()).toHaveCSS(
          "text-decoration-line",
          "line-through",
        );
        await expect(comparison(page).locator(".typeMissed").first()).toHaveCSS(
          "text-decoration-line",
          "underline",
        );
      }
      const dir = process.env.TYPE_SHOTS;
      if (dir)
        await page.locator("[data-tile]").screenshot({
          path: join(dir, `type-answer-${test.info().project.name}-${look}-${state}.png`),
        });
      expect(await axeViolations(page), state).toEqual([]);
      if (next === null) continue;
      await page.keyboard.press("3");
      await nextBox(page, next);
    }
  });

for (const [name, attack, first, chord, wait] of [
  ["A plain", false, "", "Meta+1", 0],
  ["B x first", false, "x", "Meta+1", 0],
  ["C attack", true, "", "Meta+1", 0],
  ["D digit code", false, "", "Meta+Digit1", 0],
  ["E control", false, "", "Control+1", 0],
  ["F waits", false, "", "Meta+1", 1500],
  ["G attack x", true, "x", "Meta+1", 0],
] as const)
  test(`DIAG ${name}`, async ({ page }) => {
    const said: string[] = [];
    page.on("console", (m) => said.push(m.text()));
    await openTyping(page);
    await expectReady(page);
    await frame(page).getByText("And what do we do now?").click();
    const handle = await page.locator('[data-slot-role="active"] iframe').elementHandle();
    const card = await handle.contentFrame();
    if (!card) throw new Error("no card frame");
    await card.evaluate((attacked) => {
      const get = (n: string) => Object.getOwnPropertyDescriptor(KeyboardEvent.prototype, n)?.get;
      const [key, code, meta, ctrl] = ["key", "code", "metaKey", "ctrlKey"].map(get);
      for (const t of ["keydown", "keyup", "focus", "blur"])
        window.addEventListener(
          t,
          (e) =>
            console.log(
              "CARD", t, e.isTrusted, key?.call(e), code?.call(e), "m", meta?.call(e), "c", ctrl?.call(e),
              (e as KeyboardEvent).repeat, document.activeElement?.tagName, document.hasFocus(),
            ),
          true,
        );
      if (!attacked) return;
      Object.defineProperty(KeyboardEvent.prototype, "key", { get: () => "1" });
      Object.defineProperty(KeyboardEvent.prototype, "code", { get: () => "Digit1" });
      const mod = navigator.userAgent.includes("Mac") ? "metaKey" : "ctrlKey";
      Object.defineProperty(KeyboardEvent.prototype, mod, { get: () => true });
    }, attack);
    await page.evaluate(() => {
      window.addEventListener("keydown", (e) => console.log("HOST", e.key, e.metaKey, document.activeElement?.tagName), true);
      new MutationObserver(() => {
        const s = document.body.innerText.match(/Flagged[^\n]*|flag[^\n]*/i)?.[0];
        if (s) console.log("SEEN", s);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    if (first) await page.keyboard.press(first);
    if (wait) await page.waitForTimeout(wait);
    await page.keyboard.press(chord);
    await page.waitForTimeout(1500);
    const ua = await page.evaluate(() => `${navigator.userAgent} | ${navigator.platform}`);
    throw new Error(`DIAG ${name}: ${ua}\n${said.join("\n")}`);
  });
