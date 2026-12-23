// DESIGN_SYSTEM §5.3: Space/↩ show the answer, then Space/↩ = Good; 1–4 answer.
import { isButtonTarget, type StudyKey, studyKeyAction, trackKeyboardFocus } from "./keys";

const k = (key: string, extra: Partial<StudyKey> = {}): StudyKey => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  repeat: false,
  ...extra,
});

describe("studyKeyAction", () => {
  it("Space and Enter reveal on the question", () => {
    expect(studyKeyAction(k(" "), "question")).toEqual({ type: "reveal" });
    expect(studyKeyAction(k("Enter"), "question")).toEqual({ type: "reveal" });
  });
  it("Space and Enter answer Good on the answer", () => {
    expect(studyKeyAction(k(" "), "answer")).toEqual({ type: "answer", rating: "good" });
    expect(studyKeyAction(k("Enter"), "answer")).toEqual({ type: "answer", rating: "good" });
  });
  it("1–4 map to Again/Hard/Good/Easy only on the answer side", () => {
    expect(studyKeyAction(k("1"), "answer")).toEqual({ type: "answer", rating: "again" });
    expect(studyKeyAction(k("2"), "answer")).toEqual({ type: "answer", rating: "hard" });
    expect(studyKeyAction(k("3"), "answer")).toEqual({ type: "answer", rating: "good" });
    expect(studyKeyAction(k("4"), "answer")).toEqual({ type: "answer", rating: "easy" });
    expect(studyKeyAction(k("1"), "question")).toBeNull();
  });
  it("ignores modifiers, auto-repeat and other phases", () => {
    expect(studyKeyAction(k("1", { metaKey: true }), "answer")).toBeNull();
    expect(studyKeyAction(k("1", { ctrlKey: true }), "answer")).toBeNull();
    expect(studyKeyAction(k(" ", { altKey: true }), "answer")).toBeNull();
    expect(studyKeyAction(k(" ", { repeat: true }), "answer")).toBeNull();
    expect(studyKeyAction(k(" "), "loading")).toBeNull();
    expect(studyKeyAction(k("x"), "answer")).toBeNull();
  });
});

// AW-REF-c1 r2: Space/↩ on a focused button press that button, not the reviewer's reveal/Good.
describe("isButtonTarget", () => {
  const el = (html: string) => {
    const host = document.createElement("div");
    host.innerHTML = html;
    return host.firstElementChild;
  };
  it("is true for buttons, links and role=button, and for what is inside them", () => {
    expect(isButtonTarget(el("<button>Undo</button>"))).toBe(true);
    expect(isButtonTarget(el('<a href="#x">Go</a>'))).toBe(true);
    expect(isButtonTarget(el('<div role="button" tabindex="0">X</div>'))).toBe(true);
    expect(
      isButtonTarget(el("<button><span>Undo</span></button>")?.firstElementChild ?? null),
    ).toBe(true);
  });
  it("is false for the card area, tooltip triggers, the page and non-elements", () => {
    expect(isButtonTarget(el('<div role="region" tabindex="0">Card</div>'))).toBe(false);
    expect(isButtonTarget(el('<h2 tabindex="0">Deck</h2>'))).toBe(false);
    expect(isButtonTarget(el("<a>no href</a>"))).toBe(false);
    expect(isButtonTarget(document.body)).toBe(false);
    expect(isButtonTarget(window)).toBe(false);
    expect(isButtonTarget(null)).toBe(false);
  });
});

// AW-REF-c1 r3: the Space/↩ button guard holds for keyboard focus only (like :focus-visible).
describe("trackKeyboardFocus", () => {
  it("tells what Tab reached from focus any other key or a pointer moved", () => {
    const a = document.createElement("button");
    const b = document.createElement("button");
    document.body.append(a, b);
    const t = trackKeyboardFocus(window);
    const key = (name: string) =>
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    try {
      a.focus();
      expect(t.reachedWithTab(a)).toBe(false);
      key("Tab");
      b.focus();
      expect(t.reachedWithTab(b)).toBe(true);
      expect(t.reachedWithTab(a)).toBe(false);
      // Other keys leave it reached until the focus moves; a menu then hands the focus back.
      key("Enter");
      expect(t.reachedWithTab(b)).toBe(true);
      a.focus();
      b.focus();
      expect(t.reachedWithTab(b)).toBe(false);
      key("Tab");
      a.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      a.focus();
      expect(t.reachedWithTab(a)).toBe(false);
      expect(t.reachedWithTab(null)).toBe(false);
    } finally {
      t.dispose();
      a.remove();
      b.remove();
    }
  });

  it("tells keyboard focus from pointer focus", () => {
    const a = document.createElement("button");
    const b = document.createElement("button");
    document.body.append(a, b);
    const t = trackKeyboardFocus(window);
    try {
      // Focus from code with no pointer before it counts as keyboard focus.
      a.focus();
      expect(t.hasKeyboardFocus(a)).toBe(true);
      b.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      b.focus();
      expect(t.hasKeyboardFocus(b)).toBe(false);
      // A menu handing focus back after a mouse pick: still pointer focus.
      a.focus();
      expect(t.hasKeyboardFocus(a)).toBe(false);
      // Tab: a key, then the focus move.
      b.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      b.focus();
      expect(t.hasKeyboardFocus(b)).toBe(true);
      expect(t.hasKeyboardFocus(a)).toBe(false);
      expect(t.hasKeyboardFocus(null)).toBe(false);
    } finally {
      t.dispose();
      a.remove();
      b.remove();
    }
  });
});
