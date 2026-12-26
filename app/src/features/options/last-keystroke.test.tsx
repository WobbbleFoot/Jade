/** LAST-KEYSTROKE (finding 61): Ctrl/Cmd+S saves the steps still being typed. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type DeckConfigInner } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { DeckOptions } from "./DeckOptions";

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

/** Deck Options on the mock's first normal deck, its preset changed by `inner`. */
async function setUp(inner: Partial<DeckConfigInner> = {}) {
  const decks = await commands.decksGetAll();
  const deck = decks.status === "ok" ? decks.data.find((d) => "normal" in d.kind) : undefined;
  if (!deck) throw new Error("no deck");
  const update = vi.fn(commands.decksSaveOptions);
  const decksConfigAll: typeof commands.decksConfigAll = async () => {
    const r = await commands.decksConfigAll();
    if (r.status !== "ok" || update.mock.calls.length > 0) return r;
    return {
      ...r,
      data: r.data.map((p) => ({
        ...p,
        config: { ...p.config, inner: { ...p.config.inner, ...inner } },
      })),
    };
  };
  renderThemed(
    <DeckOptions
      deckId={deck.id}
      api={{ ...commands, decksConfigAll, decksSaveOptions: update }}
    />,
  );
  await screen.findByRole("textbox", { name: "Steps for new cards" }, { timeout: 10_000 });
  return update;
}
const PARAMS = "Memory settings (FSRS parameters)";
const steps = (name: string) => screen.getByRole("textbox", { name });
const save = () => userEvent.keyboard("{Control>}s{/Control}");
const unsaved = () =>
  screen.getAllByRole("status").filter((el) => el.textContent === "Unsaved changes");

describe("Ctrl+S with the caret still in a field", { timeout: 30_000 }, () => {
  it.each([
    ["Steps for new cards", "learnSteps"],
    ["Steps after you forget a card", "relearnSteps"],
  ])("saves the %s as typed, and the caret stays in the field", async (name, key) => {
    const update = await setUp();
    await userEvent.clear(steps(name));
    await userEvent.type(steps(name), "1m 10m 1d");
    await save();
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    expect(update.mock.calls[0]?.[0].presets[0]?.config.inner).toMatchObject({
      [key]: [1, 10, 1440],
    });
    expect(steps(name)).toHaveFocus();
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(steps(name)).toHaveValue("1m 10m 1d");
  });

  it("saves them together with another change", async () => {
    const update = await setUp();
    await userEvent.click(
      screen.getByRole("switch", { name: /Hide other new cards of the same note/ }),
    );
    await userEvent.clear(steps("Steps for new cards"));
    await userEvent.type(steps("Steps for new cards"), "5m");
    await save();
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    expect(update.mock.calls[0]?.[0].presets[0]?.config.inner).toMatchObject({ learnSteps: [5] });
  });

  it("steps that aren't valid are not saved, and stay with their message", async () => {
    const update = await setUp();
    await userEvent.type(steps("Steps for new cards"), " 0m");
    await save();
    expect(screen.getByText(/“0m” isn’t a valid step/)).toBeInTheDocument();
    expect(steps("Steps for new cards")).toHaveValue("1m 10m 0m");
    expect(update).not.toHaveBeenCalled();
  });

  it("saves the FSRS parameters as typed, and the shortcut goes on working", async () => {
    const update = await setUp();
    const typed = Array.from({ length: 21 }, () => "0.5").join(" ");
    await userEvent.clear(steps(PARAMS));
    await userEvent.type(steps(PARAMS), typed);
    await save();
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    expect(update.mock.calls[0]?.[0].presets[0]?.config.inner.fsrsParams6).toEqual(
      Array.from({ length: 21 }, () => 0.5),
    );
    expect(document.body).not.toHaveFocus();
  });

  // The fields show rounded text: saving that would change what nobody touched.
  it.each(["Steps for new cards", PARAMS])("only clicking %s saves nothing", async (name) => {
    const update = await setUp({
      learnSteps: [1.234567, 10],
      fsrsParams6: Array.from({ length: 21 }, () => 0.12345678),
    });
    await userEvent.click(steps(name));
    await save();
    expect(unsaved()).toHaveLength(0);
    expect(update).not.toHaveBeenCalled();
  });
});
