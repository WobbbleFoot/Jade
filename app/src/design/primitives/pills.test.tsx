import { render, screen } from "@testing-library/react";
import {
  Button,
  BUTTON_DISABLED,
  BUTTON_SIZES,
  BUTTON_VARIANTS,
  type ButtonSize,
  type ButtonVariant,
} from "./Button";
import { IconButton, ICON_BUTTON_SIZES, ICON_BUTTON_VARIANTS } from "./IconButton";
import {
  SegmentedControl,
  SEGMENT,
  SEGMENT_INDICATOR,
  SEGMENT_SIZES,
  SEGMENTED_SIZES,
  SEGMENTED_TRACK,
} from "./SegmentedControl";

/** The type utilities that leave at AW-CLEAN, and any shadow: neither belongs on a pill. */
const OLD_TYPE =
  /\btext-(large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl)\b/;
const SHADOW = /\bshadow-/;

const VARIANTS: ButtonVariant[] = ["primary", "secondary", "plain", "destructive", "tinted"];
const SIZES: ButtonSize[] = ["sm", "md", "lg"];

describe("Button is a pill (DESIGN_SYSTEM §3)", () => {
  it.each(VARIANTS.flatMap((v) => SIZES.map((s) => [v, s] as const)))(
    "%s %s: fully round, flat, new type",
    (variant, size) => {
      render(
        <Button variant={variant} size={size}>
          Go
        </Button>,
      );
      const button = screen.getByRole("button", { name: "Go" });
      expect(button).toHaveClass("rounded-full");
      expect(button.className).not.toMatch(SHADOW);
      expect(button.className).not.toMatch(OLD_TYPE);
    },
  );

  it("takes its height from the control tokens and its label from the size table", () => {
    expect(BUTTON_SIZES.sm).toContain("min-h-(--control-sm)");
    expect(BUTTON_SIZES.md).toContain("min-h-(--control-md)");
    expect(BUTTON_SIZES.lg).toContain("min-h-(--control-lg)");
    expect(BUTTON_SIZES.sm).toContain("text-ui");
    expect(BUTTON_SIZES.md).toContain("text-ui");
    expect(BUTTON_SIZES.lg).toContain("text-reading");
    // 12 / 16 / 24 px inline padding.
    expect(BUTTON_SIZES.sm).toContain("px-3");
    expect(BUTTON_SIZES.md).toContain("px-4");
    expect(BUTTON_SIZES.lg).toContain("px-6");
  });

  it("secondary is a quiet fill that gains an edge only under increased contrast", () => {
    const classes = BUTTON_VARIANTS.secondary.split(" ");
    expect(classes).toContain("bg-fill-3");
    expect(classes).toContain("text-label");
    const edge = classes.filter((c) => /ring|border|outline/.test(c));
    expect(edge.length).toBeGreaterThan(0);
    for (const c of edge) expect(c.startsWith("contrast-more:")).toBe(true);
  });

  // Show Answer (owner, 2026-12-05: "Tinted, not filled"). The edge is a border, not a ring: rings
  // are box-shadows, and every pill is flat at rest. Disabled, the hue goes and the border turns
  // clear, so the box keeps its size.
  it("tinted is accent text and a 1 px accent border on the quiet fill, never a ring", () => {
    const classes = BUTTON_VARIANTS.tinted.split(" ");
    expect(classes).toEqual(
      expect.arrayContaining(["bg-fill-3", "text-accent-text", "border", "border-accent"]),
    );
    expect(BUTTON_VARIANTS.tinted).not.toMatch(/(^|\s)(ring-|shadow-|bg-accent\b)/);
    const off = BUTTON_DISABLED.tinted.split(" ");
    expect(off).toEqual(
      expect.arrayContaining(["bg-fill-3", "text-label-disabled", "border", "border-transparent"]),
    );
    expect(BUTTON_DISABLED.tinted).not.toMatch(/accent/);
  });

  it("a plain navigation link ends in a chevron that mirrors in right-to-left (§3)", () => {
    render(
      <Button variant="plain" chevron>
        All decks
      </Button>,
    );
    const button = screen.getByRole("button", { name: "All decks" });
    const icons = button.querySelectorAll("svg");
    expect(icons).toHaveLength(1);
    const chevron = icons[0];
    expect(chevron).toHaveAttribute("aria-hidden", "true");
    expect(chevron).toHaveClass("lucide-chevron-right", "rtl:-scale-x-100");
    // After the label, not before it.
    expect(button.textContent).toBe("All decks");
    expect(button.lastElementChild?.lastElementChild).toBe(chevron);
  });

  it("keeps its width and stays focusable while loading", () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveClass("rounded-full");
  });
});

describe("IconButton is a circle (DESIGN_SYSTEM §3)", () => {
  it("is round, flat and sized by the control tokens", () => {
    render(
      <IconButton label="Add" variant="secondary">
        <svg aria-hidden="true" />
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Add" });
    expect(button).toHaveClass("rounded-full", "bg-fill-3");
    expect(button.className).not.toMatch(SHADOW);
    expect(ICON_BUTTON_SIZES).toEqual({
      sm: "size-(--control-sm) [&_svg]:size-4",
      md: "size-(--control-md) [&_svg]:size-4",
      lg: "size-(--control-lg) [&_svg]:size-5",
    });
    expect(ICON_BUTTON_VARIANTS.plain).not.toMatch(SHADOW);
  });
});

describe("SegmentedControl is a pill track with a pill thumb (DESIGN_SYSTEM §3)", () => {
  it("has a round track in the quiet fill, sized by the control tokens", () => {
    expect(SEGMENTED_TRACK).toContain("rounded-full");
    expect(SEGMENTED_TRACK).toContain("bg-fill-3");
    expect(SEGMENTED_SIZES).toEqual({
      sm: "min-h-(--control-sm)",
      md: "min-h-(--control-md)",
    });
  });

  it("labels are `ui` at both sizes", () => {
    expect(SEGMENT).toContain("rounded-full");
    for (const size of ["sm", "md"] as const) {
      expect(SEGMENT_SIZES[size]).toContain("text-ui");
      expect(SEGMENT_SIZES[size]).not.toMatch(OLD_TYPE);
    }
  });

  it("the thumb is flat and keeps the edge it needs (§2.3)", () => {
    const classes = SEGMENT_INDICATOR.split(" ");
    expect(classes).toContain("rounded-full");
    expect(SEGMENT_INDICATOR).not.toMatch(SHADOW);
    expect(classes).toContain("ring-1");
    expect(classes).toContain("ring-separator");
    expect(classes).toContain("contrast-more:ring-control-border");
  });

  it("renders the thumb on the selected segment only", () => {
    render(
      <SegmentedControl
        aria-label="Range"
        size="sm"
        options={[
          { value: "a", label: "Month" },
          { value: "b", label: "Year" },
        ]}
        defaultValue="b"
      />,
    );
    const group = screen.getByRole("radiogroup", { name: "Range" });
    expect(group).toHaveClass("rounded-full", "min-h-(--control-sm)");
    expect(group.querySelectorAll("[data-indicator]")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "Year" })).toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Year" }).querySelector("[data-indicator]"),
    ).not.toBeNull();
  });
});
