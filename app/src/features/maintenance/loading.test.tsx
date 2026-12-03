/**
 * The shared loading state (AW-SETTINGS review round 2, Should B): its label is announced once,
 * from the polite live region's visible text (the bar itself has only an aria-label).
 */
import { render, screen } from "@testing-library/react";
import { Loading } from "./shared";

describe("Loading", () => {
  it("puts its readable label in the live region, once", () => {
    const { container } = render(<Loading label="Loading settings…" />);
    const region = container.querySelector('[aria-live="polite"]');
    expect(region).not.toBeNull();
    const line = screen.getByText("Loading settings…");
    expect(region?.contains(line)).toBe(true);
    expect(line.closest('[aria-hidden="true"]')).toBeNull();
    // Heard once: the label's words appear once in the region (the bar carries it as a label).
    expect(region?.textContent.split("Loading settings…")).toHaveLength(2);
  });

  it("sets the line in the new type scale by default", () => {
    render(<Loading label="Loading…" />);
    expect(screen.getByText("Loading…")).toHaveClass("text-fine");
  });
});
