/// <reference types="node" />
/**
 * Toggle, Checkbox, Radio and SegmentedControl interaction tests (DESIGN_SYSTEM §3, §7).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderThemed } from "../testing";
import { Checkbox, Radio, RadioGroup, SegmentedControl, Toggle } from ".";

describe("Toggle", () => {
  it("is a switch toggled by click, Space and its label", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle label="Play sounds" onCheckedChange={onChange} />);
    const toggle = screen.getByRole("switch", { name: "Play sounds" });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByText("Play sounds"));
    expect(toggle).toHaveAttribute("aria-checked", "false");

    act(() => {
      toggle.blur();
    });
    await user.tab();
    expect(toggle).toHaveFocus();
    expect(toggle.matches(":focus-visible")).toBe(true);
    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(onChange.mock.calls.map(([checked]) => checked as boolean)).toEqual([true, false, true]);
  });

  it("is controlled when `checked` is given", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle aria-label="Enabled" checked onCheckedChange={onChange} />);
    const toggle = screen.getByRole("switch", { name: "Enabled" });
    await user.click(toggle);
    expect(onChange).toHaveBeenCalledWith(false);
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("ignores input when disabled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle aria-label="Enabled" disabled onCheckedChange={onChange} />);
    await user.click(screen.getByRole("switch", { name: "Enabled" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("slides the thumb with a transform and drops the slide under Reduce Motion", () => {
    render(<Toggle aria-label="Enabled" defaultChecked />);
    const thumb = screen.getByRole("switch").querySelector("[data-checked]:not([role])");
    expect(thumb?.className).toContain("data-checked:translate-x-5");
    expect(thumb?.className).toContain("motion-reduce:transition-none");
  });
});

describe("Checkbox", () => {
  it("toggles with click and Space; its label toggles too", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Checkbox label="Keep scheduling" onCheckedChange={onChange} />);
    const box = screen.getByRole("checkbox", { name: "Keep scheduling" });
    expect(box).toHaveAttribute("aria-checked", "false");
    await user.click(box);
    expect(box).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByText("Keep scheduling"));
    expect(box).toHaveAttribute("aria-checked", "false");
    act(() => {
      box.blur();
    });
    await user.tab();
    expect(box).toHaveFocus();
    await user.keyboard(" ");
    expect(box).toHaveAttribute("aria-checked", "true");
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("reports the mixed state", () => {
    render(<Checkbox aria-label="Select all" indeterminate />);
    expect(screen.getByRole("checkbox", { name: "Select all" })).toHaveAttribute(
      "aria-checked",
      "mixed",
    );
  });

  it("ignores input when disabled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Checkbox label="Off" disabled onCheckedChange={onChange} />);
    await user.click(screen.getByRole("checkbox", { name: "Off" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("RadioGroup", () => {
  it("is one tab stop; arrow keys move the selection", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <>
        <RadioGroup label="New card order" defaultValue="due" onValueChange={onChange}>
          <Radio value="due" label="Due order" />
          <Radio value="random" label="Random" />
          <Radio value="added" label="Order added" disabled />
        </RadioGroup>
        <button type="button">after</button>
      </>,
    );
    expect(screen.getByRole("radiogroup", { name: "New card order" })).toBeInTheDocument();
    const due = screen.getByRole("radio", { name: "Due order" });
    const random = screen.getByRole("radio", { name: "Random" });
    expect(due).toHaveAttribute("aria-checked", "true");

    await user.tab();
    expect(due).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(random).toHaveFocus();
    expect(random).toHaveAttribute("aria-checked", "true");
    expect(onChange).toHaveBeenLastCalledWith("random");

    await user.tab();
    expect(screen.getByRole("button", { name: "after" })).toHaveFocus();

    await user.click(screen.getByText("Due order"));
    expect(due).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: "Order added" }));
    expect(onChange).toHaveBeenLastCalledWith("due");
  });

  // AW-CLEAN-b1: the grouped variant (§3 grouped form): a row list with hairlines between rows.
  const listOf = (group: HTMLElement) => group.querySelector("label")?.parentElement ?? null;

  it("grouped: the list has no gap and draws hairlines; each Radio is a form row", () => {
    render(
      <RadioGroup aria-label="Format" variant="grouped" defaultValue="a">
        <Radio value="a" label="A" />
        <Radio value="b" label="B" />
      </RadioGroup>,
    );
    const group = screen.getByRole("radiogroup", { name: "Format" });
    const list = listOf(group);
    expect(list).not.toBeNull();
    expect(list?.className.split(" ").filter((c) => /^gap(-|$)/.test(c))).toEqual([]);
    expect(list).toHaveClass("flex", "flex-col", "divide-y", "divide-separator");
    const rows = group.querySelectorAll("label");
    expect(rows).toHaveLength(2);
    rows.forEach((row) => {
      expect(row).toHaveClass("w-full", "min-h-(--row-list)", "px-3", "py-2");
    });
  });

  it("default variant keeps its exact classes (guard)", () => {
    render(
      <RadioGroup aria-label="Order" defaultValue="a">
        <Radio value="a" label="A" />
        <Radio value="b" label="B" disabled />
      </RadioGroup>,
    );
    const group = screen.getByRole("radiogroup", { name: "Order" });
    expect(group.getAttribute("class")).toBe("flex flex-col gap-2");
    expect(listOf(group)?.getAttribute("class")).toBe("flex gap-2 flex-col");
    const [a, b] = group.querySelectorAll("label");
    expect(a?.getAttribute("class")).toBe(
      "inline-flex cursor-default items-center gap-2 text-ui text-label",
    );
    expect(b?.getAttribute("class")).toBe(
      "inline-flex cursor-default items-center gap-2 text-ui text-label-disabled",
    );
  });
});

describe("SegmentedControl", () => {
  const options = [
    { value: "day", label: "Day" },
    { value: "month", label: "Month" },
    { value: "year", label: "Year" },
  ] as const;

  function Controlled() {
    const [value, setValue] = useState<"day" | "month" | "year">("month");
    return (
      <>
        <SegmentedControl
          aria-label="Range"
          options={options}
          value={value}
          onValueChange={setValue}
        />
        <output aria-label="value">{value}</output>
      </>
    );
  }

  it("is a radio group with one indicator in the selected segment", async () => {
    const user = userEvent.setup();
    const { container } = renderThemed(<Controlled />);
    expect(screen.getByRole("radiogroup", { name: "Range" })).toBeInTheDocument();
    const month = screen.getByRole("radio", { name: "Month" });
    expect(month).toHaveAttribute("aria-checked", "true");
    expect(container.querySelectorAll("[data-indicator]")).toHaveLength(1);
    expect(month.querySelector("[data-indicator]")).not.toBeNull();

    await user.click(screen.getByRole("radio", { name: "Year" }));
    expect(screen.getByLabelText("value")).toHaveTextContent("year");
    expect(
      screen.getByRole("radio", { name: "Year" }).querySelector("[data-indicator]"),
    ).not.toBeNull();
  });

  it("moves with arrow keys and keeps a single tab stop", async () => {
    const user = userEvent.setup();
    renderThemed(<Controlled />);
    await user.tab();
    const month = screen.getByRole("radio", { name: "Month" });
    expect(month).toHaveFocus();
    expect(month.matches(":focus-visible")).toBe(true);
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByLabelText("value")).toHaveTextContent("day");
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(screen.getByLabelText("value")).toHaveTextContent("year");
  });

  it("defaults to the first option when uncontrolled", () => {
    renderThemed(<SegmentedControl aria-label="Mode" options={options} />);
    expect(screen.getByRole("radio", { name: "Day" })).toHaveAttribute("aria-checked", "true");
  });

  it("crossfades instead of sliding under Reduce Motion", async () => {
    const user = userEvent.setup();
    const { container } = renderThemed(<Controlled />, { system: { reduceMotion: true } });
    await user.click(screen.getByRole("radio", { name: "Day" }));
    expect(screen.getByLabelText("value")).toHaveTextContent("day");
    // The new indicator is present at once (fading in); the old one may still be fading out.
    expect(
      screen.getByRole("radio", { name: "Day" }).querySelector("[data-indicator]"),
    ).not.toBeNull();
    await vi.waitFor(() => {
      expect(container.querySelectorAll("[data-indicator]")).toHaveLength(1);
    });
  });

  it("supports icon-only segments named by aria-label", () => {
    render(
      <SegmentedControl
        aria-label="View"
        options={[
          { value: "list", icon: <svg aria-hidden="true" />, "aria-label": "List" },
          { value: "grid", icon: <svg aria-hidden="true" />, "aria-label": "Grid" },
        ]}
      />,
    );
    expect(screen.getByRole("radio", { name: "List" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Grid" })).toBeInTheDocument();
  });
});

// Until AW-CLEAN deletes the old utilities, nothing else stops one from coming back into these
// files: Tabs, Disclosure and the inline class lists are in no snapshot.
describe("choice controls: the new visual language (DESIGN_SYSTEM §3)", () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const OLD =
    /\b(?:text-(?:large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl)|shadow-raised)\b/g;

  it.each([
    "Select",
    "Combobox",
    "Stepper",
    "Slider",
    "Checkbox",
    "Radio",
    "Toggle",
    "Tabs",
    "Disclosure",
    "ColorPicker",
  ])("%s uses only the new type utilities and no resting shadow", (name) => {
    const source = readFileSync(join(HERE, `${name}.tsx`), "utf8");
    expect(source.match(OLD) ?? []).toEqual([]);
  });
});
