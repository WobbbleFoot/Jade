/**
 * FRESH-SCREENS b: Deck Options read its deck once, so after a profile switch Save wrote the
 * closed profile's deck and presets into the new one. The window starts again on the new
 * collection, and a Save under way when the switch lands writes nothing more.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SecondaryWindow } from "../../app-frame/SecondaryWindow";
import { renderThemed } from "../../design/testing";
import { toast } from "../../design/primitives/toast-store";
import {
  commands,
  type DeckOptionsSave,
  type MockCommandHandlers,
  mockCommands,
} from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { applyProfileSwitch, createQueryClient } from "../../ipc/queries";
import { DeckOptionsWindow } from "./DeckOptionsWindow";

const STEPS = "Steps for new cards";

/** One profile's collection: its current deck uses a preset of its own. */
function profile(deckName: string, preset: number) {
  const { store, handlers } = buildMockHandlers("typical");
  const deck = store.decks.find((d) => d.name === deckName);
  const base = store.deckConfigs[0];
  if (!deck || !("normal" in deck.kind) || !base) throw new Error("mock deck");
  deck.kind.normal.configId = preset;
  store.deckConfigs.push({ ...structuredClone(base), id: preset, name: `Preset ${deckName}` });
  store.currentDeckId = deck.id;
  return { handlers, deckId: deck.id };
}

/** Both profiles behind one backend; `written` logs every write as `profile what id`. */
function backend() {
  const profiles = { old: profile("Spanish", 101), new: profile("Japanese", 202) };
  let current: keyof typeof profiles = "old";
  const written: string[] = [];
  let gate: Promise<void> | null = null;
  const routed: Record<string, unknown> = {};
  for (const name of Object.keys(profiles.old.handlers) as (keyof MockCommandHandlers)[]) {
    routed[name] = async (args: unknown) => {
      if (name === "decksSaveOptions") {
        const { save } = args as { save: DeckOptionsSave };
        const deck = JSON.stringify(save.deck) === JSON.stringify(save.base) ? "" : " and deck";
        written.push(`${current} preset ${save.presets.map((p) => p.config.id).join()}${deck}`);
        if (gate) await gate;
      }
      if (name === "schedulerCustomScriptSet") written.push(`${current} script`);
      return (profiles[current].handlers[name] as (a: unknown) => unknown)(args);
    };
  }
  mockCommands(routed);
  return {
    profiles,
    written,
    hold: () => {
      let release: () => void = () => undefined;
      gate = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    switchProfile: () => {
      current = "new";
      act(() => {
        applyProfileSwitch(createQueryClient());
      });
    },
  };
}

const show = () =>
  renderThemed(
    <SecondaryWindow kind="deckOptions">
      <DeckOptionsWindow />
    </SecondaryWindow>,
  );

async function typeSteps(text: string) {
  const field = await screen.findByRole("textbox", { name: STEPS }, { timeout: 10_000 });
  await userEvent.clear(field);
  await userEvent.type(field, `${text}{Enter}`);
}

const told = () => toast.getVisible().map((t) => t.title);
const NOT_SAVED = "Your last changes in this window weren’t saved";

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  vi.restoreAllMocks();
  clearMocks();
});

describe("Deck Options across a profile switch", { timeout: 30_000 }, () => {
  it("saves the new profile's preset, never the old profile's", async () => {
    const b = backend();
    show();
    expect(
      await screen.findByRole("combobox", { name: "Preset" }, { timeout: 10_000 }),
    ).toHaveTextContent("Preset Spanish");
    await typeSteps("2m 1h");
    b.switchProfile();
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).toHaveTextContent("Preset Japanese");
    });
    // The unsaved edit belonged to the closed collection.
    expect(told()).toEqual([NOT_SAVED]);
    expect(screen.getByRole("textbox", { name: STEPS })).toHaveValue("1m 10m");
    await typeSteps("3m 2h");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(b.written).toContain("new preset 202");
    });
    expect(b.written.filter((w) => w !== "new preset 202")).toEqual([]);
  });

  it("says so too when the shell refused the Save, or a field was still being typed in", async () => {
    const b = backend();
    vi.spyOn(commands, "decksSaveOptions").mockResolvedValue({
      status: "error",
      error: { kind: "Conflict", message: "x", details: { reason: "anotherCollection" } },
    });
    show();
    await typeSteps("2m 1h");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/couldn’t be saved|weren’t saved/)).toBeInTheDocument();
    // Still there until the window starts again.
    expect(screen.getByRole("textbox", { name: STEPS })).toHaveValue("2m 1h");
    expect(told()).toEqual([]);
    b.switchProfile();
    expect(told()).toEqual([NOT_SAVED]);

    act(() => {
      toast.dismiss();
    });
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: STEPS })).toHaveValue("1m 10m");
    });
    const field = screen.getByRole("textbox", { name: STEPS });
    await userEvent.clear(field);
    await userEvent.type(field, "3m");
    b.switchProfile();
    expect(told()).toEqual([NOT_SAVED]);
  });

  it("says nothing when nothing was changed", async () => {
    const b = backend();
    show();
    await screen.findByRole("textbox", { name: STEPS }, { timeout: 10_000 });
    b.switchProfile();
    expect(told()).toEqual([]);
  });

  it("a Save under way when the switch lands writes nothing into the new profile", async () => {
    const b = backend();
    const release = b.hold();
    show();
    await typeSteps("2m 1h");
    // The script too, so the Save has a second write after the options.
    fireEvent.change(await screen.findByRole("textbox", { name: "Scheduling script" }), {
      target: { value: "s();" },
    });
    await userEvent.click(screen.getByRole("radio", { name: "This deck" }));
    await userEvent.click(screen.getByRole("switch", { name: "Override: This deck" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(b.written).toEqual(["old preset 101 and deck"]);
    });
    b.switchProfile();
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(b.written).toEqual(["old preset 101 and deck"]);
  });
});
