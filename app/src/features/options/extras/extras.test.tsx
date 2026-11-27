import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../../design/testing";
import { type AppError, commands, type Deck } from "../../../ipc/bindings";
import { installMockIpc } from "../../../ipc/mock/install";
import { DeckActionsMenu } from "./DeckActionsMenu";
import { DeckDescription } from "./DeckDescription";
import { ExportDeckDialog } from "./ExportDeckDialog";
import {
  descriptionOf,
  exportOptionsFor,
  normaliseExportPath,
  DEFAULT_EXPORT,
  withDescription,
} from "./logic";
import { TemplateDeckOverride } from "./TemplateDeckOverride";

const ERR: AppError = { kind: "Db", message: "x" };

async function firstDeck(): Promise<Deck> {
  const r = await commands.decksGetAll();
  if (r.status !== "ok") throw new Error("mock");
  const deck = r.data.find((d) => "normal" in d.kind);
  if (!deck) throw new Error("no deck");
  return deck;
}

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("extras logic", () => {
  it("round-trips the description", async () => {
    const deck = await firstDeck();
    const next = withDescription(deck, { text: "# Hi", markdown: true });
    expect(descriptionOf(next)).toEqual({ text: "# Hi", markdown: true });
  });
  it("normalises export paths and options", () => {
    expect(normaliseExportPath("  /tmp/a ")).toBe("/tmp/a.apkg");
    expect(normaliseExportPath("/tmp/A.APKG")).toBe("/tmp/A.APKG");
    expect(normaliseExportPath("   ")).toBe("");
    expect(exportOptionsFor(7, DEFAULT_EXPORT).scope).toEqual({ deck: 7 });
  });
});

describe("DeckDescription", () => {
  it("saves text and the markdown switch together", async () => {
    const deck = await firstDeck();
    const decksUpdate = vi.fn(commands.decksUpdate);
    renderThemed(<DeckDescription deckId={deck.id} api={{ ...commands, decksUpdate }} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await userEvent.type(box, "hello");
    await userEvent.click(screen.getByRole("radio", { name: "Markdown" }));
    await userEvent.click(save);
    await waitFor(() => {
      expect(decksUpdate).toHaveBeenCalled();
    });
    const sent = decksUpdate.mock.calls[0]?.[0];
    expect(sent && descriptionOf(sent)).toMatchObject({ markdown: true });
    expect(sent && descriptionOf(sent)?.text).toContain("hello");
  });

  it("keeps the draft and shows an alert when saving fails", async () => {
    const deck = await firstDeck();
    const decksUpdate = () => Promise.resolve({ status: "error" as const, error: ERR });
    renderThemed(<DeckDescription deckId={deck.id} api={{ ...commands, decksUpdate }} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.type(box, "keep");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(box).toHaveValue("keep");
  });

  it("shows an error state with retry", async () => {
    const decksGet = () => Promise.resolve({ status: "error" as const, error: ERR });
    renderThemed(<DeckDescription deckId={1} api={{ ...commands, decksGet }} />);
    expect(await screen.findByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });
});

describe("TemplateDeckOverride", () => {
  it("offers None, labels a deleted deck and reports changes", async () => {
    const deck = await firstDeck();
    const onChange = vi.fn();
    renderThemed(<TemplateDeckOverride value={99_999} decks={[deck]} onChange={onChange} />);
    const trigger = screen.getByRole("combobox", { name: "Deck override" });
    expect(trigger).toHaveTextContent("Deleted deck (99999)");
    await userEvent.click(trigger);
    await userEvent.click(
      await screen.findByRole("option", { name: "None (use the current deck)" }),
    );
    expect(onChange).toHaveBeenCalledWith(null);
  });
});

describe("export and menu", () => {
  it("requires a path, then exports the deck scope", async () => {
    const deck = await firstDeck();
    const exportApkg = vi.fn(commands.exportApkg);
    const onDone = vi.fn();
    renderThemed(
      <ExportDeckDialog
        deck={deck}
        open
        onOpenChange={() => undefined}
        onDone={onDone}
        api={{ exportApkg }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter where");
    expect(exportApkg).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole("textbox", { name: /Save to/ }), "/tmp/deck");
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => {
      expect(onDone).toHaveBeenCalled();
    });
    expect(exportApkg.mock.calls[0]?.[0]).toBe("/tmp/deck.apkg");
    expect(exportApkg.mock.calls[0]?.[1].scope).toEqual({ deck: deck.id });
  });

  it("menu: study selects the deck, stats and export are reachable", async () => {
    const deck = await firstDeck();
    const decksSetCurrent = vi.fn(commands.decksSetCurrent);
    const onStudy = vi.fn();
    const onStats = vi.fn();
    renderThemed(
      <DeckActionsMenu
        deck={deck}
        api={{ ...commands, decksSetCurrent }}
        onStudy={onStudy}
        onStats={onStats}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Deck actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Statistics" }));
    expect(onStats).toHaveBeenCalledWith(deck.id);
    await userEvent.click(screen.getByRole("button", { name: "Deck actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Study Deck and Subdecks" }));
    await waitFor(() => {
      expect(onStudy).toHaveBeenCalledWith(deck.id);
    });
    expect(decksSetCurrent).toHaveBeenCalledWith(deck.id);
    await userEvent.click(screen.getByRole("button", { name: "Deck actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Export…" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  }, 20_000);
});
