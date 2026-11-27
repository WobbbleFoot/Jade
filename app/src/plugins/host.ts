/**
 * The plugin host registry and the hook points the UI calls (P14.01b, docs/PLUGINS.md).
 *
 * `PluginRuntime` (features/plugins) registers one `PluginSession` per running plugin. The
 * reviewer, editor and deck list call the small functions at the bottom of this file; they
 * never throw, never block longer than the hook timeout (2 s), and never let a plugin change
 * what the user does:
 *   - reviewer hooks are observe-only (A-P11.04: no grading capability; return values ignored);
 *   - toolbar buttons / menu items are plain `{id, label}` data the host renders itself;
 *   - card-frame CSS/JS is handed out as strings for the card frame to apply *inside* its
 *     sandbox; it is never evaluated in the app DOM.
 */
import type { ContributionSink, UiItem } from "./handlers";
import type { PluginSession } from "./session";

export interface ToolbarButton extends UiItem {
  pluginId: string;
}
export type DeckMenuItem = ToolbarButton;

export interface CardFrameInjections {
  css: string[];
  js: string[];
}

interface Entry {
  name: string;
  session: PluginSession;
  toolbar: UiItem[];
  deck: UiItem[];
  css: string;
  js: string;
}

type Listener = () => void;

export class PluginHost {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<Listener>();
  private version = 0;

  /** Registers a running plugin; returns the sink its `ui.*` / `cardFrame.*` handlers write to. */
  register(pluginId: string, name: string, session: PluginSession): ContributionSink {
    this.entries.set(pluginId, { name, session, toolbar: [], deck: [], css: "", js: "" });
    this.changed();
    return this.sinkFor(pluginId, session);
  }

  /**
   * A sink that writes to `pluginId`'s entry while it is registered (and to `session`'s entry
   * only, if given). Once the plugin is unregistered it silently does nothing, so a late call
   * can never resurrect contributions.
   */
  sinkFor(pluginId: string, session?: PluginSession): ContributionSink {
    const update = (apply: (e: Entry) => void) => {
      const e = this.entries.get(pluginId);
      if (!e || (session && e.session !== session)) return;
      apply(e);
      this.changed();
    };
    return {
      setToolbarButtons: (items) => {
        update((e) => (e.toolbar = [...items]));
      },
      setDeckMenuItems: (items) => {
        update((e) => (e.deck = [...items]));
      },
      setCardCss: (css) => {
        update((e) => (e.css = css));
      },
      setCardJs: (js) => {
        update((e) => (e.js = js));
      },
    };
  }

  /** Removes the plugin and every contribution it made. */
  unregister(pluginId: string, session?: PluginSession): void {
    const e = this.entries.get(pluginId);
    if (!e || (session && e.session !== session)) return;
    this.entries.delete(pluginId);
    this.changed();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Changes on every registration / contribution change (for `useSyncExternalStore`). */
  getVersion = (): number => this.version;

  toolbarButtons(): ToolbarButton[] {
    return [...this.entries].flatMap(([pluginId, e]) =>
      e.toolbar.map((b) => ({ pluginId, id: b.id, label: b.label })),
    );
  }

  deckMenuItems(): DeckMenuItem[] {
    return [...this.entries].flatMap(([pluginId, e]) =>
      e.deck.map((b) => ({ pluginId, id: b.id, label: b.label })),
    );
  }

  cardFrameInjections(): CardFrameInjections {
    const all = [...this.entries.values()];
    return {
      css: all.map((e) => e.css).filter((s) => s !== ""),
      js: all.map((e) => e.js).filter((s) => s !== ""),
    };
  }

  /** Runs `hook` in every plugin that registered it; resolves when all finished or timed out. */
  async dispatchAll(
    hook: Parameters<PluginSession["dispatch"]>[0],
    payload: unknown,
  ): Promise<void> {
    await Promise.allSettled(
      [...this.entries.values()].map((e) => e.session.dispatch(hook, payload)),
    );
  }

  /** Delivers a click to the plugin that owns the button/item (and only if it still exists). */
  async click(
    kind: "toolbar" | "deck",
    pluginId: string,
    itemId: string,
    context: Record<string, number | string | undefined>,
  ): Promise<void> {
    const e = this.entries.get(pluginId);
    const list = kind === "toolbar" ? e?.toolbar : e?.deck;
    if (!e || !list?.some((i) => i.id === itemId)) return;
    await e.session.dispatch(kind === "toolbar" ? "editor.toolbarClick" : "deckList.menuClick", {
      itemId,
      ...context,
    });
  }

  private changed(): void {
    this.version += 1;
    for (const l of [...this.listeners]) l();
  }
}

/** The app-wide host. */
export const pluginHost = new PluginHost();

// ---------------------------------------------------------------------------------------------
// Hook points for the UI owners. Call these; do not reach into the host.
// ---------------------------------------------------------------------------------------------

/** Reviewer: the question side was shown. Payload is ids only; plugins fetch more via `card.get`. */
export function reviewerDidShowQuestion(cardId: number): Promise<void> {
  return pluginHost.dispatchAll("reviewer.didShowQuestion", { cardId });
}

/** Reviewer: the answer side was shown. */
export function reviewerDidShowAnswer(cardId: number): Promise<void> {
  return pluginHost.dispatchAll("reviewer.didShowAnswer", { cardId });
}

/**
 * Reviewer: the user chose `ease` (1-4). Observe-only: it cannot veto or change the grade, so
 * callers should fire it and not await it before answering.
 */
export function reviewerWillAnswer(cardId: number, ease: 1 | 2 | 3 | 4): Promise<void> {
  return pluginHost.dispatchAll("reviewer.willAnswer", { cardId, ease });
}

/** Editor: plugin toolbar buttons to render (host-styled). */
export const editorToolbarButtons = (): ToolbarButton[] => pluginHost.toolbarButtons();
/** Editor: the user clicked a plugin button while editing `noteId`. */
export const editorToolbarClick = (b: ToolbarButton, noteId: number | undefined): Promise<void> =>
  pluginHost.click("toolbar", b.pluginId, b.id, { noteId });

/** Deck list: plugin menu items to add to the deck "more" menu. */
export const deckListMenuItems = (): DeckMenuItem[] => pluginHost.deckMenuItems();
/** Deck list: the user picked a plugin item for `deckId`. */
export const deckListMenuClick = (item: DeckMenuItem, deckId: number): Promise<void> =>
  pluginHost.click("deck", item.pluginId, item.id, { deckId });

/** Card frame: CSS/JS to apply inside the card sandbox (never in the app DOM). */
export const cardFrameInjections = (): CardFrameInjections => pluginHost.cardFrameInjections();

/** Re-render subscription for UI that shows contributions. */
export const subscribeToPlugins = (l: () => void): (() => void) => pluginHost.subscribe(l);
export const pluginsVersion = (): number => pluginHost.getVersion();
