/**
 * FRESH-SCREENS b: another profile opened, or a restore replaced the collection. Nothing on show
 * belongs to it: every screen starts again, a route that names something of the closed collection
 * (a deck, a search, Study) gives way to Today, and the sheets close except Import, whose result
 * the user is waiting for.
 */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { useEffect, useState } from "react";
import { renderThemed } from "../design/testing";
import { installMockIpc } from "../ipc/mock/install";
import { applyProfileSwitch, createQueryClient } from "../ipc/queries";
import { type CommandBus, createCommandBus } from "../platform";
import MaintenanceMount from "../features/maintenance/MaintenanceMount";
import { AppFrame } from "./AppFrame";
import type { Route } from "./navigation";
import type { OverlayProps, OverlayRegistry, ScreenContext, ScreenRegistry } from "./screens";
import { SecondaryWindow } from "./SecondaryWindow";
import { CommandBusContext } from "./useActionHandlers";

/** Every screen mounted, as `name:param`, in order. */
let mounted: string[];
let bus: CommandBus;

function Probe({ name, param }: { name: string; param?: string | undefined }) {
  const [typed, setTyped] = useState("");
  useEffect(() => {
    mounted.push(`${name}:${param ?? ""}`);
  }, [name, param]);
  return (
    <>
      <p data-testid="screen">{`${name} screen`}</p>
      <input
        aria-label="draft"
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
        }}
      />
    </>
  );
}

const probe = (name: string) =>
  function ProbeScreen({ param }: ScreenContext) {
    return <Probe name={name} param={param} />;
  };
const screens: ScreenRegistry = {
  today: probe("today"),
  decks: probe("decks"),
  deck: probe("deck"),
  browse: probe("browse"),
  study: probe("study"),
  stats: probe("stats"),
  settings: probe("settings"),
};

function sheet(name: string) {
  return function ProbeSheet({ open }: OverlayProps) {
    return open ? <div role="dialog" aria-label={name} /> : null;
  };
}
const overlays: OverlayRegistry = { import: sheet("Import"), export: sheet("Export") };

function frame(initialRoute?: Route) {
  return renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        screens={screens}
        overlays={overlays}
        initialRoute={initialRoute}
      />
    </CommandBusContext>,
  );
}

const switchProfile = () => {
  act(() => {
    applyProfileSwitch(createQueryClient());
  });
};
const shown = () => screen.getByTestId("screen");

beforeEach(() => {
  mounted = [];
  bus = createCommandBus();
  mockIPC(() => null);
});
afterEach(() => {
  clearMocks();
});

describe("the main window after a profile switch (FRESH-SCREENS b)", () => {
  it.each<Route>([
    { screen: "deck", param: "5" },
    { screen: "browse", param: "deck:Spanish" },
    { screen: "stats", param: 'deck:"Spanish"' },
    { screen: "study" },
    { screen: "study", param: "Spanish" },
  ])("leaves $screen $param for Today, and never mounts it on the new collection", (route) => {
    frame(route);
    mounted = [];
    switchProfile();
    expect(shown()).toHaveTextContent("today screen");
    expect(mounted).toEqual(["today:"]);
  });

  it("keeps a screen that names nothing, but starts it again", async () => {
    frame({ screen: "settings" });
    await userEvent.type(screen.getByRole("textbox", { name: "draft" }), "old");
    mounted = [];
    switchProfile();
    expect(shown()).toHaveTextContent("settings screen");
    expect(mounted).toEqual(["settings:"]);
    expect(screen.getByRole("textbox", { name: "draft" })).toHaveValue("");
  });

  it("forgets the closed collection's history", () => {
    frame({ screen: "deck", param: "5" });
    act(() => {
      bus.dispatch("goDecks", "program");
    });
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
    switchProfile();
    expect(shown()).toHaveTextContent("decks screen");
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("a Study start waiting for its deck's name does not open over the new collection", async () => {
    let answer: (deck: unknown) => void = () => undefined;
    mockIPC((cmd) =>
      cmd === "decks_get"
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : null,
    );
    frame({ screen: "deck", param: "5" });
    act(() => {
      bus.dispatch("studyNow", "program");
    });
    switchProfile();
    await act(async () => {
      answer({ id: 5, name: "Spanish" });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(shown()).toHaveTextContent("today screen");
    expect(mounted).not.toContain("study:Spanish");
  });

  it("closes the open sheet", () => {
    frame();
    act(() => {
      bus.dispatch("export", "program");
    });
    expect(screen.getByRole("dialog", { name: "Export" })).toBeInTheDocument();
    switchProfile();
    expect(screen.queryByRole("dialog")).toBeNull();
    // The frame knows it is gone: another sheet opens.
    act(() => {
      bus.dispatch("import", "program");
    });
    expect(screen.getByRole("dialog", { name: "Import" })).toBeInTheDocument();
  });

  it("keeps the Import sheet and its state: a restore shows its result there", () => {
    frame({ screen: "deck", param: "5" });
    act(() => {
      bus.dispatch("import", "program");
    });
    const open = screen.getByRole("dialog", { name: "Import" });
    switchProfile();
    expect(screen.getByRole("dialog", { name: "Import" })).toBe(open);
    expect(shown()).toHaveTextContent("today screen");
  });

  it("closes a maintenance tool: its report names cards of the closed collection", async () => {
    installMockIpc("?dataset=typical");
    renderThemed(
      <CommandBusContext value={bus}>
        <MaintenanceMount />
      </CommandBusContext>,
    );
    act(() => {
      bus.dispatch("emptyCards", "program");
    });
    await screen.findByRole("dialog", undefined, { timeout: 10_000 });
    switchProfile();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});

describe("a secondary window after a profile switch (FRESH-SCREENS b)", () => {
  it("starts its screen again", async () => {
    renderThemed(
      <CommandBusContext value={bus}>
        <SecondaryWindow kind="add">
          <Probe name="add" />
        </SecondaryWindow>
      </CommandBusContext>,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "draft" }), "old note");
    mounted = [];
    switchProfile();
    expect(mounted).toEqual(["add:"]);
    expect(screen.getByRole("textbox", { name: "draft" })).toHaveValue("");
  });
});
