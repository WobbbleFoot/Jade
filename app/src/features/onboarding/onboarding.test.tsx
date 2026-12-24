import { clearMocks } from "@tauri-apps/api/mocks";
import { act, configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { ONBOARDING_SECTIONS } from "./gallery";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type MenuAction } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import shipped from "../../platform/features.json";
import type { OnboardingApi } from "./api";
import { OnboardingHost } from "./OnboardingHost";
import { CAPITALS, GUIDE, SAMPLE_LICENCE } from "./sample";

configure({ asyncUtilTimeout: 5000 });

// The build's feature switches (V1-HIDE-c): the shipped values unless a test turns sync on.
const flags = vi.hoisted(() => ({ sync: false, plugins: false }));
vi.mock("../../platform/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../platform/features")>()),
  featureEnabled: (feature: "sync" | "plugins") => flags[feature],
}));

let store: MockStore;

function setup(api: OnboardingApi = commands) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  const user = userEvent.setup();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <OnboardingHost api={api} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  return { bus, dispatched, user };
}

const toChoice = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByRole("dialog", { name: "Remember more, review less" });
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("dialog", { name: "How would you like to start?" });
};

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

// A-V1-HIDE-SCOPE: the start step promises sync only in a build that has it.
describe("Onboarding and sync (V1-HIDE-c)", () => {
  it("says everything stays local, with no word of sync, when the build has no sync", async () => {
    const { user } = setup();
    await toChoice(user);
    const dialog = screen.getByRole("dialog", { name: "How would you like to start?" });
    expect(dialog).toHaveAccessibleDescription(
      "Everything stays on this computer. There are no accounts and no tracking.",
    );
    expect(dialog.textContent).not.toMatch(/sync/i);
  });

  it("offers sync later in Settings when the build has sync", async () => {
    flags.sync = true;
    const { user } = setup();
    await toChoice(user);
    expect(
      screen.getByRole("dialog", { name: "How would you like to start?" }),
    ).toHaveAccessibleDescription(/you can set up sync later in Settings/);
  });
});

describe("Onboarding", () => {
  it("shows on first launch and steps through three slides", async () => {
    const { user } = setup();
    await screen.findByRole("dialog", { name: "Remember more, review less" });
    expect(screen.getByText("Step 1 of 4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("dialog", { name: "Answer honestly" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog", { name: "Remember more, review less" })).toBeInTheDocument();
  });

  it("does not show again once finished, but can be reopened from Help", async () => {
    const { user, bus } = setup();
    await toChoice(user);
    await user.click(screen.getByRole("button", { name: /Start empty/ }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(store.config.get("onboardingDone")).toBe(true);
    act(() => {
      bus.dispatch("showOnboarding", "program");
    });
    expect(
      await screen.findByRole("dialog", { name: "Remember more, review less" }),
    ).toBeInTheDocument();
  });

  it("stays hidden when already completed", async () => {
    store.config.set("onboardingDone", true);
    let read: Promise<unknown> | undefined;
    setup({
      ...commands,
      configGetJson: (key, options) => {
        read = commands.configGetJson(key, options);
        return read as ReturnType<typeof commands.configGetJson>;
      },
    });
    await waitFor(() => {
      expect(read).toBeDefined();
    });
    await act(async () => {
      await read;
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the three choices are a named group with roving focus", async () => {
    const { user } = setup();
    await toChoice(user);
    const group = screen.getByRole("group", { name: "How would you like to start?" });
    const buttons = ["Import a deck", "Try the sample deck", "Start empty"].map((name) =>
      screen.getByRole("button", { name }),
    );
    expect(within(group).getAllByRole("button")).toHaveLength(3);
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    expect(buttons[0]).toHaveAccessibleDescription(/\.apkg/);
    // The name comes from the content (one sr-only name, the visible lines aria-hidden), so the
    // visible text never disagrees with it (axe label-content-name-mismatch).
    for (const b of buttons) expect(b).not.toHaveAttribute("aria-label");
    buttons[0]?.focus();
    await user.keyboard("{ArrowDown}");
    expect(buttons[1]).toHaveFocus();
    await user.keyboard("{End}");
    expect(buttons[2]).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(buttons[0]).toHaveFocus();
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
  });

  it("Import opens the import sheet through the bus", async () => {
    const { user, dispatched } = setup();
    await toChoice(user);
    await user.click(screen.getByRole("button", { name: /Import a deck/ }));
    await waitFor(() => {
      expect(dispatched).toContain("import");
    });
  });

  it("creates the sample decks through core and goes to Today", async () => {
    const notesAdd = vi.fn(commands.notesAdd);
    const { user, dispatched } = setup({ ...commands, notesAdd });
    await toChoice(user);
    await user.click(screen.getByRole("button", { name: /Try the sample deck/ }));
    await waitFor(() => {
      expect(dispatched).toContain("goToday");
    });
    const names = store.decks.map((d) => d.name);
    expect(names).toContain("Sample::World capitals");
    expect(names).toContain("Sample::Learn the app");
    expect(store.notes.filter((n) => n.tags.includes("sample"))).toHaveLength(
      CAPITALS.length + GUIDE.length,
    );
    // Core checks each note against the field names it was filled for (NOTE-ADD-LAYOUT-GUARD).
    for (const call of notesAdd.mock.calls) expect(call[2]).toEqual(["Front", "Back"]);
    expect(store.config.get("onboardingDone")).toBe(true);
  });

  it("reports a failure and lets the user retry", async () => {
    const failing: OnboardingApi = {
      ...commands,
      decksAdd: () =>
        Promise.resolve({ status: "error", error: { kind: "Internal", message: "boom" } }),
    };
    const { user } = setup(failing);
    await toChoice(user);
    await user.click(screen.getByRole("button", { name: /Try the sample deck/ }));
    expect(await screen.findByText(/could not be created/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try the sample deck/ })).toBeEnabled();
  });

  it("marks nothing as done in another collection that was opened meanwhile", async () => {
    const { user } = setup({
      ...commands,
      decksSetCurrent: () =>
        Promise.resolve({
          status: "error",
          error: { kind: "Conflict", message: "x", details: { reason: "anotherCollection" } },
        }),
    });
    await toChoice(user);
    await user.click(screen.getByRole("button", { name: /Try the sample deck/ }));
    expect(await screen.findByText(/could not be created/)).toBeInTheDocument();
    expect(store.config.get("onboardingDone")).toBeUndefined();
  });

  it("sample content is original, licensed, and brand-clean", () => {
    expect(SAMPLE_LICENCE).toBe("CC0-1.0");
    const text = JSON.stringify([CAPITALS, GUIDE]);
    expect(text.toLowerCase()).not.toContain("anki");
  });
});

// AW-READ-b4 (DESIGN_SYSTEM §5.10, §2.2, §3): each slide is a `display` headline and one `lead`
// sentence; Next is the one filled pill (Skip and Back are plain, owner: "Keep all three"); the
// start choices are tiles that are buttons; the gallery draws every slide.
const OLD_TYPE =
  /(^|\s)(text-(large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl)|shadow-raised)(\s|$)/;
const SLIDE_COUNT = 3;

function oldTokensIn(root: Element): string[] {
  return [root, ...root.querySelectorAll("*")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TYPE.test(c));
}

describe("Onboarding look (AW-READ-b4)", () => {
  it("each slide has a display headline and one lead sentence", async () => {
    const { user } = setup();
    for (let i = 0; i < SLIDE_COUNT; i++) {
      const dialog = await screen.findByRole("dialog", { name: /./ });
      const heading = within(dialog).getByRole("heading");
      const headline = within(heading).getByText(heading.textContent);
      expect(headline.className).toMatch(/(^|\s)text-display(\s|$)/);
      const sentence = dialog.querySelectorAll(".text-lead");
      expect(sentence).toHaveLength(1);
      expect(dialog).toHaveAccessibleDescription(sentence[0]?.textContent ?? "");
      await user.click(within(dialog).getByRole("button", { name: "Next" }));
    }
  });

  it("each slide has exactly one filled primary (Next); Skip and Back are plain", async () => {
    const { user } = setup();
    for (let i = 0; i < SLIDE_COUNT; i++) {
      const dialog = await screen.findByRole("dialog", { name: /./ });
      const primaries = dialog.querySelectorAll('button[data-variant="primary"]');
      expect(primaries).toHaveLength(1);
      expect(primaries[0]).toHaveAccessibleName("Next");
      expect(within(dialog).getByRole("button", { name: "Skip" })).toHaveAttribute(
        "data-variant",
        "plain",
      );
      if (i > 0) {
        expect(within(dialog).getByRole("button", { name: "Back" })).toHaveAttribute(
          "data-variant",
          "plain",
        );
      }
      await user.click(within(dialog).getByRole("button", { name: "Next" }));
    }
  });

  it("the start choices are on-sheet tiles that are buttons, with no shadow", async () => {
    const { user } = setup();
    await toChoice(user);
    for (const name of ["Import a deck", "Try the sample deck", "Start empty"]) {
      const choice = screen.getByRole("button", { name });
      expect(choice.tagName).toBe("BUTTON");
      expect(choice).toHaveAttribute("data-tile");
      expect(choice.className).not.toMatch(/(^|\s)shadow-/);
      // On a dialog a tile takes the quiet fill (TILE_ON_SHEET, §3): the dialog is the tile colour.
      expect(choice.className).toMatch(/(^|\s)bg-fill-3(\s|$)/);
      expect(choice.className).not.toMatch(/(^|\s)bg-content(\s|$)/);
    }
  });

  it("uses no old type tokens on any step", async () => {
    const { user } = setup();
    for (let i = 0; i <= SLIDE_COUNT; i++) {
      const dialog = await screen.findByRole("dialog", { name: /./ });
      expect(oldTokensIn(dialog)).toEqual([]);
      if (i < SLIDE_COUNT) await user.click(within(dialog).getByRole("button", { name: "Next" }));
    }
  });

  it("the gallery renders each slide and the open choice step", async () => {
    const expected: Record<string, string> = {
      "onboarding-slide-1": "Remember more, review less",
      "onboarding-slide-2": "Answer honestly",
      "onboarding-slide-3": "What the numbers mean",
      "onboarding-choices": "How would you like to start?",
    };
    for (const [id, name] of Object.entries(expected)) {
      const section = ONBOARDING_SECTIONS.find((s) => s.id === id);
      expect(section, id).toBeDefined();
      if (!section) continue;
      expect(section.isolated).toBe(true);
      const { unmount } = renderThemed(<>{section.render()}</>);
      expect(await screen.findByRole("dialog", { name })).toBeInTheDocument();
      unmount();
    }
    // The opener stays: the keyboard flow (e2e/a11y/keyboard.flows.spec.ts) uses it.
    expect(ONBOARDING_SECTIONS.map((s) => s.id)).toContain("onboarding");
  });
});

// PASS-A R1-1: Return or Space on first launch must go on, not skip the introduction.
describe("Onboarding focus", () => {
  const button = (name: string) => screen.getByRole("button", { name });
  const slide = (name: string) => screen.findByRole("dialog", { name });

  it("starts on Next, so Return goes to the second slide", async () => {
    const { user } = setup();
    await slide("Remember more, review less");
    await waitFor(() => {
      expect(button("Next")).toHaveFocus();
    });
    await user.keyboard("{Enter}");
    expect(await slide("Answer honestly")).toBeInTheDocument();
    expect(button("Next")).toHaveFocus();
  });

  it("goes from Next to the first choice, and from Back there to Next again", async () => {
    const { user } = setup();
    await slide("Remember more, review less");
    await waitFor(() => {
      expect(button("Next")).toHaveFocus();
    });
    await user.keyboard("{Enter}{Enter}{Enter}");
    await slide("How would you like to start?");
    expect(button("Import a deck")).toHaveFocus();
    // The group starts at its first tile again, whichever one had focus before.
    await user.keyboard("{End}");
    expect(button("Start empty")).toHaveFocus();
    await user.click(button("Back"));
    await slide("What the numbers mean");
    expect(button("Next")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(button("Import a deck")).toHaveFocus();
    expect(button("Import a deck").tabIndex).toBe(0);
  });

  // Focus waits on the next step's button, so a held Return must not press that one too: it would
  // run through the slides and into "Import a deck".
  it("a held Return presses each button once: its repeats do nothing", async () => {
    const { user } = setup();
    const repeat = (name: string) =>
      fireEvent.keyDown(button(name), { key: "Enter", repeat: true });
    await slide("Remember more, review less");
    // `false`: the default action, the browser's click, was prevented.
    expect(fireEvent.keyDown(button("Next"), { key: "Enter" })).toBe(true);
    expect(repeat("Next")).toBe(false);
    expect(repeat("Skip")).toBe(false);
    await user.click(button("Next"));
    expect(repeat("Back")).toBe(false);
    await user.click(button("Skip"));
    for (const name of ["Import a deck", "Try the sample deck", "Start empty", "Back"])
      expect(repeat(name), name).toBe(false);
    expect(fireEvent.keyDown(button("Import a deck"), { key: "Enter" })).toBe(true);
  });

  it("Skip goes to the first choice", async () => {
    const { user } = setup();
    await slide("Remember more, review less");
    await user.click(button("Skip"));
    await slide("How would you like to start?");
    expect(button("Import a deck")).toHaveFocus();
  });

  it("Back keeps focus while it is there, and hands it to Next on the first slide", async () => {
    const { user } = setup();
    await slide("Remember more, review less");
    await user.click(button("Next"));
    await user.click(button("Next"));
    await user.click(button("Back"));
    await slide("Answer honestly");
    expect(button("Back")).toHaveFocus();
    await user.keyboard("{Enter}");
    await slide("Remember more, review less");
    expect(button("Next")).toHaveFocus();
  });

  it("opened on the choices, it starts on the first tile", async () => {
    const section = ONBOARDING_SECTIONS.find((s) => s.id === "onboarding-choices");
    renderThemed(<>{section?.render()}</>);
    await slide("How would you like to start?");
    await waitFor(() => {
      expect(button("Import a deck")).toHaveFocus();
    });
  });

  it("Escape closes it from a slide and from the choices", async () => {
    const { user, bus } = setup();
    await slide("Remember more, review less");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    act(() => {
      bus.dispatch("showOnboarding", "program");
    });
    await toChoice(user);
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
