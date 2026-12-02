import { screen } from "@testing-library/react";
import { renderThemed } from "../design/testing";
import { SecondaryWindow } from "./SecondaryWindow";

describe("SecondaryWindow (DESIGN_SYSTEM §2.1, §4)", () => {
  it("paints the page colour once and draws the page tint behind its screen", () => {
    renderThemed(
      <SecondaryWindow kind="settings">
        <p>content</p>
      </SecondaryWindow>,
    );
    const main = screen.getByRole("main");
    expect(main).toHaveClass("relative", "isolate", "bg-window");
    const tints = document.querySelectorAll("[data-page-tint]");
    expect(tints).toHaveLength(1);
    expect(tints[0]?.parentElement).toBe(main);
    expect(tints[0]).toHaveAttribute("aria-hidden", "true");
    // The window's one heading and its content are unchanged.
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("content")).toBeInTheDocument();
  });
});
