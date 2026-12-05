/**
 * The Settings window's study options reach the reviewer: what the user chose (in this session or
 * a previous one, read back from the collection by `AppSettingsProvider`) is what they study with.
 */
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import type { Preferences } from "../../ipc/bindings";
import { type AppSettings, AppSettingsContext } from "../settings/AppSettings";
import { DEFAULT_UI_PREFS, type UiPrefs } from "../settings/model";
import { StudyScreen } from "./StudyScreen";
import { fakeApi } from "./test-fixtures";

async function study(ui: Partial<UiPrefs> = {}, prefs: Partial<Preferences> | null = null) {
  const settings: AppSettings = {
    ui: { ...DEFAULT_UI_PREFS, ...ui },
    prefs: prefs as Preferences | null,
    lastDeckId: null,
    loaded: true,
  };
  renderThemed(
    <AppSettingsContext value={settings}>
      <StudyScreen deckName="Spanish" api={fakeApi(3).api} />
    </AppSettingsContext>,
  );
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
  await screen.findByRole("button", { name: /Show Answer/ });
}

const reveal = async () => {
  await userEvent.keyboard(" ");
  return within(await screen.findByRole("group", { name: "Answer" })).getAllByRole("button");
};

describe("study settings", () => {
  it("defaults: four answer buttons with intervals, counts shown, no timer", async () => {
    await study();
    expect(screen.getByRole("group", { name: "Cards left" })).toBeInTheDocument();
    expect(screen.queryByRole("timer")).toBeNull();
    const buttons = await reveal();
    expect(buttons).toHaveLength(4);
    expect(buttons[0]).toHaveAccessibleName(/^Again, in /);
  });

  it("two answer buttons", async () => {
    await study({ twoButtonMode: true });
    const buttons = await reveal();
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Again"),
      expect.stringContaining("Good"),
    ]);
  });

  it("answer timer", async () => {
    await study({ showTimer: true });
    expect(screen.getByRole("timer")).toBeInTheDocument();
  });

  it("remaining counts hidden", async () => {
    await study({ showRemainingCounts: false });
    expect(screen.queryByRole("group", { name: "Cards left" })).toBeNull();
  });

  it("next review times hidden: not drawn and not in the button's name", async () => {
    await study({ showIntervalLabels: false });
    const buttons = await reveal();
    expect(buttons).toHaveLength(4);
    for (const button of buttons) expect(button).not.toHaveAccessibleName(/, in /);
    expect(buttons[0]).toHaveAccessibleName("Again");
  });

  it.each(["narrow", "default", "wide"] as const)("card width: %s", async (cardWidth) => {
    await study({ cardWidth });
    const stage = document.querySelector("[data-card-width]");
    expect(stage).toHaveAttribute("data-card-width", cardWidth);
  });

  it("the three widths are different", async () => {
    const classes = new Set<string>();
    for (const cardWidth of ["narrow", "default", "wide"] as const) {
      await study({ cardWidth });
      classes.add(document.querySelector("[data-card-width]")?.className ?? "");
      document.body.innerHTML = "";
    }
    expect(classes.size).toBe(3);
  });

  it("session time limit: the pause sheet appears once the limit has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
      await study({}, { timeLimitMins: 1 });
      vi.setSystemTime(new Date("2026-01-01T10:02:00Z"));
      await userEvent.keyboard(" ");
      await userEvent.keyboard("3");
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("no session time limit by default", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
      await study();
      vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
      await userEvent.keyboard(" ");
      await userEvent.keyboard("3");
      await screen.findByRole("button", { name: /Show Answer/ });
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
