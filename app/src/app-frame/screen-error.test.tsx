/**
 * SCREEN-ERROR-BOUNDARY (DESIGN_SYSTEM §2.5 "Screen change": a failed screen): a screen that
 * throws while it renders shows the error state in the content area, with its h1 and Try Again,
 * while the frame (sidebar, toolbar) stays usable. Try Again remounts the screen; leaving and
 * coming back starts clean. The error state reports the screen ready, so a screen change into it
 * never waits on it.
 */
import type { MockInstance } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import { expectScreenReady } from "./ScreenReady";
import { Screen, type ScreenRegistry } from "./screens";
import { STRINGS } from "./strings";
import { CommandBusContext } from "./useActionHandlers";

/** Whether the Statistics screen throws as it renders (a bug in it). */
let broken = true;

const registry: ScreenRegistry = {
  today: () => <h1>Today screen</h1>,
  decks: () => <h1>Decks screen</h1>,
  stats: () => {
    if (broken) throw new Error("render failed");
    return <h1>Statistics screen</h1>;
  },
};

let uninstall: (() => void) | undefined;
let errors: MockInstance<typeof console.error>;

beforeEach(() => {
  broken = true;
  // React reports a caught error too; the frame's own report is checked below.
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  uninstall?.();
  errors.mockRestore();
});

function renderFrame() {
  const bus: CommandBus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        screens={registry}
        overlays={{}}
        insightsEnabled={false}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
}

const sidebar = (name: string) => screen.getByRole("treeitem", { name });

/** The frame's own reports of a failed screen (not React's). */
const frameReports = () =>
  errors.mock.calls.filter(
    ([first]) => typeof first === "string" && first.includes("failed to open"),
  );

describe("a screen that throws while it renders", () => {
  it("shows the error state with its h1 and Try Again; the sidebar still works", async () => {
    const user = userEvent.setup();
    renderFrame();
    await screen.findByRole("heading", { level: 1, name: "Today screen" });

    await user.click(sidebar("Statistics"));
    const alert = await within(screen.getByRole("main")).findByRole("alert");
    expect(
      within(alert).getByRole("heading", { level: 2, name: STRINGS.screenError.title }),
    ).toBeInTheDocument();
    expect(within(alert).getByText(STRINGS.screenError.body)).toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: STRINGS.screenError.retry })).toBeEnabled();
    // Statistics owns its h1; the error state stands in for it (one h1 per page).
    const main = screen.getByRole("main");
    expect(within(main).getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(within(main).getByRole("heading", { level: 1 })).toHaveTextContent(
      STRINGS.screens.stats,
    );
    // Reported once, with the screen id.
    expect(frameReports()).toHaveLength(1);
    expect(frameReports()[0]?.[0]).toContain("stats");

    // The rest of the frame is alive: the sidebar still navigates.
    await user.click(sidebar("Decks"));
    expect(await screen.findByRole("heading", { level: 1, name: "Decks screen" })).toBeVisible();
    expect(within(screen.getByRole("main")).queryByRole("alert")).toBeNull();
  });

  it("Try Again remounts the screen once the cause is gone", async () => {
    const user = userEvent.setup();
    renderFrame();
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    await user.click(sidebar("Statistics"));
    const alert = await within(screen.getByRole("main")).findByRole("alert");

    broken = false;
    await user.click(within(alert).getByRole("button", { name: STRINGS.screenError.retry }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Statistics screen" }),
    ).toBeVisible();
    expect(within(screen.getByRole("main")).queryByRole("alert")).toBeNull();
  });

  it("Try Again that opens the screen moves focus to its h1 (§4), not <body>", async () => {
    const user = userEvent.setup();
    renderFrame();
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    await user.click(sidebar("Statistics"));
    const alert = await within(screen.getByRole("main")).findByRole("alert");

    broken = false;
    await user.click(within(alert).getByRole("button", { name: STRINGS.screenError.retry }));
    const heading = await screen.findByRole("heading", { level: 1, name: "Statistics screen" });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
  });

  it("starts clean when the user leaves and comes back", async () => {
    const user = userEvent.setup();
    renderFrame();
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    await user.click(sidebar("Statistics"));
    await within(screen.getByRole("main")).findByRole("alert");

    await user.click(sidebar("Today"));
    await screen.findByRole("heading", { level: 1, name: "Today screen" });
    broken = false;
    await user.click(sidebar("Statistics"));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Statistics screen" }),
    ).toBeVisible();
    expect(within(screen.getByRole("main")).queryByRole("alert")).toBeNull();
  });

  it("reports the screen ready, so a screen change into it doesn't wait", async () => {
    const ready = expectScreenReady("stats:");
    let done = false;
    void ready.then(() => {
      done = true;
    });
    const noop = () => undefined;
    render(
      <Screen
        screen="stats"
        registry={registry}
        onExit={noop}
        onBrowse={noop}
        onOpenDeck={noop}
        onStudy={noop}
        onOpenStats={noop}
        onOpenCardInfo={noop}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(done).toBe(true);
  });
});
