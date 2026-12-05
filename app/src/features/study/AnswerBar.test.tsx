// Answer buttons (DESIGN_SYSTEM §3 "Answer button", §5.3 "Answer bar").
import { screen, within } from "@testing-library/react";
import { renderThemed } from "../../design/testing";
import type { Rating } from "../../ipc/bindings";
import { AnswerBar, type AnswerBarProps } from "./Reviewer";

// Again 1 min, Hard 10 min (both inside the 20 min learn-ahead limit), Good 4 days, Easy 10 days.
const INTERVALS = [60, 600, 4 * 86_400, 10 * 86_400];

function bar(props: Partial<AnswerBarProps> = {}) {
  const onAnswer = vi.fn<(rating: Rating) => void>();
  renderThemed(
    <AnswerBar
      phase="answer"
      intervals={INTERVALS}
      onReveal={vi.fn()}
      onAnswer={onAnswer}
      {...props}
    />,
  );
  const buttons = within(screen.getByRole("group", { name: "Answer" })).getAllByRole("button");
  const at = (i: number): HTMLElement => {
    const button = buttons[i];
    if (!button) throw new Error(`no answer button ${String(i)}`);
    return button;
  };
  return { buttons, at, onAnswer };
}

const dot = (button: HTMLElement) => button.querySelector("[data-rating-dot]");

describe("AnswerBar", () => {
  // Owner, 2026-12-05 (STUDY-CARD-RESTYLE R2): "Interval on top, Coloured dot, Key number below".
  it("draws three centred lines: the interval, then the dot and name, then the key number", () => {
    const { buttons, at } = bar();
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Again"),
      expect.stringContaining("Hard"),
      expect.stringContaining("Good"),
      expect.stringContaining("Easy"),
    ]);
    const good = at(2);
    expect(good).toHaveClass("items-center", "text-center");
    const lines = Array.from(good.querySelectorAll("[data-line]"));
    expect(lines.map((l) => l.getAttribute("data-line"))).toEqual(["interval", "name", "key"]);
    const [intervalLine, nameLine, keyLine] = lines as [HTMLElement, HTMLElement, HTMLElement];
    const interval = within(good).getByText("in 4 days");
    const name = within(good).getByText("Good");
    const key = within(good).getByText("3");
    expect(interval.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(name.compareDocumentPosition(key) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(intervalLine).toContainElement(interval);
    expect(intervalLine).toHaveClass("text-ui", "text-label-2", "tabular-nums");
    expect(intervalLine).not.toHaveClass("truncate");
    expect(nameLine).toContainElement(name);
    expect(nameLine).toContainElement(dot(good) as HTMLElement);
    expect(nameLine).toHaveClass("text-ui", "font-semibold", "text-label");
    expect(keyLine).toContainElement(key);
    expect(keyLine).toHaveClass("text-fine", "text-label-2");
    // The key number is plain small text: no chip, no ring.
    expect(key).not.toHaveClass("bg-fill-3");
    expect(key).not.toHaveClass("ring-1");
  });

  it("spells the interval out, with 'under' inside the learn-ahead limit", () => {
    const { at } = bar();
    expect(within(at(0)).getByText("in under 1 min")).toBeInTheDocument();
    expect(within(at(1)).getByText("in under 10 min")).toBeInTheDocument();
    expect(within(at(2)).getByText("in 4 days")).toBeInTheDocument();
    expect(within(at(3)).getByText("in 10 days")).toBeInTheDocument();
  });

  // Owner, 2026-12-05: "All four alike": Good is no longer filled or highlighted.
  it("all four are alike: one neutral fill, a coloured dot each, none filled", () => {
    const { buttons } = bar();
    const classes = buttons.map((b) => b.className);
    expect(new Set(classes).size).toBe(1);
    for (const [button, colour] of [
      [buttons[0], "bg-again"],
      [buttons[1], "bg-hard"],
      [buttons[2], "bg-good"],
      [buttons[3], "bg-easy"],
    ] as const) {
      if (!button) throw new Error("missing answer button");
      expect(button).toHaveClass("press", "bg-fill-3", "text-label", "rounded-tall");
      expect(button).toHaveClass("contrast-more:ring-control-border");
      expect(button).not.toHaveClass("bg-accent");
      expect(button).not.toHaveClass("text-accent-fg");
      expect(button).not.toHaveClass("shadow-raised");
      expect(dot(button)).toHaveClass(colour);
      expect(dot(button)).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("names each button by its visible words, without the key hint", () => {
    const { buttons } = bar();
    expect(buttons.every((b) => !b.hasAttribute("aria-label"))).toBe(true);
    ["Again, in under 1 min", "Hard, in under 10 min", "Good, in 4 days", "Easy, in 10 days"]
      .map((name, i) => [buttons[i], name] as const)
      .forEach(([button, name]) => {
        expect(button).toHaveAccessibleName(name);
      });
  });

  // One template ("{rating}, {interval}") holds the whole name, so a translation can reorder it;
  // the three visible lines are its picture and are hidden from assistive tech.
  it("takes the whole name from one text, the visible lines hidden", () => {
    const { at } = bar();
    const good = at(2);
    const names = good.querySelectorAll(".sr-only");
    expect(names).toHaveLength(1);
    expect(names[0]).toHaveTextContent(/^Good, in 4 days$/);
    for (const line of good.querySelectorAll("[data-line]"))
      expect(line).toHaveAttribute("aria-hidden", "true");
  });

  it("with no interval to say, the one text is the rating alone", () => {
    const { at } = bar({ showIntervals: false });
    const names = at(2).querySelectorAll(".sr-only");
    expect(names).toHaveLength(1);
    expect(names[0]).toHaveTextContent(/^Good$/);
  });

  it("answers on click", () => {
    const { at, onAnswer } = bar();
    at(1).click();
    expect(onAnswer).toHaveBeenCalledWith("hard");
  });

  it("two-button mode: Again and Good, keys 1 and 3", () => {
    const { buttons, at } = bar({ twoButton: true });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAccessibleName("Again, in under 1 min");
    expect(buttons[1]).toHaveAccessibleName("Good, in 4 days");
    expect(within(at(1)).getByText("3")).toBeInTheDocument();
  });

  it("without interval labels there is no interval line and no interval in the name", () => {
    const { buttons } = bar({ showIntervals: false });
    for (const button of buttons) {
      expect(button.querySelector('[data-line="interval"]')).toBeNull();
      expect(button.querySelector('[data-line="name"]')).not.toBeNull();
      expect(button.querySelector('[data-line="key"]')).not.toBeNull();
      expect(button).not.toHaveAccessibleName(/, in /);
    }
    expect(buttons[2]).toHaveAccessibleName("Good");
  });
});

// §5.3: the bar keeps one height in both phases (at any text size), so the card area, and the
// card anchored in it, never moves on reveal or on the next card. Both states share one grid cell;
// the one not in use is invisible, inert and hidden from assistive tech.
describe("AnswerBar keeps one height in both phases", () => {
  function render(props: Partial<AnswerBarProps>) {
    const { container } = renderThemed(
      <AnswerBar
        phase="question"
        intervals={INTERVALS}
        onReveal={vi.fn()}
        onAnswer={vi.fn()}
        {...props}
      />,
    );
    const cell = container.querySelector("[data-answer-bar]");
    if (!cell) throw new Error("no answer bar cell");
    const states = Array.from(cell.children) as HTMLElement[];
    const reveal = states.find((s) => s.querySelector("[data-show-answer]"));
    const answers = states.find((s) => s.querySelector("[data-rating-dot]"));
    if (!reveal || !answers) throw new Error("both states must be rendered");
    return { cell, states, reveal, answers };
  }
  const isHidden = (el: HTMLElement) =>
    el.classList.contains("invisible") &&
    el.hasAttribute("inert") &&
    el.getAttribute("aria-hidden") === "true";
  const isShown = (el: HTMLElement) =>
    !el.classList.contains("invisible") &&
    !el.hasAttribute("inert") &&
    !el.hasAttribute("aria-hidden");

  it("stacks both rows in one grid cell", () => {
    const { cell, states } = render({});
    expect(cell).toHaveClass("grid");
    expect(states).toHaveLength(2);
    for (const s of states) expect(s).toHaveClass("col-start-1", "row-start-1");
  });

  it("question: Show Answer is shown, the answer row is there but hidden", () => {
    const { reveal, answers } = render({ phase: "question" });
    expect(isShown(reveal)).toBe(true);
    expect(isHidden(answers)).toBe(true);
    // Its intervals are known already: the hidden row is the real one, at its real height.
    expect(within(answers).getByText("in 4 days")).toBeInTheDocument();
    // The Space hint is aria-hidden (DS §3): the name is the visible words alone.
    expect(screen.getByRole("button", { name: "Show Answer" })).toBeEnabled();
    expect(screen.queryByRole("group", { name: "Answer" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Good/ })).toBeNull();
  });

  // Owner, 2026-12-05: Show Answer is "Tinted, not filled": accent text and a 1 px accent outline
  // on the neutral fill, the Space hint kept. A border, not a ring: rings are box-shadows, and
  // buttons stay flat at rest (the gallery walker). No filled primary is left on Study.
  it("question: Show Answer is tinted, not filled, and keeps its Space hint", () => {
    render({ phase: "question" });
    const show = screen.getByRole("button", { name: "Show Answer" });
    expect(show).toHaveClass(
      "press",
      "rounded-full",
      "w-full",
      "bg-fill-3",
      "text-accent-text",
      "border",
      "border-accent",
    );
    expect(show).not.toHaveClass("bg-accent");
    expect(show).not.toHaveClass("text-accent-fg");
    // The Button primitive (Base UI, CLAUDE.md hard rule), in its `tinted` variant: flat at rest,
    // so no ring and no shadow on the pill itself.
    expect(show).toHaveAttribute("data-variant", "tinted");
    expect(show).toHaveAttribute("data-size", "lg");
    expect(show.className).not.toMatch(/(^|\s)(ring-|shadow-)/);
    expect(document.querySelector('[data-variant="primary"]')).toBeNull();
    const hint = show.querySelector("kbd");
    expect(hint).toHaveTextContent("Space");
    expect(hint).toHaveAttribute("aria-hidden", "true");
    expect(hint).toHaveClass("text-current", "ring-current");
  });

  it("answer: the answer row is shown, Show Answer is there but hidden", () => {
    const { reveal, answers } = render({ phase: "answer" });
    expect(isShown(answers)).toBe(true);
    expect(isHidden(reveal)).toBe(true);
    expect(screen.queryByRole("button", { name: /Show Answer/ })).toBeNull();
    expect(screen.getByRole("group", { name: "Answer" })).toBeInTheDocument();
  });

  it("loading: Show Answer is shown disabled, the hidden row keeps an empty interval line", () => {
    const { reveal, answers } = render({ phase: "loading", intervals: null });
    expect(isShown(reveal)).toBe(true);
    expect(isHidden(answers)).toBe(true);
    const show = screen.getByRole("button", { name: /Show Answer/ });
    expect(show).toBeDisabled();
    expect(show).toHaveAttribute("data-variant", "tinted");
    // The Space hint takes the disabled button's own text colour, never the white of the fill.
    const hint = show.querySelector("kbd");
    expect(hint).toHaveClass("text-current", "ring-current");
    expect(hint).not.toHaveClass("text-accent-fg");
    // Disabled drops the hue: no accent text, and the outline goes clear (same box, no shift).
    expect(show).toHaveClass("bg-fill-3", "text-label-disabled", "border", "border-transparent");
    expect(show).not.toHaveClass("text-accent-text");
    expect(show).not.toHaveClass("border-accent");
    const lines = answers.querySelectorAll('[data-line="interval"]');
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(line).toHaveClass("text-ui");
  });
});
