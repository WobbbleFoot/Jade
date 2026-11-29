/**
 * `rememberFocus` (PALETTE-OPENER): finds the focused element again after a lazy trigger was
 * rebuilt under it, so a palette or sheet can hand focus back to a real element.
 */
import { rememberFocus } from "./lazy-popup";

function trigger(id: string): HTMLElement {
  const root = document.createElement("div");
  root.setAttribute(`data-lazy-popup-${id}`, "");
  const button = document.createElement("button");
  root.append(button);
  return root;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("rememberFocus", () => {
  it("returns the same element while it is still in the page", () => {
    const root = trigger("a");
    document.body.append(root);
    const button = root.querySelector("button");
    button?.focus();
    expect(rememberFocus()()).toBe(button);
  });

  it("follows the trigger's marker to the rebuilt element", () => {
    const old = trigger("a");
    document.body.append(old);
    old.querySelector("button")?.focus();
    const find = rememberFocus();
    const fresh = trigger("a");
    old.replaceWith(fresh);
    expect(find()).toBe(fresh.querySelector("button"));
  });

  it("is null when the element is gone and was not a lazy trigger", () => {
    const plain = document.createElement("button");
    document.body.append(plain);
    plain.focus();
    const find = rememberFocus();
    plain.remove();
    expect(find()).toBeNull();
  });
});
