/**
 * InfoHover (AW-SETTINGS; owner, 2026-12-03: "Hover, focus or click (Recommended)"): a Jade ⓘ
 * that shows a setting's explanation on hover or keyboard focus, stays open when clicked, and
 * never takes focus; in a FormRow the explanation is also the control's accessible description.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../testing";
import { FormRow, FormSection } from "./Field";
import { InfoHover } from "./InfoHover";
import { Toggle } from "./Toggle";

const TEXT =
  "If nothing else is due, cards you are still learning are shown up to this many minutes early.";

describe("InfoHover", () => {
  it("shows its text on hover after a pause, and hides it when the pointer leaves", async () => {
    const user = userEvent.setup();
    renderThemed(<InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>);
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    await user.hover(button);
    expect(await screen.findByText(TEXT)).toBeVisible();
    await user.unhover(button);
    await waitFor(() => {
      expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    });
  });

  it("shows its text when reached with the keyboard, without taking focus", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <button type="button">before</button>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
      </>,
    );
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    expect(button).toHaveFocus();
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  // The trap itself is checked in a real browser (e2e/a11y/keyboard.flows "Tab walks the page and
  // never traps", red on the first version): jsdom's Tab picks its next stop before the bubble
  // closes. Here, the mechanism: Tab on an open ⓘ closes the bubble before focus moves.
  it("closes on Tab, so focus can move on (no trap)", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <button type="button">before</button>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
      </>,
    );
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    fireEvent.keyDown(button, { key: "Tab" });
    await waitFor(() => {
      expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    });
  });

  it("stays open when clicked, until Escape, and focus stays on the ⓘ", async () => {
    const user = userEvent.setup();
    renderThemed(<InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>);
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    await user.click(button);
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    await user.unhover(button);
    // Pinned: still there after the pointer has gone.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    expect(button).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    });
    expect(button).toHaveFocus();
  });
});

describe("FormRow info and FormSection title headers", () => {
  it("makes the explanation the control's description and puts an ⓘ named after the setting by the label", () => {
    renderThemed(
      <FormRow label="Show Insights" info={{ text: TEXT, label: "About Show Insights" }}>
        <Toggle aria-label="Show Insights" />
      </FormRow>,
    );
    expect(screen.getByRole("switch", { name: "Show Insights" })).toHaveAccessibleDescription(TEXT);
    expect(screen.getByRole("button", { name: "About Show Insights" })).toBeInTheDocument();
    // Not on the page as visible text until the ⓘ opens.
    expect(screen.getByText(TEXT)).toHaveClass("sr-only");
  });

  it("titles a group with an h2 that names it, and an ⓘ beside the title", () => {
    renderThemed(
      <FormSection
        header="Backups"
        headerStyle="title"
        info={{ text: "Older backups are deleted.", label: "About Backups" }}
      >
        <FormRow label="Keep">
          <Toggle aria-label="Keep" />
        </FormRow>
      </FormSection>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Backups" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Backups" })).toHaveAccessibleDescription(
      "Older backups are deleted.",
    );
    expect(screen.getByRole("button", { name: "About Backups" })).toBeInTheDocument();
  });

  it("keeps the caption header on other screens (opt-in only)", () => {
    renderThemed(
      <FormSection header="Daily limits">
        <FormRow label="New cards/day">
          <Toggle aria-label="New cards/day" />
        </FormRow>
      </FormSection>,
    );
    expect(screen.queryByRole("heading", { name: "Daily limits" })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Daily limits" })).toBeInTheDocument();
  });
});
