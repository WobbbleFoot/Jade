/**
 * Feedback (P10.04): the toast queue and its timers (fake timers), the toast viewport (undo,
 * pause on hover/focus, live regions, Escape), Progress and Skeleton.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { renderThemed } from "../testing";
import {
  createToaster,
  DEFAULT_TOAST_DURATION_MS,
  ProgressBar,
  ProgressRing,
  SessionBar,
  Skeleton,
  SKELETON_DELAY_MS,
  ToastViewport,
  type Toaster,
  useDelayedFlag,
} from ".";

const titles = (toaster: Toaster) => toaster.getVisible().map((t) => t.title);

describe("toast queue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("auto-dismisses after 4 s by default", () => {
    const toaster = createToaster();
    const onDismiss = vi.fn();
    toaster.show({ title: "Saved", onDismiss });
    expect(DEFAULT_TOAST_DURATION_MS).toBe(4000);
    vi.advanceTimersByTime(3999);
    expect(titles(toaster)).toEqual(["Saved"]);
    vi.advanceTimersByTime(1);
    expect(titles(toaster)).toEqual([]);
    expect(onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("queues beyond maxVisible; queued timers start only when shown", () => {
    const toaster = createToaster({ maxVisible: 2 });
    toaster.show({ title: "A", duration: 1000 });
    toaster.show({ title: "B", duration: 3000 });
    toaster.show({ title: "C", duration: 1000 });
    expect(titles(toaster)).toEqual(["A", "B"]);
    expect(toaster.getQueuedCount()).toBe(1);
    vi.advanceTimersByTime(1000); // A leaves, C appears with a fresh 1 s
    expect(titles(toaster)).toEqual(["B", "C"]);
    vi.advanceTimersByTime(999);
    expect(titles(toaster)).toEqual(["B", "C"]);
    vi.advanceTimersByTime(1);
    expect(titles(toaster)).toEqual(["B"]);
  });

  it("pause keeps the remaining time; resume continues", () => {
    const toaster = createToaster();
    toaster.show({ title: "A" });
    vi.advanceTimersByTime(3000);
    toaster.pause();
    vi.advanceTimersByTime(60_000);
    expect(titles(toaster)).toEqual(["A"]);
    toaster.resume();
    vi.advanceTimersByTime(999);
    expect(titles(toaster)).toEqual(["A"]);
    vi.advanceTimersByTime(1);
    expect(titles(toaster)).toEqual([]);
  });

  it("toasts shown while paused wait for resume", () => {
    const toaster = createToaster();
    toaster.pause();
    toaster.show({ title: "A", duration: 500 });
    vi.advanceTimersByTime(10_000);
    expect(titles(toaster)).toEqual(["A"]);
    toaster.resume();
    vi.advanceTimersByTime(500);
    expect(titles(toaster)).toEqual([]);
  });

  it("the same id replaces in place and restarts the timer", () => {
    const toaster = createToaster();
    const first = toaster.show({ id: "sync", title: "Syncing…" });
    vi.advanceTimersByTime(3000);
    const second = toaster.show({ id: "sync", title: "Synced" });
    expect(second).toBe(first);
    expect(titles(toaster)).toEqual(["Synced"]);
    expect(toaster.getVisible()[0]?.version).toBe(1);
    vi.advanceTimersByTime(3999);
    expect(titles(toaster)).toEqual(["Synced"]);
    vi.advanceTimersByTime(1);
    expect(titles(toaster)).toEqual([]);
  });

  it("Infinity stays until dismissed; dismiss() clears everything", () => {
    const toaster = createToaster({ maxVisible: 1 });
    const onDismiss = vi.fn();
    const id = toaster.show({ title: "Offline", duration: Infinity, onDismiss });
    toaster.show({ title: "Queued" });
    vi.advanceTimersByTime(600_000);
    expect(titles(toaster)).toEqual(["Offline"]);
    toaster.dismiss(id, "close");
    expect(onDismiss).toHaveBeenCalledWith("close");
    expect(titles(toaster)).toEqual(["Queued"]);
    toaster.dismiss();
    expect(titles(toaster)).toEqual([]);
    expect(toaster.getQueuedCount()).toBe(0);
  });

  it("undoable() adds an Undo action", () => {
    const toaster = createToaster();
    const onUndo = vi.fn();
    toaster.undoable("Deck deleted", { label: "Undo", onUndo });
    const action = toaster.getVisible()[0]?.action;
    expect(action?.label).toBe("Undo");
    action?.onAction();
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it("notifies subscribers and keeps a stable snapshot between changes", () => {
    const toaster = createToaster();
    const listener = vi.fn();
    const unsubscribe = toaster.subscribe(listener);
    const before = toaster.getVisible();
    expect(toaster.getVisible()).toBe(before);
    toaster.show({ title: "A" });
    expect(listener).toHaveBeenCalled();
    expect(toaster.getVisible()).not.toBe(before);
    unsubscribe();
  });
});

describe("ToastViewport", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const toaster = createToaster();
    // Reduce Motion: crossfade only, so exits finish quickly in jsdom.
    renderThemed(<ToastViewport label="Notifications" closeLabel="Dismiss" toaster={toaster} />, {
      preferences: { reduceMotion: "on" },
    });
    return toaster;
  }

  const toastWith = (text: string) =>
    screen.queryAllByRole("listitem").find((li) => li.textContent.includes(text));

  /** Lets Motion finish exit animations. */
  async function settle() {
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
    }
  }

  it("renders a labelled region and announces toasts politely (errors assertively)", () => {
    const toaster = setup();
    const region = screen.getByRole("region", { name: "Notifications" });
    act(() => {
      toaster.show({ title: "Note added", description: "Spanish" });
    });
    expect(within(region).getByText("Note added")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Note added. Spanish");
    act(() => {
      toaster.show({ title: "Couldn't sync", kind: "error" });
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't sync");
  });

  it("starts above the room a bottom bar reports, else at the bottom, and moves at once", () => {
    setup();
    const region = screen.getByRole("region", { name: "Notifications" });
    expect(region).toHaveClass("fixed", "bottom-(--toast-room,0)", "p-4");
    expect(region).not.toHaveClass("bottom-0");
    expect(region.className).not.toMatch(/transition|spring|animate/);
  });

  it("Undo runs the action and dismisses", async () => {
    const toaster = setup();
    const onUndo = vi.fn();
    act(() => {
      toaster.undoable("Deck deleted", { label: "Undo", onUndo });
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledOnce();
    await settle();
    expect(toastWith("Deck deleted")).toBeUndefined();
  });

  // Beside two lines of text the button squeezed them into a narrow, tall column (TOAST-ACTION).
  it("puts the action under a message with a second line, beside a short one", () => {
    const toaster = setup();
    const onAction = vi.fn();
    act(() => {
      toaster.show({ title: "Note deleted", action: { label: "Undo", onAction } });
      toaster.show({
        title: "Backups stopped",
        description: "Your latest changes aren't backed up.",
        action: { label: "Check Database", onAction },
      });
    });
    const text = (title: string) => screen.getByText(title).parentElement;
    const button = (name: string) => screen.getByRole("button", { name });
    expect(text("Note deleted")).not.toContainElement(button("Undo"));
    expect(toastWith("Note deleted")).toHaveClass("items-center");
    expect(text("Backups stopped")).toContainElement(button("Check Database"));
    expect(toastWith("Backups stopped")).toHaveClass("items-start");
    fireEvent.click(button("Check Database"));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("auto-dismisses after 4 s, but not while hovered", async () => {
    const toaster = setup();
    act(() => {
      toaster.show({ title: "Saved" });
    });
    const list = screen.getByRole("list");
    fireEvent.pointerEnter(list);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(toastWith("Saved")).toBeDefined();
    fireEvent.pointerLeave(list);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOAST_DURATION_MS);
    });
    await settle();
    expect(toastWith("Saved")).toBeUndefined();
  });

  it("pauses while focus is inside; Escape dismisses the focused toast", async () => {
    const toaster = setup();
    act(() => {
      toaster.show({ title: "Saved", action: { label: "Open", onAction: () => undefined } });
    });
    const open = screen.getByRole("button", { name: "Open" });
    act(() => {
      open.focus();
    });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(toastWith("Saved")).toBeDefined();
    fireEvent.keyDown(open, { key: "Escape" });
    await settle();
    expect(toastWith("Saved")).toBeUndefined();
  });

  it("the close button dismisses", async () => {
    const toaster = setup();
    act(() => {
      toaster.show({ title: "Saved" });
    });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await settle();
    expect(toastWith("Saved")).toBeUndefined();
  });

  it("is a floating surface in ui type (DESIGN_SYSTEM §3)", () => {
    const toaster = setup();
    act(() => {
      toaster.show({ title: "Note added", description: "Spanish" });
    });
    const item = toastWith("Note added");
    expect(item).toHaveClass("rounded-md", "shadow-popover", "text-ui");
    const region = screen.getByRole("region", { name: "Notifications" });
    expect(within(region).getByText("Note added")).toHaveClass("text-ui");
    expect(within(region).getByText("Spanish")).toHaveClass("text-ui", "text-label-2");
    for (const line of item?.querySelectorAll("p") ?? []) {
      expect(line.className).not.toMatch(/text-(body|footnote|callout|subheadline|headline)\b/);
    }
  });
});

describe("Progress", () => {
  it("bar exposes progressbar semantics", () => {
    renderThemed(<ProgressBar label="Importing" value={30} max={120} />);
    const bar = screen.getByRole("progressbar", { name: "Importing" });
    expect(bar).toHaveAttribute("aria-valuenow", "30");
    expect(bar).toHaveAttribute("aria-valuemax", "120");
    expect(bar).toHaveAttribute("aria-valuetext", "25%");
  });

  it("indeterminate has no value", () => {
    renderThemed(<ProgressBar label="Syncing" value={null} />);
    const bar = screen.getByRole("progressbar", { name: "Syncing" });
    expect(bar).not.toHaveAttribute("aria-valuenow");
  });

  it("ring takes custom value text", () => {
    renderThemed(
      <ProgressRing
        label="Today"
        value={12}
        max={30}
        valueText={(v) => `${String(v)} of 30 cards`}
      />,
    );
    expect(screen.getByRole("progressbar", { name: "Today" })).toHaveAttribute(
      "aria-valuetext",
      "12 of 30 cards",
    );
  });

  it("ring: the value arc is the success colour with round ends on a quiet track (§3)", () => {
    renderThemed(<ProgressRing label="Today" value={12} max={30} />);
    const circles = screen.getByRole("progressbar", { name: "Today" }).querySelectorAll("circle");
    expect(circles).toHaveLength(2);
    expect(circles[0]).toHaveClass("stroke-fill-3");
    // The darker green: plain --success is under 3:1 on white (tokens.test.ts).
    expect(circles[1]).toHaveClass("stroke-success-text");
    expect(circles[1]).toHaveAttribute("stroke-linecap", "round");
    expect(circles[1]?.getAttribute("class") ?? "").not.toMatch(/stroke-accent/);
  });

  it("ring: the track gains contrast under Increase contrast (an empty ring stays visible)", () => {
    renderThemed(<ProgressRing label="Today" value={0} max={14} />);
    const circles = screen.getByRole("progressbar", { name: "Today" }).querySelectorAll("circle");
    expect(circles).toHaveLength(1);
    expect(circles[0]).toHaveClass("contrast-more:stroke-control-border");
  });

  it("ring xl: the hero ring, larger, a thinner stroke, its number inside (§5.1)", () => {
    renderThemed(
      <ProgressRing label="Today’s progress" value={6} max={14} size="xl">
        <span>6</span>
        <span>of 14</span>
      </ProgressRing>,
    );
    const ring = screen.getByRole("progressbar", { name: "Today’s progress" });
    expect(ring).toHaveClass("size-20");
    const track = ring.querySelector("circle");
    expect(Number(track?.getAttribute("stroke-width"))).toBeLessThan(2.5);
    // The centre is drawn for the eye; the value text speaks for it.
    const centre = ring.querySelector("[data-ring-centre]");
    expect(centre).toHaveAttribute("aria-hidden", "true");
    expect(centre).toHaveTextContent("6of 14");
  });
});

describe("SessionBar", () => {
  const parts = (name = "Session") => {
    const bar = screen.getByRole("progressbar", { name });
    const fill = bar.querySelector<HTMLElement>("[data-session-fill]");
    const cap = bar.querySelector<HTMLElement>("[data-session-cap]");
    return { bar, fill, cap };
  };

  it("exposes progressbar semantics in whole percent", () => {
    renderThemed(<SessionBar label="Session" value={0.354} />);
    const { bar } = parts();
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(bar).toHaveAttribute("aria-valuenow", "35");
  });

  it("clamps the value to 0–1", () => {
    const { rerender } = renderThemed(<SessionBar label="Session" value={1.7} />);
    expect(parts().bar).toHaveAttribute("aria-valuenow", "100");
    expect(parts().fill?.style.getPropertyValue("--session-gap")).toBe("0%");
    rerender(<SessionBar label="Session" value={-0.2} />);
    expect(parts().bar).toHaveAttribute("aria-valuenow", "0");
    expect(parts().fill?.style.getPropertyValue("--session-gap")).toBe("100%");
  });

  it("is a 6 px track on --fill-3 with a full-length neutral fill", () => {
    renderThemed(<SessionBar label="Session" value={0.5} />);
    const { fill } = parts();
    const track = fill?.parentElement;
    expect(track).toHaveClass("h-1.5", "bg-fill-3", "rounded-full", "overflow-hidden");
    // Neutral fill: the accent marks actions only (§2.1); the cap alone carries a data colour.
    expect(fill).toHaveClass("absolute", "inset-0", "bg-label-2");
    expect(fill).not.toHaveClass("bg-accent");
  });

  it("moves the fill by transform only: the gap is a translate, never a width or an offset", () => {
    renderThemed(<SessionBar label="Session" value={0.35} last="bg-good" />);
    const { fill, cap } = parts();
    expect(fill?.style.getPropertyValue("--session-gap")).toBe("65%");
    expect(fill).toHaveClass("-translate-x-(--session-gap)");
    for (const el of [fill, cap]) {
      expect(el?.style.width).toBe("");
      expect(el?.style.left).toBe("");
      expect(el?.style.right).toBe("");
      expect(el?.style.insetInlineStart).toBe("");
    }
    // The cap rides on the fill's end, so the same transform carries it.
    expect(cap?.parentElement).toBe(fill);
    expect(cap).toHaveClass("end-0", "w-1.5");
  });

  it("mirrors in RTL: the fill travels from the inline start", () => {
    renderThemed(<SessionBar label="Session" value={0.35} />);
    expect(parts().fill).toHaveClass("rtl:translate-x-(--session-gap)");
  });

  it("the leading end takes the fill class it is given, and is absent without one", () => {
    const { rerender } = renderThemed(<SessionBar label="Session" value={0.2} />);
    expect(parts().cap).toBeNull();
    for (const colour of ["bg-again", "bg-hard", "bg-good", "bg-easy", "bg-made-up"]) {
      rerender(<SessionBar label="Session" value={0.2} last={colour} />);
      expect(parts().cap).toHaveClass(colour);
      // Colours change at once: the cap itself never transitions.
      expect(parts().cap?.className).not.toMatch(/transition/);
    }
    rerender(<SessionBar label="Session" value={0.2} last={undefined} />);
    expect(parts().cap).toBeNull();
  });

  it("lands in 160 ms on ease-out, transform only", () => {
    renderThemed(<SessionBar label="Session" value={0.5} last="bg-good" />);
    expect(parts().fill).toHaveClass(
      "transition-[translate]",
      "duration-(--motion-dur-land)",
      "ease-out",
    );
  });

  it("under Reduce Motion the value jumps (no transition)", () => {
    renderThemed(<SessionBar label="Session" value={0.5} last="bg-good" />, {
      system: { reduceMotion: true },
    });
    expect(parts().fill?.className).not.toMatch(/transition|duration-/);
  });
});

describe("Skeleton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("appears only after 150 ms and is hidden from assistive tech", () => {
    const { container } = render(<Skeleton className="h-4 w-40" />);
    const root = container.firstElementChild;
    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(root).not.toHaveAttribute("data-visible");
    act(() => {
      vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    });
    expect(root).not.toHaveAttribute("data-visible");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(root).toHaveAttribute("data-visible");
  });

  it("text renders the requested lines", () => {
    const { container } = render(<Skeleton shape="text" lines={3} delayMs={0} />);
    expect(container.firstElementChild).toHaveAttribute("data-visible");
    expect(container.firstElementChild?.children).toHaveLength(3);
  });

  it("useDelayedFlag drops immediately when the work finishes", () => {
    function Probe({ active }: { active: boolean }) {
      return <span>{useDelayedFlag(active) ? "shown" : "hidden"}</span>;
    }
    const { rerender } = render(<Probe active />);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender(<Probe active={false} />);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByText("hidden")).toBeInTheDocument();
    rerender(<Probe active />);
    act(() => {
      vi.advanceTimersByTime(SKELETON_DELAY_MS);
    });
    expect(screen.getByText("shown")).toBeInTheDocument();
    rerender(<Probe active={false} />);
    expect(screen.getByText("hidden")).toBeInTheDocument();
  });
});
