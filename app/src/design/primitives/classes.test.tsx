/**
 * Snapshot of the class output of every primitive variant/size/state (plan P10.02 "Tests"), so
 * any visual change to a component is a reviewed diff. Also asserts the motion/a11y invariants
 * every primitive shares.
 */
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderThemed } from "../testing";
import {
  Badge,
  Button,
  type ButtonSize,
  type ButtonVariant,
  Checkbox,
  CountPill,
  IconButton,
  Kbd,
  Radio,
  RadioGroup,
  SegmentedControl,
  Toggle,
} from ".";

/** The class attribute of every element in the rendered tree, in document order. */
function classTree(ui: ReactElement): string[] {
  const { container, unmount } = renderThemed(ui);
  const out = [...container.querySelectorAll("[class]")].map(
    (el) => `${el.tagName.toLowerCase()}: ${el.getAttribute("class") ?? ""}`,
  );
  unmount();
  return out;
}

const VARIANTS: ButtonVariant[] = ["primary", "secondary", "plain", "destructive", "tinted"];
const SIZES: ButtonSize[] = ["sm", "md", "lg"];

describe("class output", () => {
  it.each(VARIANTS)("Button %s (sizes, disabled, loading)", (variant) => {
    const out: Record<string, string[]> = {};
    for (const size of SIZES) {
      out[size] = classTree(
        <Button variant={variant} size={size}>
          Label
        </Button>,
      );
    }
    out["disabled"] = classTree(
      <Button variant={variant} disabled>
        Label
      </Button>,
    );
    out["loading"] = classTree(
      <Button variant={variant} loading>
        Label
      </Button>,
    );
    expect(out).toMatchSnapshot();
  });

  it("IconButton variants and sizes", () => {
    const out = (["plain", "secondary"] as const).flatMap((variant) =>
      (["sm", "md", "lg"] as const).map((size) =>
        classTree(
          <IconButton label="Add" variant={variant} size={size}>
            <svg aria-hidden="true" />
          </IconButton>,
        ),
      ),
    );
    expect(out).toMatchSnapshot();
  });

  it("controls (Toggle, Checkbox, Radio, SegmentedControl)", () => {
    expect({
      toggle: classTree(<Toggle aria-label="x" />),
      toggleSmLabelled: classTree(<Toggle label="x" size="sm" defaultChecked />),
      checkbox: classTree(<Checkbox label="x" defaultChecked />),
      checkboxMixed: classTree(<Checkbox aria-label="x" indeterminate />),
      radio: classTree(
        <RadioGroup aria-label="x" defaultValue="a">
          <Radio value="a" label="A" />
          <Radio value="b" label="B" disabled />
        </RadioGroup>,
      ),
      segmented: classTree(
        <SegmentedControl
          aria-label="x"
          size="sm"
          options={[
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ]}
        />,
      ),
    }).toMatchSnapshot();
  });

  it("display (Kbd, Badge, CountPill)", () => {
    expect({
      kbd: classTree(<Kbd keys={["⌘", "K"]} />),
      kbdSubtle: classTree(<Kbd keys={["⌘", "K"]} variant="subtle" />),
      badges: (["neutral", "accent", "danger", "warning", "success"] as const).map((tone) =>
        classTree(<Badge tone={tone}>x</Badge>),
      ),
      counts: (["neutral", "new", "learn", "review"] as const).map((kind) =>
        classTree(<CountPill kind={kind} count={3} />),
      ),
    }).toMatchSnapshot();
  });
});

describe("shared invariants", () => {
  const interactive: [string, ReactElement][] = [
    ["Button", <Button key="b">x</Button>],
    [
      "IconButton",
      <IconButton key="i" label="x">
        <svg aria-hidden="true" />
      </IconButton>,
    ],
    ["Toggle", <Toggle key="t" aria-label="x" />],
    ["Checkbox", <Checkbox key="c" aria-label="x" />],
    [
      "Segmented",
      <SegmentedControl key="s" aria-label="x" options={[{ value: "a", label: "A" }]} />,
    ],
  ];

  it.each(interactive)("%s never suppresses the focus ring", (_, ui) => {
    const { container } = render(ui);
    expect(container.innerHTML).not.toMatch(/outline-none|outline-hidden|focus:outline-0/);
  });

  it("transitions use the spring utilities, never raw durations", () => {
    const html = [
      ...VARIANTS.map((v) => classTree(<Button variant={v}>x</Button>).join(" ")),
      classTree(<Toggle aria-label="x" />).join(" "),
      classTree(<Checkbox aria-label="x" />).join(" "),
    ].join(" ");
    expect(html).not.toMatch(/\bduration-\d|\bease-\[/);
  });
});
