/**
 * The browser's own getters and methods, taken before any card script can run (T1).
 *
 * The runtime shares its frame, and so every prototype, with the card's scripts. A script can make
 * `KeyboardEvent.prototype.key` answer "Enter" for every key, or `x instanceof HTMLInputElement`
 * answer false, and so choose what the runtime believes about a real key press. Whatever leads from
 * a real event to the private port is therefore read through this module and nothing else: no
 * `event.key`, no `instanceof`, no method called on a page object or a string. `isTrusted` is the
 * one exception: the browser puts it on each event itself and it can't be redefined.
 *
 * Import this from the frame's entry, so it runs before the first card.
 */
const apply = Reflect.apply;
const describe = Object.getOwnPropertyDescriptor;

/** Reads `proto`'s native `name`; undefined when `target` is no such object, or it has none. */
function getter(proto: object, name: string): (target: unknown) => unknown {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its `this` by `apply`
  const get = describe(proto, name)?.get;
  return (target) => {
    if (!get) return undefined;
    try {
      return apply(get, target, []) as unknown;
    } catch {
      return undefined; // Not one of these: a native getter refuses a foreign object.
    }
  };
}

/** Calls `proto`'s native `name` on `target`; undefined when `target` is no such object. */
function method(proto: object, name: string): (target: unknown, ...args: unknown[]) => unknown {
  const fn = describe(proto, name)?.value as (...args: unknown[]) => unknown;
  return (target, ...args) => {
    try {
      return apply(fn, target, args);
    } catch {
      return undefined;
    }
  };
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export const eventTarget = getter(Event.prototype, "target");
const path = method(Event.prototype, "composedPath");
/** The target, or the element inside an open shadow root that the event really came from. */
export const innerTarget = (event: Event): unknown =>
  (path(event) as unknown[] | undefined)?.[0] ?? eventTarget(event);
export const eventPhase = getter(Event.prototype, "eventPhase");
export const isPrevented = getter(Event.prototype, "defaultPrevented");
export const preventDefault = method(Event.prototype, "preventDefault");

const key = getter(KeyboardEvent.prototype, "key");
const code = getter(KeyboardEvent.prototype, "code");
const keyCode = getter(KeyboardEvent.prototype, "keyCode");
const repeat = getter(KeyboardEvent.prototype, "repeat");
const isComposing = getter(KeyboardEvent.prototype, "isComposing");
const ctrlKey = getter(KeyboardEvent.prototype, "ctrlKey");
const metaKey = getter(KeyboardEvent.prototype, "metaKey");
const altKey = getter(KeyboardEvent.prototype, "altKey");
const shiftKey = getter(KeyboardEvent.prototype, "shiftKey");
const modifierState = method(KeyboardEvent.prototype, "getModifierState");

const timeStamp = getter(Event.prototype, "timeStamp");
const sincePageStart = method(Performance.prototype, "now");
const page = performance;
const wallClock = Date.now;
/** When the event happened, on the clock the app reads too (`Date.now()`). */
export const happenedAt = (event: Event): number =>
  wallClock() - ((sincePageStart(page) as number) - (timeStamp(event) as number));

/** What the browser says about a key event, as plain values. */
export function readKey(event: KeyboardEvent) {
  return {
    key: text(key(event)),
    /** The physical key. */
    code: text(code(event)),
    repeat: repeat(event) === true,
    ctrlKey: ctrlKey(event) === true,
    metaKey: metaKey(event) === true,
    altKey: altKey(event) === true,
    shiftKey: shiftKey(event) === true,
    altGraph: modifierState(event, "AltGraph") === true,
    /**
     * Part of an input method's composition. WebKit sends the Enter that accepts one after it has
     * ended, marked only by the legacy key code 229.
     */
    composing: isComposing(event) === true || keyCode(event) === 229,
  };
}

export const localName = getter(Element.prototype, "localName");
export const elementId = getter(Element.prototype, "id");
export const isContentEditable = getter(HTMLElement.prototype, "isContentEditable");
export const focusElement = method(HTMLElement.prototype, "focus");
export const closest = method(Element.prototype, "closest");
export const attribute = method(Element.prototype, "getAttribute");
/** A link's full address. */
export const linkAddress = getter(HTMLAnchorElement.prototype, "href");
export const findIn = method(Element.prototype, "querySelector");
export const activeElement = getter(Document.prototype, "activeElement");
export const bodyOf = getter(Document.prototype, "body");

/** Who sent a message, and what: a card script can redefine both. */
export const messageSource = getter(MessageEvent.prototype, "source");
export const messageData = getter(MessageEvent.prototype, "data");

const value = getter(HTMLInputElement.prototype, "value");
const slice = method(String.prototype, "slice");
/** The first `max` characters in an `<input>`. */
export const inputText = (input: unknown, max: number): string =>
  text(slice(text(value(input)), 0, max));
