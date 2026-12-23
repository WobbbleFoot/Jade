import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../../design/testing";
import { type AppError, commands, type Deck } from "../../../ipc/bindings";
import { installMockIpc } from "../../../ipc/mock/install";
import { DeckDescription } from "./DeckDescription";
import { descriptionOf, withDescription } from "./logic";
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
    // The deck as the editor read it, so core can tell what changed (DECK-SAVE-KEEPS).
    expect(decksUpdate.mock.calls[0]?.[1]).toEqual(deck);
  });

  it("saving the description keeps a rename made meanwhile (DECK-SAVE-KEEPS)", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckDescription deckId={deck.id} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.type(box, "hello");
    // Not decksRename: the mock renames the very object this editor holds.
    await commands.decksUpdate({ ...deck, name: "Renamed" }, deck);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
    const now = await commands.decksGet(deck.id);
    expect(now).toMatchObject({ status: "ok", data: { name: "Renamed" } });
    expect(now.status === "ok" && now.data && descriptionOf(now.data)?.text).toContain("hello");
  });

  it("says what each format shows, with the character count on its own", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckDescription deckId={deck.id} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.clear(box);
    await userEvent.type(box, "hello");
    await userEvent.click(screen.getByRole("radio", { name: "HTML" }));
    expect(box).toHaveAccessibleDescription(
      "Shown on the deck overview. Shown as plain text, without HTML formatting. For bold, headings and lists, use Markdown. 5 characters",
    );
    await userEvent.click(screen.getByRole("radio", { name: "Markdown" }));
    expect(box).toHaveAccessibleDescription(
      "Shown on the deck overview. Headings, bold and lists are shown on the deck page. 5 characters",
    );
    expect(screen.getByText("5 characters").tagName).toBe("SPAN");
  });

  // AW-REF-b review: the deck page's sheet asks before closing over an unsaved draft.
  it("reports when its draft starts and stops differing from the saved description", async () => {
    const deck = await firstDeck();
    const onDirtyChange = vi.fn();
    renderThemed(<DeckDescription deckId={deck.id} onDirtyChange={onDirtyChange} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.type(box, "x");
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: "Revert" }));
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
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

  /** `decksGet` answers normally until `arm()`, then the next call waits for `release`. */
  function gatedGet() {
    let armed = false;
    let held: ((r: Awaited<ReturnType<typeof commands.decksGet>>) => void) | null = null;
    return {
      decksGet: ((id: number) => {
        if (!armed) return commands.decksGet(id);
        armed = false;
        return new Promise((resolve) => {
          held = resolve;
        });
      }) as typeof commands.decksGet,
      arm: () => {
        armed = true;
      },
      get waiting() {
        return held !== null;
      },
      release: async (id: number, fail = false) => {
        const h = held;
        held = null;
        if (!h) throw new Error("nothing held");
        h(fail ? { status: "error", error: ERR } : await commands.decksGet(id));
      },
    };
  }

  it("stays mounted while the saved description reloads", async () => {
    const deck = await firstDeck();
    const g = gatedGet();
    renderThemed(<DeckDescription deckId={deck.id} api={{ ...commands, decksGet: g.decksGet }} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.type(box, "hello");
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    expect(
      screen.queryByRole("progressbar", { name: "Loading description…" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Deck description" })).toBe(box);
    expect(box).toHaveValue("hello");
    await g.release(deck.id);
    expect(await screen.findByText("Description saved")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Deck description" })).toBe(box);
    expect(box).toHaveValue("hello");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps the text and reports an error when the reload fails after a saved write", async () => {
    const deck = await firstDeck();
    const g = gatedGet();
    renderThemed(<DeckDescription deckId={deck.id} api={{ ...commands, decksGet: g.decksGet }} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.type(box, "hello");
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await g.release(deck.id, true);
    // Review round 1, finding 4: the write landed, so the copy says saved but not reloaded.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Saved, but the description couldn’t be reloaded.",
    );
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Deck description" })).toBe(box);
    expect(box).toHaveValue("hello");
  });

  it("keeps text typed while the saved description reloads (finding 1)", async () => {
    const deck = await firstDeck();
    const g = gatedGet();
    renderThemed(<DeckDescription deckId={deck.id} api={{ ...commands, decksGet: g.decksGet }} />);
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.type(box, "hello");
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await userEvent.type(box, " world");
    await g.release(deck.id);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });
    expect(box).toHaveValue("hello world");
    expect(screen.getByRole("button", { name: "Revert" })).toBeEnabled();
  });

  it("says the description was saved but not reloaded; Save does not resend; Reload recovers (finding 4)", async () => {
    const deck = await firstDeck();
    const g = gatedGet();
    const decksUpdate = vi.fn(commands.decksUpdate);
    renderThemed(
      <DeckDescription deckId={deck.id} api={{ ...commands, decksGet: g.decksGet, decksUpdate }} />,
    );
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    await userEvent.type(box, "hello");
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await g.release(deck.id, true);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Saved, but the description couldn’t be reloaded.",
    );
    expect(box).toHaveValue("hello");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(decksUpdate).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("textbox", { name: "Deck description" })).toBe(box);
    expect(box).toHaveValue("hello");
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

// AW-WORK-a3: the deck extras in the new type and surfaces (DESIGN_SYSTEM §2.2, §3, §5.11).
const OLD_TOKEN =
  /(^|\s)(text-(body|callout|footnote|headline|subheadline|title-[123]|large-title)|shadow-raised)(\s|$)/;

function oldTokens(root: ParentNode): string[] {
  return [...root.querySelectorAll("[class]")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TOKEN.test(c));
}

describe("new look (AW-WORK-a3)", () => {
  it("DeckDescription: no old token; header tile-title, editor reading, hint fine", async () => {
    const deck = await firstDeck();
    renderThemed(
      <DeckDescription
        deckId={deck.id}
        api={{ ...commands, decksUpdate: () => Promise.resolve({ status: "error", error: ERR }) }}
      />,
    );
    const box = await screen.findByRole("textbox", { name: "Deck description" });
    expect(screen.getByRole("heading", { level: 2 })).toHaveClass("text-tile-title");
    expect(box).toHaveClass("text-reading");
    const hint = document.getElementById(box.getAttribute("aria-describedby") ?? "");
    expect(hint).toHaveClass("text-fine");
    await userEvent.type(box, "x");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveClass("text-ui");
    expect(oldTokens(document.body)).toEqual([]);
  });
});
