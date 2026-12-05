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

  it("keeps the accessible names", () => {
    const { buttons } = bar();
    expect(buttons.every((b) => !b.hasAttribute("aria-label"))).toBe(true);
    [
      /^Again, next in <1m\b/,
      /^Hard, next in <10m\b/,
      /^Good, next in 4d\b/,
      /^Easy, next in 10d\b/,
    ]
      .map((name, i) => [buttons[i], name] as const)
      .forEach(([button, name]) => {
        expect(button).toHaveAccessibleName(name);
      });
  });

  it("answers on click", () => {
    const { at, onAnswer } = bar();
    at(1).click();
    expect(onAnswer).toHaveBeenCalledWith("hard");
  });

  it("two-button mode: Again and Good, keys 1 and 3", () => {
    const { buttons, at } = bar({ twoButton: true });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAccessibleName(/^Again, next in <1m\b/);
    expect(buttons[1]).toHaveAccessibleName(/^Good, next in 4d\b/);
    expect(within(at(1)).getByText("3")).toBeInTheDocument();
  });

  it("without interval labels there is no second line and no interval in the name", () => {
    const { buttons } = bar({ showIntervals: false });
    for (const button of buttons) {
      expect(button.querySelector('[data-line="2"]')).toBeNull();
      expect(button).not.toHaveAccessibleName(/next in/);
    }
    expect(buttons[2]).toHaveAccessibleName(/^Good\b/);
  });
});
