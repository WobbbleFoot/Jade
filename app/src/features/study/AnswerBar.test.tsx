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
  it("draws two lines: name and key hint first, then the interval in words", () => {
    const { buttons, at } = bar();
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Again"),
      expect.stringContaining("Hard"),
      expect.stringContaining("Good"),
      expect.stringContaining("Easy"),
    ]);
    const good = at(2);
    const name = within(good).getByText("Good");
    const interval = within(good).getByText("in 4 days");
    const key = within(good).getByText("3");
    // Line 1 (name, key hint at its end) precedes line 2 (the interval).
    expect(name.compareDocumentPosition(key) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(key.compareDocumentPosition(interval) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(name.closest("[data-line]")).toHaveAttribute("data-line", "1");
    expect(key.closest("[data-line]")).toHaveAttribute("data-line", "1");
    expect(interval.closest("[data-line]")).toHaveAttribute("data-line", "2");
    expect(interval.closest("[data-line]")).toHaveClass("text-ui", "tabular-nums");
    expect(interval.closest("[data-line]")).not.toHaveClass("truncate");
    expect(name.closest("[data-line]")).toHaveClass("text-reading", "font-semibold");
  });

  it("spells the interval out, with 'under' inside the learn-ahead limit", () => {
    const { at } = bar();
    expect(within(at(0)).getByText("in under 1 min")).toBeInTheDocument();
    expect(within(at(1)).getByText("in under 10 min")).toBeInTheDocument();
    expect(within(at(2)).getByText("in 4 days")).toBeInTheDocument();
    expect(within(at(3)).getByText("in 10 days")).toBeInTheDocument();
  });

  it("Good is the filled one with no dot; the others are quiet fills with a dot", () => {
    const { buttons } = bar();
    const [again, hard, good, easy] = buttons as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(good).toHaveClass("bg-accent", "text-accent-fg", "rounded-tall");
    expect(dot(good)).toBeNull();
    // Its key hint takes the button's own colour with a thin ring of it, never a chip.
    const goodKey = within(good).getByText("3");
    expect(goodKey).toHaveClass("ring-1", "ring-current", "ring-inset", "text-accent-fg");
    expect(goodKey).not.toHaveClass("bg-fill-3");
    for (const [button, colour] of [
      [again, "bg-again"],
      [hard, "bg-hard"],
      [easy, "bg-easy"],
    ] as const) {
      expect(button).toHaveClass("bg-fill-3", "text-label", "rounded-tall");
      expect(button).toHaveClass("contrast-more:ring-control-border");
      expect(button).not.toHaveClass("shadow-raised");
      expect(dot(button)).toHaveClass(colour);
    }
  });

  it("names each button by its visible words, without the key hint", () => {
    const { buttons } = bar();
    // The label is the two visible lines joined by the one template (WCAG 2.5.3).
    for (const b of buttons) {
      const line = (n: number) => b.querySelector(`[data-line="${String(n)}"]`)?.textContent;
      expect(b).toHaveAttribute(
        "aria-label",
        `${String(line(1)?.replace(/\d$/, ""))}, ${String(line(2))}`,
      );
    }
    ["Again, in under 1 min", "Hard, in under 10 min", "Good, in 4 days", "Easy, in 10 days"]
      .map((name, i) => [buttons[i], name] as const)
      .forEach(([button, name]) => {
        expect(button).toHaveAccessibleName(name);
      });
  });

  // One template ("{rating}, {interval}") holds the whole name, so a translation can reorder it;
  // the visible lines stay exposed so the gallery walker still checks their text.
  it("takes the whole name from one template, the visible lines not hidden", () => {
    const { at } = bar();
    const good = at(2);
    expect(good).toHaveAttribute("aria-label", "Good, in 4 days");
    expect(good.querySelector(".sr-only")).toBeNull();
    const lines = good.querySelectorAll("[data-line]");
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).not.toHaveAttribute("aria-hidden");
  });

  it("with no interval to say, the label is the rating alone", () => {
    const { at } = bar({ showIntervals: false });
    expect(at(2)).toHaveAttribute("aria-label", "Good");
    expect(at(2).querySelector(".sr-only")).toBeNull();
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

  it("without interval labels there is no second line and no interval in the name", () => {
    const { buttons } = bar({ showIntervals: false });
    for (const button of buttons) {
      expect(button.querySelector('[data-line="2"]')).toBeNull();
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

  it("answer: the answer row is shown, Show Answer is there but hidden", () => {
    const { reveal, answers } = render({ phase: "answer" });
    expect(isShown(answers)).toBe(true);
    expect(isHidden(reveal)).toBe(true);
    expect(screen.queryByRole("button", { name: /Show Answer/ })).toBeNull();
    expect(screen.getByRole("group", { name: "Answer" })).toBeInTheDocument();
  });

  it("loading: Show Answer is shown disabled, the hidden row keeps an empty second line", () => {
    const { reveal, answers } = render({ phase: "loading", intervals: null });
    expect(isShown(reveal)).toBe(true);
    expect(isHidden(answers)).toBe(true);
    const show = screen.getByRole("button", { name: /Show Answer/ });
    expect(show).toBeDisabled();
    // The Space hint takes the disabled button's own text colour, never the white of the fill.
    const hint = show.querySelector("kbd");
    expect(hint).toHaveClass("text-current", "ring-current");
    expect(hint).not.toHaveClass("text-accent-fg");
    const lines = answers.querySelectorAll('[data-line="2"]');
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(line).toHaveClass("text-ui");
  });
});
