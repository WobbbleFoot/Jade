/**
 * InfoHover (AW-SETTINGS; owner, 2026-12-03: "Hover, focus or click (Recommended)"): a Jade ⓘ
 * that shows a setting's explanation on hover or keyboard focus, stays open when clicked, and
 * never takes focus; in a FormRow the explanation is also the control's accessible description.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../testing";
import { FormRow, FormSection } from "./Field";
import { INFO_HOVER_DELAY, InfoHover } from "./InfoHover";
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

// AW-SETTINGS review round 1.
describe("InfoHover: pinning, timing and focus (review round 1)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays open when its own text is clicked, once pinned (only outside or Escape closes it)", async () => {
    const user = userEvent.setup();
    renderThemed(<InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>);
    await user.click(screen.getByRole("button", { name: "About Learn-ahead limit" }));
    const text = await screen.findByText(TEXT);
    // In a browser a click on the pinned bubble moves focus into it (it is a focusable dialog
    // then); jsdom's click doesn't, so move it the same way.
    const bubble = screen.getByRole("dialog", { name: "About Learn-ahead limit" });
    await user.click(text);
    act(() => {
      bubble.focus();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    // The ⓘ's state, not the text: jsdom keeps a closing bubble's text mounted.
    expect(screen.getByRole("button", { name: "About Learn-ahead limit" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("closes a pinned bubble on a click outside, however it was opened", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <button type="button">before</button>
        <p>elsewhere</p>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
      </>,
    );
    // Opened by the keyboard, then pinned with Enter.
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await user.click(screen.getByText("elsewhere"));
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
  });

  it("stays open when focus moves into its bubble (a click on its text), even unpinned", async () => {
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
    act(() => {
      screen.getByRole("dialog", { name: "About Learn-ahead limit" }).focus();
    });
    expect(button).toHaveAttribute("aria-expanded", "true");
  });

  it("closes a bubble opened by hover and then pinned, on a click outside", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <p>elsewhere</p>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
      </>,
    );
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    await user.hover(button);
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByText("elsewhere"));
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
  });

  it("opens on keyboard focus after the same short pause as hover", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    renderThemed(
      <>
        <button type="button">before</button>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
      </>,
    );
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
  });

  // Round 2, Should A: a click focuses the ⓘ in WebView2 and WebKitGTK; that isn't keyboard focus,
  // so later hover bubbles must still close when the pointer leaves.
  it("closes a hover bubble when the pointer leaves, even after clicks left focus on the ⓘ", async () => {
    const user = userEvent.setup();
    renderThemed(<InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>);
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    await user.click(button); // pin
    await user.click(button); // unpin
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
    act(() => {
      button.focus();
    });
    await user.unhover(button);
    await user.hover(button);
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "true");
    });
    await user.unhover(button);
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
  });

  // AW-SETTINGS-b, item 1: a click on an ⓘ that already has focus (or any click in macOS WebKit,
  // which doesn't focus clicked buttons) must not make the next keyboard arrival look like a click.
  it("opens from the keyboard after the ⓘ was clicked twice, then left and come back to", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
        <button type="button">after</button>
      </>,
    );
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    await user.click(button); // pin
    await user.click(button); // unpin
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
    await user.tab();
    expect(screen.getByRole("button", { name: "after" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(button).toHaveFocus();
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "true");
    });
  });

  it("stays closed after Escape returns focus to the ⓘ (no reopening after the pause)", async () => {
    const user = userEvent.setup();
    renderThemed(<InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>);
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    await user.click(button);
    await screen.findByText(TEXT);
    act(() => {
      screen.getByRole("dialog", { name: "About Learn-ahead limit" }).focus();
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
    act(() => {
      button.focus();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, INFO_HOVER_DELAY + 200));
    });
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  // AW-SETTINGS-b round 1: the after-Escape skip must not outlive the focus it was meant for.
  it("opens again from the keyboard after Escape, Tab away and Shift+Tab back", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <button type="button">before</button>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
        <button type="button">after</button>
      </>,
    );
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    const button = screen.getByRole("button", { name: "About Learn-ahead limit" });
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "true");
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
    await user.tab();
    expect(screen.getByRole("button", { name: "after" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(button).toHaveFocus();
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "true");
    });
  });

  it("Escape during the focus pause cancels the opening", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    renderThemed(
      <>
        <button type="button">before</button>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
      </>,
    );
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    act(() => {
      vi.advanceTimersByTime(100);
    });
    await user.keyboard("{Escape}");
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
  });

  it("pins with Enter: the bubble stays when focus then moves without a click", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <button type="button">before</button>
        <InfoHover label="About Learn-ahead limit">{TEXT}</InfoHover>
      </>,
    );
    screen.getByRole("button", { name: "before" }).focus();
    await user.tab();
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    await user.keyboard("{Enter}");
    act(() => {
      screen.getByRole("button", { name: "before" }).focus();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(screen.getByText(TEXT)).toBeInTheDocument();
  });

  it("keeps a keyboard-opened bubble while the pointer passes over the ⓘ", async () => {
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
    await user.hover(button);
    await user.unhover(button);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(button).toHaveFocus();
    expect(screen.getByText(TEXT)).toBeInTheDocument();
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

  it("draws the ⓘ even for a group without a visible header", () => {
    renderThemed(
      <FormSection
        aria-label="Limits"
        info={{ text: "Applies to every deck.", label: "About Limits" }}
      >
        <FormRow label="New cards/day">
          <Toggle aria-label="New cards/day" />
        </FormRow>
      </FormSection>,
    );
    expect(screen.getByRole("button", { name: "About Limits" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Limits" })).toHaveAccessibleDescription(
      "Applies to every deck.",
    );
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
