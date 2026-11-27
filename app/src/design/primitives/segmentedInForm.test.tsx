import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FormRow, FormSection } from "./Field";
import { SegmentedControl } from "./SegmentedControl";

const options = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "auto", label: "Automatic" },
] as const;

describe("SegmentedControl inside FormRow (FIX-DS-1)", () => {
  it("names the group with the row label and each segment with its own text", () => {
    render(
      <FormSection header="Appearance">
        <FormRow label="Theme" description="Follows the system when automatic.">
          <SegmentedControl options={options} defaultValue="dark" />
        </FormRow>
      </FormSection>,
    );
    const group = screen.getByRole("radiogroup", { name: "Theme" });
    expect(group).toHaveAccessibleDescription("Follows the system when automatic.");
    for (const name of ["Light", "Dark", "Automatic"]) {
      expect(screen.getByRole("radio", { name })).toBeInTheDocument();
    }
    expect(screen.queryAllByRole("radio", { name: "Theme" })).toHaveLength(0);
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  });

  it("keeps an explicit aria-label over the row label", () => {
    render(
      <FormRow label="Theme">
        <SegmentedControl aria-label="Colour scheme" options={options} />
      </FormRow>,
    );
    expect(screen.getByRole("radiogroup", { name: "Colour scheme" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Light" })).toBeInTheDocument();
  });
});
