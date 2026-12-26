import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { APP_NAME } from "../../config/brand";
import { renderThemed } from "../../design/testing";
import { useAppearance } from "../../design/theme";
import { commands, type AppError, type Preferences } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import shipped from "../../platform/features.json";
import type { PluginsApi } from "../plugins/api";
import type { SettingsApi } from "./api";
import { CustomThemes } from "./AppearancePanel";
import { DEFAULT_UI_PREFS, patchPreferences, sanitizeUiPrefs, UI_PREFS_KEY } from "./model";
import { SettingsWindow } from "./SettingsWindow";
import { formatBytes } from "./strings";
import type { ThemeAdapter } from "./themes";

// The build's feature switches (V1-HIDE-c): the shipped values unless a test turns one on.
const flags = vi.hoisted(() => ({ sync: false, plugins: false }));
vi.mock("../../platform/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../platform/features")>()),
  featureEnabled: (feature: "sync" | "plugins") => flags[feature],
}));
/** A build that ships sync and plugins (the tests of those two tabs). */
const shipSyncAndPlugins = () => {
  flags.sync = true;
  flags.plugins = true;
};

const ERR: AppError = { kind: "Db", message: "boom" };
/** A plugins backend with nothing installed (the Plugins tab's tests). */
const noPlugins = () =>
  ({
    pickPackage: () => Promise.resolve(null),
    list: () => Promise.resolve({ status: "ok" as const, data: [] }),
  }) as unknown as PluginsApi;
const fail = () => Promise.resolve({ status: "error" as const, error: ERR });
const withApi = (over: Partial<SettingsApi>): SettingsApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
});
afterEach(() => {
  clearMocks();
});

describe("model", () => {
  it("sanitizes stored UI prefs field by field", () => {
    expect(sanitizeUiPrefs(null)).toEqual(DEFAULT_UI_PREFS);
    expect(sanitizeUiPrefs([1])).toEqual(DEFAULT_UI_PREFS);
    const ui = sanitizeUiPrefs({ cardWidth: "wide", showTimer: "yes", language: "xx", extra: 1 });
    expect(ui.cardWidth).toBe("wide");
    expect(ui.showTimer).toBe(false);
    expect(ui.language).toBe("en");
    expect(ui).not.toHaveProperty("extra");
  });

  // STUDY-CARD-RESTYLE R3 (owner: "Study section, on by default (Recommended)").
  it("Focus mode while studying is on by default; only a boolean is kept", () => {
    expect(DEFAULT_UI_PREFS.studyFocus).toBe(true);
    expect(sanitizeUiPrefs({}).studyFocus).toBe(true);
    expect(sanitizeUiPrefs({ studyFocus: "no" }).studyFocus).toBe(true);
    expect(sanitizeUiPrefs({ studyFocus: 0 }).studyFocus).toBe(true);
    expect(sanitizeUiPrefs({ studyFocus: false }).studyFocus).toBe(false);
  });

  it("clamps preference numbers", () => {
    const base: Preferences = {
      rollover: 4,
      learnAheadMins: 20,
      timeLimitMins: 0,
      addToCurrentDeck: true,
      newCardsIgnoreReviewLimit: false,
      applyAllParentLimits: false,
      fsrs: true,
      loadBalancer: false,
      backups: { daily: 12, weekly: 10, monthly: 9, minimumIntervalMins: 30 },
    };
    const p = patchPreferences(base, { rollover: 30, learnAheadMins: -5, backups: { daily: 2.6 } });
    expect(p.rollover).toBe(23);
    expect(p.learnAheadMins).toBe(0);
    expect(p.backups).toEqual({ daily: 3, weekly: 10, monthly: 9, minimumIntervalMins: 30 });
  });

  it("formats sizes", () => {
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1_482_112)).toBe("1.5 MB");
  });
});

// A-V1-NO-SYNC-PLUGINS, A-V1-HIDE-SCOPE: a tab of a feature the build doesn't ship isn't there.
describe("v1 tabs (V1-HIDE-c)", () => {
  it("shows six tabs, no Sync or Plugins, and never asks for plugins", async () => {
    const plugins = noPlugins();
    const list = vi.spyOn(plugins, "list");
    renderThemed(<SettingsWindow pluginsApi={plugins} />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "General",
      "Study",
      "Editing",
      "Appearance",
      "Backups",
      "Advanced",
    ]);
    expect(screen.queryByRole("tab", { name: "Sync" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Plugins" })).not.toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: "Show sidebar" })).toBeChecked();
    expect(list).not.toHaveBeenCalled();
  });

  it.each(["sync", "plugins"] as const)("opens General when asked for the hidden %s tab", (tab) => {
    renderThemed(<SettingsWindow initialTab={tab} pluginsApi={noPlugins()} />);
    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  });

  it("follows each flag on its own", () => {
    flags.sync = true;
    renderThemed(<SettingsWindow pluginsApi={noPlugins()} />);
    expect(screen.getByRole("tab", { name: "Sync" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Plugins" })).not.toBeInTheDocument();
  });
});

describe("Settings window", () => {
  it("shows all eight tabs and loads collection settings", async () => {
    shipSyncAndPlugins();
    renderThemed(<SettingsWindow />);
    for (const name of [
      "General",
      "Study",
      "Editing",
      "Appearance",
      "Sync",
      "Backups",
      "Plugins",
      "Advanced",
    ]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
    expect(await screen.findByRole("switch", { name: "Show sidebar" })).toBeChecked();
  });

  // AW-SETTINGS (owner: "Like Today's 'Decks' (Recommended)"): each tab opens with its name.
  it("titles each tab with its name as the page's heading, and its groups as titles", async () => {
    shipSyncAndPlugins();
    const user = userEvent.setup();
    renderThemed(<SettingsWindow pluginsApi={noPlugins()} />);
    for (const name of [
      "General",
      "Study",
      "Editing",
      "Appearance",
      "Sync",
      "Backups",
      "Plugins",
      "Advanced",
    ]) {
      await user.click(screen.getByRole("tab", { name }));
      expect(await screen.findByRole("heading", { level: 1, name })).toBeVisible();
    }
    // Groups that load their own data keep the title once loaded (review round 1, Must 1).
    await user.click(screen.getByRole("tab", { name: "Appearance" }));
    expect(await screen.findByRole("switch", { name: "Show Insights" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Insights" })).toBeInTheDocument();
  });

  it("names Plugins once: the tab's title, not a second heading under it", async () => {
    shipSyncAndPlugins();
    const user = userEvent.setup();
    renderThemed(<SettingsWindow pluginsApi={noPlugins()} />);
    await user.click(screen.getByRole("tab", { name: "Plugins" }));
    await screen.findByText("No plugins installed");
    expect(screen.getAllByRole("heading", { name: "Plugins" })).toHaveLength(1);
  });

  // Review round 1, Must 2: every ⓘ's text is also the description of what it explains.
  it("describes the Plugins tab with its introduction and Recent backups with its note", async () => {
    shipSyncAndPlugins();
    const user = userEvent.setup();
    renderThemed(<SettingsWindow pluginsApi={noPlugins()} />);
    await user.click(screen.getByRole("tab", { name: "Plugins" }));
    expect(await screen.findByRole("tabpanel", { name: "Plugins" })).toHaveAccessibleDescription(
      /^Plugins add features to .+\. Each one runs in its own sealed box/,
    );
    await user.click(screen.getByRole("tab", { name: "Backups" }));
    expect(
      await screen.findByRole("region", { name: "Recent backups" }),
    ).toHaveAccessibleDescription(
      "To restore a backup, choose Switch Profile… in the main window, then Backups › Restore…",
    );
  });

  // APP-WORDS: "home" opens the Today screen (next-launch.test.tsx), so the choice says Today.
  it("names the screen that On launch, show opens", async () => {
    renderThemed(<SettingsWindow initialTab="general" />);
    expect(await screen.findByRole("combobox", { name: "On launch, show" })).toHaveTextContent(
      "Today",
    );
  });

  // AW-SETTINGS (owner: "Move into an info hover…", "Hover, focus or click"): no explanation
  // under a setting; it is behind the setting's ⓘ and is the control's description.
  it("puts each explanation behind an ⓘ and makes it the setting's description", async () => {
    const user = userEvent.setup();
    const note =
      "If nothing else is due, cards you are still learning are shown up to this many minutes early.";
    renderThemed(<SettingsWindow initialTab="study" />);
    const field = await screen.findByRole("textbox", { name: "Show learning cards early by" });
    expect(field).toHaveAccessibleDescription(note);
    // Only the hidden description is on the page until the ⓘ opens.
    expect(screen.getAllByText(note).every((el) => el.classList.contains("sr-only"))).toBe(true);
    await user.click(screen.getByRole("button", { name: "About Show learning cards early by" }));
    await waitFor(() => {
      expect(screen.getAllByText(note).some((el) => !el.classList.contains("sr-only"))).toBe(true);
    });
  });

  it("has a Plugins tab that lists installed plugins (SHELL-WIRE-1)", async () => {
    shipSyncAndPlugins();
    renderThemed(<SettingsWindow pluginsApi={noPlugins()} />);
    await userEvent.click(screen.getByRole("tab", { name: "Plugins" }));
    expect(await screen.findByText("No plugins installed")).toBeInTheDocument();
  });

  it("shows a loading state, then an error with retry", async () => {
    let calls = 0;
    const api = withApi({
      configGetPreferences: () => {
        calls++;
        return calls === 1 ? fail() : commands.configGetPreferences();
      },
    });
    renderThemed(<SettingsWindow api={api} />);
    expect(screen.getByRole("progressbar", { name: "Loading settings…" })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    expect(await screen.findByRole("switch", { name: "Show sidebar" })).toBeInTheDocument();
  });

  it("saves a collection preference immediately", async () => {
    const set = vi.fn(commands.configSetPreferences);
    renderThemed(
      <SettingsWindow api={withApi({ configSetPreferences: set })} initialTab="advanced" />,
    );
    const fsrs = await screen.findByRole("switch", { name: "FSRS" });
    const before = fsrs.getAttribute("aria-checked") === "true";
    await userEvent.click(fsrs);
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({ fsrs: !before }),
        expect.objectContaining({ fsrs: before }),
      );
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  // DECK-SAVE-KEEPS (#59): the switch is saved, not the rest of what this window once read.
  it("keeps a setting changed in another window meanwhile", async () => {
    renderThemed(<SettingsWindow api={withApi({})} initialTab="advanced" />);
    const fsrs = await screen.findByRole("switch", { name: "FSRS" });
    const before = fsrs.getAttribute("aria-checked") === "true";
    const read = await commands.configGetPreferences();
    if (read.status !== "ok") throw new Error("mock");
    await commands.configSetPreferences({ ...read.data, rollover: 7 }, read.data);
    await userEvent.click(fsrs);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(await commands.configGetPreferences()).toMatchObject({
      status: "ok",
      data: { rollover: 7, fsrs: !before },
    });
  });

  it("stores UI prefs as JSON config", async () => {
    const set = vi.fn(commands.configSetJson);
    renderThemed(<SettingsWindow api={withApi({ configSetJson: set })} initialTab="study" />);
    await userEvent.click(await screen.findByRole("switch", { name: "Show answer timer" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith(
        UI_PREFS_KEY,
        expect.objectContaining({ showTimer: true }),
        true,
      );
    });
  });

  // STUDY-CARD-RESTYLE R3 (owner: "a single setting that sits in the correct section";
  // "Study section, on by default (Recommended)").
  it("has Focus mode while studying in Study › Reviewing, on by default, explained, and saved", async () => {
    const user = userEvent.setup();
    const set = vi.fn(commands.configSetJson);
    renderThemed(<SettingsWindow api={withApi({ configSetJson: set })} initialTab="study" />);
    const reviewing = await screen.findByRole("group", { name: "Reviewing" });
    const focus = within(reviewing).getByRole("switch", { name: "Focus mode while studying" });
    expect(focus).toBeChecked();
    expect(focus).toHaveAccessibleDescription(
      "Hides the sidebar and the toolbar buttons while you study.",
    );
    await user.click(focus);
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith(
        UI_PREFS_KEY,
        expect.objectContaining({ studyFocus: false }),
        true,
      );
    });
    expect(focus).not.toBeChecked();
  });

  it("rolls back and explains a failed save", async () => {
    renderThemed(
      <SettingsWindow api={withApi({ configSetPreferences: fail })} initialTab="editing" />,
    );
    const toggle = await screen.findByRole("switch", { name: /Add cards to the current deck/ });
    const before = toggle.getAttribute("aria-checked");
    await userEvent.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(toggle.getAttribute("aria-checked")).toBe(before);
  });

  // Core writes only what one save changed, so a later save doesn't repair an earlier one.
  describe("two changes in flight", () => {
    type Saved = Awaited<ReturnType<SettingsApi["configSetPreferences"]>>;
    /** Settings whose preference saves wait for `answer`: `fail` or the mock's own save. */
    async function twoSwitches() {
      const waiting: ((save?: typeof fail) => Promise<void>)[] = [];
      const api = withApi({
        configSetPreferences: (prefs, base) =>
          new Promise<Saved>((resolve) => {
            waiting.push(async (save) => {
              const r = await (save ?? (() => commands.configSetPreferences(prefs, base)))();
              await act(async () => {
                resolve(r);
                await Promise.resolve();
              });
            });
          }),
      });
      renderThemed(<SettingsWindow api={api} initialTab="advanced" />);
      const fsrs = await screen.findByRole("switch", { name: "FSRS" });
      const balancer = screen.getByRole("switch", { name: /load/i });
      return { waiting, fsrs, balancer };
    }
    const checked = (el: HTMLElement) => el.getAttribute("aria-checked") === "true";
    const stored = async () => {
      const r = await commands.configGetPreferences();
      if (r.status !== "ok") throw new Error("mock");
      return r.data;
    };

    it("rolls back the first when it fails while the second is saved", async () => {
      const { waiting, fsrs, balancer } = await twoSwitches();
      const was = { fsrs: checked(fsrs), loadBalancer: checked(balancer) };
      await userEvent.click(fsrs);
      await userEvent.click(balancer);
      expect(waiting).toHaveLength(2);
      await waiting[0]?.(fail);
      await waiting[1]?.();
      expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
      expect(await stored()).toMatchObject({ fsrs: was.fsrs, loadBalancer: !was.loadBalancer });
      expect(checked(fsrs)).toBe(was.fsrs);
      expect(checked(balancer)).toBe(!was.loadBalancer);
    });

    it("keeps the first when only the second fails, whichever answers first", async () => {
      const { waiting, fsrs, balancer } = await twoSwitches();
      const was = { fsrs: checked(fsrs), loadBalancer: checked(balancer) };
      await userEvent.click(fsrs);
      await userEvent.click(balancer);
      await waiting[1]?.(fail);
      await waiting[0]?.();
      expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
      expect(await stored()).toMatchObject({ fsrs: !was.fsrs, loadBalancer: was.loadBalancer });
      expect(checked(fsrs)).toBe(!was.fsrs);
      expect(checked(balancer)).toBe(was.loadBalancer);
    });

    it("turns a switch off again while turning it on is still being saved", async () => {
      const { waiting, fsrs } = await twoSwitches();
      const was = checked(fsrs);
      await userEvent.click(fsrs);
      await userEvent.click(fsrs);
      await waiting[0]?.();
      await waiting[1]?.();
      expect(await screen.findByText("Saved")).toBeInTheDocument();
      expect((await stored()).fsrs).toBe(was);
      expect(checked(fsrs)).toBe(was);
    });
  });

  it("keeps a backup limit changed in another window meanwhile", async () => {
    renderThemed(<SettingsWindow api={withApi({})} initialTab="backups" />);
    const daily = await screen.findByRole("textbox", { name: /daily/i });
    const read = await commands.configGetPreferences();
    if (read.status !== "ok") throw new Error("mock");
    const { backups } = read.data;
    await commands.configSetPreferences(
      { ...read.data, backups: { ...backups, weekly: 3 } },
      read.data,
    );
    await userEvent.clear(daily);
    await userEvent.type(daily, "20");
    await userEvent.tab();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(await commands.configGetPreferences()).toMatchObject({
      data: { backups: { ...backups, daily: 20, weekly: 3 } },
    });
  });

  it("Appearance works without the collection and applies live", async () => {
    let scheme = "";
    function Probe() {
      scheme = useAppearance().preferences.colorScheme;
      return null;
    }
    renderThemed(
      <>
        <SettingsWindow api={withApi({ configGetPreferences: fail })} initialTab="appearance" />
        <Probe />
      </>,
    );
    await userEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(scheme).toBe("dark");
    await userEvent.click(screen.getByRole("button", { name: "Reset Appearance" }));
    expect(scheme).toBe("system");
  });

  it("Sync is a placeholder with options", async () => {
    shipSyncAndPlugins();
    renderThemed(<SettingsWindow initialTab="sync" />);
    expect(await screen.findByText("Sync is coming soon")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Sync media" })).toBeInTheDocument();
  });
});

describe("Backups", () => {
  it("lists backups and backs up now", async () => {
    const now = vi.fn(commands.exportBackupNow);
    renderThemed(<SettingsWindow api={withApi({ exportBackupNow: now })} initialTab="backups" />);
    const list = await screen.findByRole("list", { name: "Recent backups" });
    expect(list.querySelectorAll("li")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Back Up Now" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Backup created.");
    expect(now).toHaveBeenCalledOnce();
  });

  it("empty, skipped and failure states", async () => {
    const api = withApi({
      exportListBackups: () => Promise.resolve({ status: "ok" as const, data: [] }),
      exportBackupNow: () => Promise.resolve({ status: "ok" as const, data: null }),
    });
    const { unmount } = renderThemed(<SettingsWindow api={api} initialTab="backups" />);
    expect(await screen.findByText("No backups yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back Up Now" }));
    expect(await screen.findByRole("status")).toHaveTextContent("No changes");
    unmount();
    renderThemed(
      <SettingsWindow
        api={withApi({ exportListBackups: fail, exportBackupNow: fail })}
        initialTab="backups"
      />,
    );
    expect(await screen.findByText("Backups couldn’t be listed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back Up Now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be created");
  });
});

describe("Colour theme picker (DESIGN_SYSTEM §2.1)", () => {
  it("lists the four built-in themes by name and scheme, and switches the theme", async () => {
    let theme = "";
    function Probe() {
      theme = useAppearance().preferences.theme;
      return null;
    }
    renderThemed(
      <>
        <SettingsWindow initialTab="appearance" />
        <Probe />
      </>,
      { preferences: { colorScheme: "light" } },
    );
    const picker = screen.getByRole("combobox", { name: "Colour theme" });
    // The product name comes from APP_NAME, never a literal (A-NAME-JADE).
    expect(picker).toHaveTextContent(`${APP_NAME} Light`);
    await userEvent.click(picker);
    // The popup's code loads on first use (lazy-popup): wait for it, never read at once.
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toEqual([
      `${APP_NAME} Light`,
      `Deep ${APP_NAME} Light`,
      "Graphite Light",
      // A-THEME-AMBER: the theme with id `paper` is shown as Amber.
      "Amber Light",
    ]);
    await userEvent.click(screen.getByRole("option", { name: `Deep ${APP_NAME} Light` }));
    expect(theme).toBe("deep-jade");
    expect(screen.getByRole("combobox", { name: "Colour theme" })).toHaveTextContent(
      `Deep ${APP_NAME} Light`,
    );
  });

  it("shows the theme in effect when the saved one no longer exists", () => {
    renderThemed(<SettingsWindow initialTab="appearance" />, {
      // A valid id that no built-in or imported theme has (a removed imported theme).
      preferences: { colorScheme: "light", theme: "sepia-removed" },
    });
    expect(screen.getByRole("combobox", { name: "Colour theme" })).toHaveTextContent(
      `${APP_NAME} Light`,
    );
  });

  it("names the themes for the dark scheme when dark is in effect", () => {
    renderThemed(<SettingsWindow initialTab="appearance" />, {
      preferences: { colorScheme: "dark", theme: "graphite" },
    });
    expect(screen.getByRole("combobox", { name: "Colour theme" })).toHaveTextContent(
      "Graphite Dark",
    );
  });

  // A-AMBER-NAME-ONLY: only the shown name changed; a saved "paper" keeps its choice.
  it("shows a saved Paper theme as Amber", () => {
    renderThemed(<SettingsWindow initialTab="appearance" />, {
      preferences: { colorScheme: "dark", theme: "paper" },
    });
    expect(screen.getByRole("combobox", { name: "Colour theme" })).toHaveTextContent("Amber Dark");
  });
});

describe("Custom themes", () => {
  const file = new File(['{"name":"Sepia"}'], "sepia.json", { type: "application/json" });

  it("is hidden until the theme API is available", () => {
    const { unmount } = renderThemed(<SettingsWindow initialTab="appearance" />);
    expect(screen.queryByRole("heading", { name: "Custom themes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import Theme…" })).not.toBeInTheDocument();
    expect(screen.queryByText(/later update/)).not.toBeInTheDocument();
    unmount();

    const adapter: ThemeAdapter = {
      available: true,
      userThemes: () => [],
      importTheme: () => Promise.resolve({ status: "error", message: "bad" }),
      exportTheme: () => Promise.resolve(null),
    };
    renderThemed(<CustomThemes adapter={adapter} />);
    expect(screen.getByRole("heading", { name: "Custom themes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import Theme…" })).toBeEnabled();
  });

  it("imports, warns about contrast and exports", async () => {
    const exportTheme = vi.fn(() => Promise.resolve("{}"));
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const adapter: ThemeAdapter = {
      available: true,
      userThemes: () => [{ id: "t1", name: "Sepia" }],
      importTheme: () =>
        Promise.resolve({
          status: "ok",
          theme: { id: "t1", name: "Sepia" },
          warnings: [{ pair: "label on window", ratio: 3.1, required: 4.5 }],
        }),
      exportTheme,
    };
    renderThemed(<CustomThemes adapter={adapter} />);
    await userEvent.upload(screen.getByTestId("theme-file"), file);
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Imported “Sepia”.");
    expect(status).toHaveTextContent("1 colour pair has low contrast");
    expect(status).toHaveTextContent("label on window: 3.1:1 (needs 4.5:1)");
    await userEvent.click(screen.getByRole("button", { name: "Export Sepia" }));
    expect(exportTheme).toHaveBeenCalledWith("t1");
  });

  it("reports invalid theme files and the empty list", async () => {
    const adapter: ThemeAdapter = {
      available: true,
      userThemes: () => [],
      importTheme: () => Promise.resolve({ status: "error", message: "bad" }),
      exportTheme: () => Promise.resolve(null),
    };
    renderThemed(<CustomThemes adapter={adapter} />);
    expect(screen.getByText(/No custom themes yet/)).toBeInTheDocument();
    await act(async () => {
      await userEvent.upload(screen.getByTestId("theme-file"), file);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("isn’t a valid theme");
  });
});
