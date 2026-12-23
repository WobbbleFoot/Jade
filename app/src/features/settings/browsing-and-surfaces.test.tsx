// AW-WORK-b3: the Settings leftovers of §5.9 (one hairline under the tabs, tiles and plain groups
// instead of rounded boxes) and the Browsing group's "Ignore accents in search" switch
// (WIRE-IGNORE-ACCENTS).
import { QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderThemed } from "../../design/testing";
import { type AppError, commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { createQueryClient, queryKey } from "../../ipc/queries";
import type { SettingsApi } from "./api";
import { CustomThemes } from "./AppearancePanel";
import { INSIGHTS_KEYS } from "./insightsModel";
import { InsightsSection } from "./InsightsSection";
import { SettingsWindow } from "./SettingsWindow";
import type { ThemeAdapter } from "./themes";

const ERR: AppError = { kind: "Db", message: "boom" };
const fail = () => Promise.resolve({ status: "error" as const, error: ERR });
const withApi = (over: Partial<SettingsApi>): SettingsApi => ({ ...commands, ...over });
const SWITCH = "Ignore accents in search (slower)";

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("Settings surfaces (§5.9 leftovers)", () => {
  it("draws one full-width hairline under the tab band, save indicator included", async () => {
    renderThemed(<SettingsWindow initialTab="general" />);
    const tabs = await screen.findByRole("tablist");
    const band = tabs.parentElement;
    if (!band) throw new Error("no band");
    // A bottom border is drawn by `border-b` unless `border-b-0!` switches it off.
    const draws = (el: Element) => {
      const c = ` ${el.getAttribute("class") ?? ""} `;
      return c.includes(" border-b ") && !c.includes(" border-b-0! ");
    };
    const drawing = [band, ...band.querySelectorAll("*")].filter(draws);
    expect(drawing).toEqual([band]);
    expect(band).toHaveClass("border-separator");
    // It spans the band: the save indicator sits above the same line as the tabs.
    expect(band.querySelector('[aria-live="polite"]')).not.toBeNull();
  });

  it("shows contrast warnings in a tile, not a rounded box", async () => {
    const adapter: ThemeAdapter = {
      available: true,
      userThemes: () => [],
      importTheme: () =>
        Promise.resolve({
          status: "ok",
          theme: { id: "t1", name: "Sepia" },
          warnings: [{ pair: "label on window", ratio: 3.1, required: 4.5 }],
        }),
      exportTheme: () => Promise.resolve(null),
    };
    renderThemed(<CustomThemes adapter={adapter} />);
    await userEvent.upload(
      screen.getByTestId("theme-file"),
      new File(["{}"], "t.json", { type: "application/json" }),
    );
    const title = await screen.findByText("1 colour pair has low contrast");
    const box = title.parentElement;
    expect(box).toHaveAttribute("data-tile");
    expect(box?.className).not.toMatch(/\brounded-md\b/);
    expect(box?.className).toMatch(/\brounded-xl\b/);
  });

  it("lists card statistics rows as a plain group inside the Insights tile", async () => {
    await commands.configSetJson(INSIGHTS_KEYS.enabled, true, true);
    renderThemed(<InsightsSection api={commands} />);
    const list = await screen.findByRole("list", { name: "Card statistics" });
    expect(list.className).not.toMatch(/\brounded-sm\b/);
    expect(list.className).not.toMatch(/\bbg-fill-3\b/);
    expect(list.className).toMatch(/\bdivide-y\b/);
    // The group sits in the section's tile and is no tile of its own.
    expect(list).not.toHaveAttribute("data-tile");
    expect(list.closest("[data-tile]")).not.toBeNull();
  });
});

function withClient(client = createQueryClient()) {
  return {
    client,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
}

describe("Editing › Browsing (WIRE-IGNORE-ACCENTS)", () => {
  it("has a Browsing group with the switch, off by default", async () => {
    renderThemed(<SettingsWindow initialTab="editing" />);
    const title = await screen.findByRole("heading", { name: "Browsing" });
    expect(title.parentElement).toHaveClass("text-tile-title");
    const toggle = await screen.findByRole("switch", { name: SWITCH });
    expect(toggle).not.toBeChecked();
  });

  it("reads the switch with configGetBool and shows a stored true as on", async () => {
    await commands.configSetBool("ignoreAccentsInSearch", true);
    const get = vi.fn(commands.configGetBool);
    renderThemed(<SettingsWindow initialTab="editing" api={withApi({ configGetBool: get })} />);
    expect(await screen.findByRole("switch", { name: SWITCH })).toBeChecked();
    expect(get).toHaveBeenCalledWith("ignoreAccentsInSearch");
  });

  it("saves the switch with configSetBool and marks config queries stale", async () => {
    const set = vi.fn(commands.configSetBool);
    const { client, wrapper: Wrapper } = withClient();
    const key = queryKey("configGetBool", ["ignoreAccentsInSearch"]);
    client.setQueryData(key, false);
    renderThemed(
      <Wrapper>
        <SettingsWindow initialTab="editing" api={withApi({ configSetBool: set })} />
      </Wrapper>,
    );
    await userEvent.click(await screen.findByRole("switch", { name: SWITCH }));
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith("ignoreAccentsInSearch", true);
    expect(screen.getByRole("switch", { name: SWITCH })).toBeChecked();
    // The op's changes went through applyChanges: every ["config", …] read is stale.
    await waitFor(() => {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    });
    expect(await commands.configGetBool("ignoreAccentsInSearch")).toEqual({
      status: "ok",
      data: true,
    });
  });

  it("puts the switch back and says so when the save fails", async () => {
    renderThemed(<SettingsWindow initialTab="editing" api={withApi({ configSetBool: fail })} />);
    await userEvent.click(await screen.findByRole("switch", { name: SWITCH }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(screen.getByRole("switch", { name: SWITCH })).not.toBeChecked();
  });

  it("offers Retry when the setting can't be read", async () => {
    renderThemed(<SettingsWindow initialTab="editing" api={withApi({ configGetBool: fail })} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });
});
