/**
 * Button, IconButton and Tooltip interaction tests (DESIGN_SYSTEM §3, §7; plan P10.02).
 */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../testing";
import { Button, IconButton, Tooltip } from ".";

describe("Button", () => {
  it("is a native button of type=button that activates on click, Enter and Space", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Study now</Button>);
    const button = screen.getByRole("button", { name: "Study now" });
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");

    await user.click(button);
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it("shows the focus-visible ring path when reached by keyboard (no outline suppression)", async () => {
    const user = userEvent.setup();
    render(<Button variant="primary">Add</Button>);
    await user.tab();
    const button = screen.getByRole("button", { name: "Add" });
    expect(button).toHaveFocus();
    expect(button.matches(":focus-visible")).toBe(true);
    expect(button.className).not.toMatch(/outline-none|outline-hidden/);
  });

  it("does nothing when disabled and is skipped by Tab", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <Button disabled onClick={onClick}>
          Delete
        </Button>
        <Button>Next</Button>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onClick).not.toHaveBeenCalled();
    await user.tab();
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  });

  it("loading: busy, inert, still focusable, label kept for width and name", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(
      <Button loading onClick={onClick}>
        Sync
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Sync" });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    // visibility:hidden would drop the label from the accessibility tree (axe button-name).
    expect(screen.getByText("Sync")).not.toHaveClass("invisible");
    expect(screen.getByText("Sync")).toHaveClass("opacity-0");
    await user.tab();
    expect(button).toHaveFocus();
    await user.click(button);
    await user.keyboard("{Enter}");
    expect(onClick).not.toHaveBeenCalled();
    expect(button.querySelector("svg")).not.toBeNull();

    rerender(<Button onClick={onClick}>Sync</Button>);
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-busy");
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("submits forms only when asked to", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: SubmitEvent) => {
      event.preventDefault();
    });
    render(
      <form
        onSubmit={(e) => {
          onSubmit(e.nativeEvent);
        }}
      >
        <Button>Plain</Button>
        <Button type="submit">Save</Button>
      </form>,
    );
    await user.click(screen.getByRole("button", { name: "Plain" }));
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("uses press feedback and token classes only", () => {
    render(<Button variant="destructive">Delete</Button>);
    const cls = screen.getByRole("button").className;
    expect(cls.split(" ")).toContain("press");
    expect(cls).toContain("bg-danger-fill");
    expect(cls).toContain("text-danger-fg");
  });
});

describe("IconButton", () => {
  it("is named by its label and can act as a toggle button", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <IconButton label="Toggle sidebar" pressed={false} onClick={onClick}>
        <svg aria-hidden="true" />
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Toggle sidebar" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await user.tab();
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("shows its label (and shortcut) as a tooltip after the 500 ms delay on hover", async () => {
    const user = userEvent.setup();
    renderThemed(
      <IconButton label="New deck" shortcut="Mod+N">
        <svg aria-hidden="true" />
      </IconButton>,
      { platform: "mac" },
    );
    await user.hover(screen.getByRole("button", { name: "New deck" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
    expect(screen.queryByText("New deck")).toBeNull();
    expect(await screen.findByText("New deck", {}, { timeout: 1000 })).toBeInTheDocument();
    expect(screen.getByText("⌘")).toBeInTheDocument();
    expect(screen.getByText("N")).toBeInTheDocument();
  });

  it("disabled icon buttons have no tooltip and do not fire", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <IconButton label="Undo" disabled onClick={onClick}>
        <svg aria-hidden="true" />
      </IconButton>,
    );
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("Tooltip", () => {
  it("opens on keyboard focus and closes with Escape (WCAG 1.4.13)", async () => {
    const user = userEvent.setup();
    renderThemed(
      <Tooltip content="Card info">
        <Button>Info</Button>
      </Tooltip>,
    );
    await user.tab();
    expect(screen.getByRole("button", { name: "Info" })).toHaveFocus();
    expect(await screen.findByText("Card info")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(screen.queryByText("Card info")).toBeNull();
    });
  });

  it("does not open when disabled", async () => {
    const user = userEvent.setup();
    renderThemed(
      <Tooltip content="Hidden" disabled>
        <Button>Info</Button>
      </Tooltip>,
    );
    await user.tab();
    await user.hover(screen.getByRole("button", { name: "Info" }));
    expect(screen.queryByText("Hidden")).toBeNull();
  });
});
