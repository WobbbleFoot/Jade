/**
 * `followHeading` (AW-MOTION, DESIGN_SYSTEM §4): focus reaches the new screen's heading when it
 * appears after the screen change, and stops waiting when the user or the page moves on.
 */
import { HEADING_WAIT_MS, followHeading } from "./follow-heading";

let page: HTMLElement;
let stop: (() => void) | undefined;

beforeEach(() => {
  page = document.createElement("main");
  document.body.append(page);
});

afterEach(() => {
  stop?.();
  page.remove();
  vi.useRealTimers();
});

/** Lets the MutationObserver deliver its records. */
const settle = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

function addHeading(text: string): HTMLElement {
  const h1 = document.createElement("h1");
  h1.textContent = text;
  page.append(h1);
  return h1;
}

it("focuses a heading that is already there, without scrolling, and makes it focusable", () => {
  const h1 = addHeading("Deck");
  stop = followHeading(page);
  expect(document.activeElement).toBe(h1);
  expect(h1.tabIndex).toBe(-1);
});

it("reveals bug: leaves focus that is somewhere when it starts (a field the user clicked)", async () => {
  const h1 = addHeading("Deck");
  const field = document.createElement("input");
  page.append(field);
  field.focus();
  stop = followHeading(page);
  expect(document.activeElement).toBe(field);
  // It has stopped: focus falling to <body> later is not its to place.
  field.remove();
  h1.remove();
  addHeading("Deck");
  await settle();
  expect(document.activeElement).toBe(document.body);
});

it("focuses the heading when it appears", async () => {
  stop = followHeading(page);
  expect(document.activeElement).toBe(document.body);
  const h1 = addHeading("Deck");
  await settle();
  expect(document.activeElement).toBe(h1);
});

it("moves on to the heading that replaces the one it focused", async () => {
  const standIn = addHeading("Loading");
  stop = followHeading(page);
  expect(document.activeElement).toBe(standIn);
  standIn.remove();
  const h1 = addHeading("Deck");
  await settle();
  expect(document.activeElement).toBe(h1);
});

it("skips headings in hidden or inert parts", async () => {
  stop = followHeading(page);
  const hidden = document.createElement("div");
  hidden.hidden = true;
  hidden.append(document.createElement("h1"));
  page.append(hidden);
  const h1 = addHeading("Deck");
  await settle();
  expect(document.activeElement).toBe(h1);
});

it.each([
  ["a key is pressed", () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }))],
  ["the pointer is pressed", () => window.dispatchEvent(new Event("pointerdown"))],
  ["a newer navigation stops it", () => stop?.()],
])("stops waiting once %s", async (_label, act) => {
  stop = followHeading(page);
  act();
  addHeading("Deck");
  await settle();
  expect(document.activeElement).toBe(document.body);
});

it("leaves focus the page put elsewhere, even when that element goes", async () => {
  const button = document.createElement("button");
  page.append(button);
  stop = followHeading(page);
  button.focus();
  button.remove();
  addHeading("Deck");
  await settle();
  expect(document.activeElement).toBe(document.body);
});

it(`stops waiting after ${String(HEADING_WAIT_MS)} ms`, async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  stop = followHeading(page);
  vi.advanceTimersByTime(HEADING_WAIT_MS - 1);
  const early = addHeading("Early");
  await settle();
  expect(document.activeElement).toBe(early);
  early.remove();
  vi.advanceTimersByTime(1);
  addHeading("Late");
  await settle();
  expect(document.activeElement).toBe(document.body);
});
