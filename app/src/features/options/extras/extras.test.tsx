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
        api={{ exportApkg, jobsNewId: commands.jobsNewId }}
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

  it("every export runs under the id the core issued, in order (T7)", async () => {
    const deck = await firstDeck();
    const exportApkg = vi.fn(commands.exportApkg);
    const jobsNewId = vi.fn(commands.jobsNewId);
    renderThemed(
      <ExportDeckDialog
        deck={deck}
        open
        onOpenChange={() => undefined}
        api={{ exportApkg, jobsNewId }}
      />,
    );
    await userEvent.type(screen.getByRole("textbox", { name: /Save to/ }), "/tmp/deck");
    for (let i = 0; i < 2; i++) {
      await userEvent.click(screen.getByRole("button", { name: "Export" }));
      await waitFor(() => {
        expect(exportApkg).toHaveBeenCalledTimes(i + 1);
      });
    }
    const issued = await Promise.all(
      jobsNewId.mock.results.map((r) => r.value as ReturnType<typeof commands.jobsNewId>),
    );
    const sent = exportApkg.mock.calls.map((c) => c[2]);
    expect(sent).toEqual(issued.map((r) => (r.status === "ok" ? r.data : -1)));
    expect(sent[0]).toBeGreaterThanOrEqual(2 ** 20);
    expect(sent[1]).toBeGreaterThan(sent[0] ?? Infinity);
    expect("nextJobId" in (await import("./logic"))).toBe(false);
  });

  it("Enter twice starts one export (T7)", async () => {
    const deck = await firstDeck();
    let release: () => void = () => undefined;
    const exportApkg = vi.fn<typeof commands.exportApkg>(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ status: "ok", data: 3 });
          };
        }),
    );
    renderThemed(
      <ExportDeckDialog
        deck={deck}
        open
        onOpenChange={() => undefined}
        api={{ exportApkg, jobsNewId: commands.jobsNewId }}
      />,
    );
    const box = screen.getByRole("textbox", { name: /Save to/ });
    await userEvent.type(box, "/tmp/deck{Enter}{Enter}");
    await waitFor(() => {
      expect(exportApkg).toHaveBeenCalledTimes(1);
    });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(exportApkg).toHaveBeenCalledTimes(1);
  });

  it("a failed id request is shown as an error and nothing is exported (T3)", async () => {
    const deck = await firstDeck();
    const exportApkg = vi.fn(commands.exportApkg);
    renderThemed(
      <ExportDeckDialog
        deck={deck}
        open
        onOpenChange={() => undefined}
        api={{ exportApkg, jobsNewId: () => Promise.resolve({ status: "error", error: ERR }) }}
      />,
    );
    await userEvent.type(screen.getByRole("textbox", { name: /Save to/ }), "/tmp/deck");
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(exportApkg).not.toHaveBeenCalled();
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

  it("ExportDeckDialog: no old token; the options sit in one tile on the dialog", async () => {
    const deck = await firstDeck();
    renderThemed(
      <ExportDeckDialog
        deck={deck}
        open
        onOpenChange={() => undefined}
        api={{
          exportApkg: () => Promise.resolve({ status: "error", error: ERR }),
          jobsNewId: commands.jobsNewId,
        }}
      />,
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("alert")).toHaveClass("text-ui");
    const boxes = screen.getAllByRole("checkbox");
    const tile = boxes[0]?.closest("[data-tile]");
    expect(tile).not.toBeNull();
    expect(tile).toHaveClass("bg-fill-3");
    for (const b of boxes) expect(tile).toContainElement(b);
    expect(dialog.querySelectorAll("[data-tile] [data-tile]")).toHaveLength(0);
    await userEvent.type(screen.getByRole("textbox", { name: /Save to/ }), "/tmp/deck");
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/./);
    expect(oldTokens(document.body)).toEqual([]);
    // One primary pill: Export.
    expect(dialog.querySelectorAll("button.bg-accent")).toHaveLength(1);
  });

  it("DeckActionsMenu: no old token in the menu", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckActionsMenu deck={deck} api={commands} />);
    await userEvent.click(screen.getByRole("button", { name: "Deck actions" }));
    await screen.findByRole("menuitem", { name: "Statistics" });
    expect(oldTokens(document.body)).toEqual([]);
  });
});
