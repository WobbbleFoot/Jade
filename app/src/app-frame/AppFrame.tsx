/**
 * The main window's frame (DESIGN_SYSTEM §4, §6): a collapsible, resizable sidebar (⌘⌃S,
 * 180–320 px, remembered), a toolbar (back/forward, title, search, Add, and Sync in a build that
 * ships sync), the current screen, the ⌘K command palette and the toast viewport.
 *
 * Every entry point (native menu, keyboard, palette, toolbar, Windows ••• menu) is a `MenuAction`
 * on the platform command bus; the frame registers the window-scope handlers (navigation, sidebar,
 * palette, studyNow/openStats routing). Title bar per platform (§6): under the macOS overlay title bar the sidebar
 * starts below the traffic lights and the toolbar drags the window; Windows gets the in-window
 * ••• menu; Linux uses its native decorations and menu bar.
 */
import {
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "../design/primitives/IconButton";
import { preload, useLazyModule } from "../design/primitives/lazy-popup";
import { Menu, MenuItem, MenuSeparator, Submenu } from "../design/primitives/Menu";
import { PageTint } from "../design/primitives/PageTint";
import { Sidebar, SidebarButton, type TreeNode } from "../design/primitives/Sidebar";
import {
  type FoldState,
  SplitView,
  type SplitViewStorage,
  foldState,
} from "../design/primitives/SplitView";
import { ToastViewport, toast } from "../design/primitives/Toast";
import { Toolbar, type ToolbarAction } from "../design/primitives/Toolbar";
import { cx } from "../design/primitives/cx";
import { useOptionalAppearance } from "../design/theme/ThemeProvider";
import { detectPlatform, isTauriRuntime, type Platform } from "../design/theme";
import { commands, type MenuAction, type NoteId } from "../ipc/bindings";
import { useCollectionEpoch } from "../ipc/collection-epoch";
import { call } from "../ipc/queries";
import { NARROW_QUERY } from "../design/breakpoints";
import type { ImportLink } from "../platform/deeplinks";
import { leaving, wouldLose } from "../platform/leave";
import { useNarrowWindow } from "./useNarrowWindow";
import {
  MENU_ACTIONS,
  actionShortcut,
  actionTitle,
  dialogName,
  featureEnabled,
  modalOpen,
  openWindow,
  shortcutToString,
} from "../platform";
import menuTable from "../platform/actions.json";
import { commandPalette } from "./palette-chunk";
import { armTypeAhead, disarmTypeAhead } from "./type-ahead";
import { DEFAULT_MOUNTS, type FrameMounts, HeadlessMounts, SyncMount } from "./FrameMounts";
import {
  type NavigationState,
  type Route,
  type ScreenId,
  back,
  canGoBack,
  canGoForward,
  currentRoute,
  entryKey,
  forward,
  initialNavigation,
  MAX_HISTORY,
  navigate,
  reopened,
  replace,
  routeKey,
  sameRoute,
} from "./navigation";
import { followHeading } from "./follow-heading";
import { type ScreenDirection, cancelScreenChange, changeScreen } from "./screen-transition";
import { expectScreenReady } from "./ScreenReady";
import type { PaletteItem, RecentsStorage } from "./palette-model";
import {
  DEFAULT_OVERLAYS,
  DEFAULT_SCREENS,
  type OverlayId,
  type OverlayRegistry,
  SCREEN_ICONS,
  Screen,
  type ScreenRegistry,
  preloadScreen,
  screenKind,
} from "./screens";
import { installPreloadIntent } from "./preload-intent";
import { createScrollMemory, type ScrollSeen } from "./scroll-memory";
import { useScrolledUnder } from "./useScrolledUnder";
import { readCurrentDeck } from "./current-deck";
import { deckSearch } from "../features/deck/model";
import { useAppSettings } from "../features/settings/AppSettings";
import { markStartup } from "./startup-marks";
import { STRINGS } from "./strings";
import { useActionHandlers, useCommandBus } from "./useActionHandlers";
import { useCollectionUndoFallback } from "./undo-fallback";
import { announceUnavailable, sentenceName } from "./unavailable";
import { useUndoMenuLabels } from "./undo-menu-store";
import { type MenuEntry, windowsMenu } from "./windows-menu";

/** Sidebar geometry (§4): 180–320 px. */
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 320;
export const SIDEBAR_DEFAULT = 220;
/**
 * Room for the macOS traffic lights over the toolbar wherever the sidebar is folded, by the same
 * rule as the sidebar's own fold (SplitView `fold`), so the two change in the same layout.
 */
const TITLE_BAR_PAD: Readonly<Record<FoldState, string>> = {
  none: "ps-16",
  wide: "max-fold:ps-16",
  narrow: "fold:ps-16",
  both: "",
};

export const SIDEBAR_COLLAPSED_KEY = "athena.frame.sidebarCollapsed";
/** The value of Settings › "Show sidebar" this device last acted on (see `AppFrame`). */
export const SIDEBAR_SETTING_KEY = "athena.frame.sidebarSetting";

type SidebarScreen = "today" | "decks" | "browse" | "stats" | "insights";
const SIDEBAR_SCREENS: readonly SidebarScreen[] = ["today", "decks", "browse", "stats", "insights"];

/** Navigation shortcuts shown in the palette for the screens that have one. */
const SCREEN_ACTIONS: Partial<Record<ScreenId, MenuAction>> = {
  today: "goToday",
  decks: "goDecks",
};

/** The action that opens each sheet: its title names the sheet. */
const OVERLAY_ACTIONS: Readonly<Record<OverlayId, MenuAction>> = {
  import: "import",
  export: "export",
  cardInfo: "openCardInfo",
  newFilteredDeck: "newFilteredDeck",
  filteredDeckOptions: "openDeckOptions",
  customStudy: "customStudy",
};

/** A sheet's name in a sentence: its action's title, as `sentenceName` gives it. */
export const overlayName = (id: OverlayId) => sentenceName(actionTitle(OVERLAY_ACTIONS[id]));

/** Search synonyms for the screens (never shown). */
const SCREEN_KEYWORDS: Partial<Record<ScreenId, readonly string[]>> = {
  today: ["home", "study", "due"],
  stats: ["statistics", "charts", "graphs"],
  insights: ["statistics", "progress", "retention", "forecast", "heatmap"],
};

/**
 * Actions the palette leaves out: itself, Find (opens it), screens it lists as Go To, and the
 * Browse window (listed as "Open Browse in New Window", so the generic entry would repeat its
 * key). About is the native menu's: it opens its own window, there is no in-app page (A-Q8).
 */
const PALETTE_HIDDEN = new Set<MenuAction>([
  "commandPalette",
  "find",
  "goToday",
  "goDecks",
  "openStats",
  "openBrowse",
  "openBrowseWindow",
  "about",
]);

export type FrameStorage = SplitViewStorage & RecentsStorage;

export interface AppFrameProps {
  /** Platform override (default: the ThemeProvider's, else detected). */
  platform?: Platform | undefined;
  /** Running inside Tauri (default: detected). Decides the macOS overlay title bar. */
  tauri?: boolean | undefined;
  /** Persistence for the sidebar and palette recents (default localStorage). */
  storage?: FrameStorage | null | undefined;
  initialRoute?: Route | undefined;
  /** Screen components (tests, gallery). Default: the feature modules in the tree. */
  screens?: ScreenRegistry | undefined;
  /** Sheets for import, export and card info (tests, gallery). Default: the modules in the tree. */
  overlays?: OverlayRegistry | undefined;
  /** Shows the Insights screens (default: the saved Settings switch, off until it is on). Off hides the sidebar entry, the palette entry and the route. */
  insightsEnabled?: boolean | undefined;
  /** Welcome flow, plugin runtime, Profiles/Backups sheet, sync button. Default: all real, unless `screens` is given or `tauri` is false (tests, gallery). */
  mounts?: FrameMounts | undefined;
}

function readCollapsed(storage: FrameStorage | null): boolean {
  try {
    return storage?.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function readItem(storage: FrameStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function defaultStorage(): FrameStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** How many history entries keep their scroll position (the navigation stack's own cap). */
const SCROLL_ENTRIES = MAX_HISTORY;

/** The frame-time probe and the degrade ladder (§2.5), once loaded: lazily, at the first screen change. */
let motion: typeof import("../design/frame-probe") | undefined;
/** The device's motion level; full (3), and the change untimed, until the probe has loaded. */
function motionLevel(): number {
  if (!motion)
    import("../design/frame-probe").then(
      (m) => (motion = m),
      () => undefined,
    );
  return motion?.ladder.level ?? 3;
}

/** The screen a route shows: a route to Insights while it is switched off shows Today. */
function shownRoute(route: Route, insightsEnabled: boolean): Route {
  return route.screen === "insights" && !insightsEnabled ? { screen: "today" } : route;
}

/** Keys typed right after the shortcut wait for the palette instead of going to the page. */
function armPaletteTypeAhead(): void {
  // Already open (or fading out): the shortcut closes it, nothing is typed ahead.
  if (!document.querySelector("[data-command-palette]")) armTypeAhead();
}

export function AppFrame({
  platform,
  tauri,
  storage,
  initialRoute,
  screens,
  overlays,
  mounts,
  insightsEnabled: insightsEnabledProp,
}: AppFrameProps) {
  // An explicit `tauri={false}` (tests, the gallery) means no native-backed hosts either.
  const frameMounts = mounts ?? (screens || tauri === false ? {} : DEFAULT_MOUNTS);
  const screenRegistry = screens ?? DEFAULT_SCREENS;
  const overlayRegistry = overlays ?? (screens ? {} : DEFAULT_OVERLAYS);
  const [overlay, setOverlayState] = useState<OverlayId | null>(null);
  /**
   * The sheet on show as of the last `setOverlay`, before React renders it: an action handler is
   * swapped in a passive effect, so its `overlay` can be a frame old (custom study's press).
   */
  const overlayNow = useRef(overlay);
  const setOverlay = (next: OverlayId | null) => {
    overlayNow.current = next;
    setOverlayState(next);
  };
  /** `setOverlay` for an action: a sheet it takes the place of asks first if something is unsaved. */
  const replaceOverlay = (next: OverlayId, before?: () => void) => {
    const go = () => {
      before?.();
      setOverlay(next);
    };
    if (overlayNow.current === null) go();
    else leaving(go);
  };
  /** What the Import sheet was opened at from outside; `importTaken`: it can't take another. */
  const [importLink, setImportLink] = useState<ImportLink | null>(null);
  const importTaken = useRef(false);
  /** Import at `link` (DEEPLINK-WIRE): an open sheet with no file yet takes it, nothing else gives way. */
  const openImportAt = (link: ImportLink): boolean => {
    const onShow = overlayNow.current === "import";
    if (onShow ? importTaken.current : inTheWay() !== null) return false;
    importTaken.current = true;
    setImportLink(link);
    if (!onShow) {
      setPaletteOpen(false);
      setOverlay("import");
    }
    return true;
  };
  /** The card the Card Info sheet was opened on (from Insights), if any. */
  const [cardInfoId, setCardInfoId] = useState<number | undefined>(undefined);
  /** The notes the Export sheet was opened on (Browse's Export Selection), if any. */
  const [exportNotes, setExportNotes] = useState<NoteId[] | undefined>(undefined);
  /** The filtered deck Deck Options was opened on (OPTIONS-WINDOW-a). */
  const [filteredDeckId, setFilteredDeckId] = useState<number | undefined>(undefined);
  /** Counts Custom Study's raises of today's limits, for Study's end screen. */
  const [limitsRaised, setLimitsRaised] = useState(0);
  const bus = useCommandBus();
  const appearance = useOptionalAppearance();
  const os = platform ?? appearance?.resolved.platform ?? detectPlatform();
  const overlayTitleBar = (tauri ?? isTauriRuntime()) && os === "mac";
  const titleId = useId();

  const [store] = useState(() => (storage === undefined ? defaultStorage() : storage));
  const [nav, setNav] = useState<NavigationState>(() => initialNavigation(initialRoute));
  const [savedCollapsed, setCollapsed] = useState(() => readCollapsed(store));
  // Narrow window: the sidebar folds away and each time the window narrows it starts closed;
  // widening again brings back the saved state.
  const narrow = useNarrowWindow();
  const [narrowOpen, setNarrowOpen] = useState(false);
  const [wasNarrow, setWasNarrow] = useState(narrow);
  if (wasNarrow !== narrow) {
    setWasNarrow(narrow);
    setNarrowOpen(false);
  }

  // Settings › General, read back from the collection (`useAppSettings`).
  const settings = useAppSettings();
  const insightsEnabled = insightsEnabledProp ?? settings.insightsEnabled === true;

  // "Show sidebar". The sidebar has two controls: this setting, which lives in the collection, and
  // the toolbar toggle (⌘⌃S), which is remembered on this device. The most recent of the two wins:
  // the setting is applied when its value is new to this device (changed in Settings just now,
  // changed on another device, or never seen), and otherwise the sidebar stays as the user left it.
  const showSidebar = String(settings.ui.showSidebar);
  const [sidebarSetting, setSidebarSetting] = useState(() => readItem(store, SIDEBAR_SETTING_KEY));
  if (settings.loaded && sidebarSetting !== showSidebar) {
    // A default that was never seen says nothing new: keep what this device remembers.
    const news = sidebarSetting !== null || !settings.ui.showSidebar;
    setSidebarSetting(showSidebar);
    if (news) setCollapsed(!settings.ui.showSidebar);
  }
  useEffect(() => {
    if (sidebarSetting === null) return;
    try {
      store?.setItem(SIDEBAR_SETTING_KEY, sidebarSetting);
      store?.setItem(SIDEBAR_COLLAPSED_KEY, String(savedCollapsed));
    } catch {
      // Not remembered; the sidebar still follows the setting in this session.
    }
    // `collapsed` is written here only when the setting moved it; the toggle saves its own change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarSetting, store]);

  // "On launch, show": once, when the saved settings arrive, and only if the user has not gone
  // anywhere yet. Changing the setting later is for the next launch.
  const [launched, setLaunched] = useState(false);
  if (!launched && settings.loaded) {
    setLaunched(true);
    const untouched = initialRoute === undefined && nav.stack.length === 1;
    if (
      untouched &&
      settings.ui.startupView === "lastDeck" &&
      settings.lastDeckId !== null &&
      screenRegistry.deck
    ) {
      setNav(initialNavigation({ screen: "deck", param: String(settings.lastDeckId) }));
    }
  }
  useEffect(() => {
    markStartup("frame");
  }, []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Type-ahead ends with the palette: closed before its input had focus (a link, the shortcut
  // again), it would go on swallowing Escape and typed keys until its 5 s give-up.
  useLayoutEffect(() => (paletteOpen ? disarmTypeAhead : undefined), [paletteOpen]);
  // The palette's code loads after first paint (SIZE-2); asking for it earlier loads it at once.
  const palette = useLazyModule(commandPalette);
  const route = shownRoute(currentRoute(nav), insightsEnabled);
  // Focus layout (§5.3, AW-REF-c1): Study folds the sidebar away. The toggle opens it for this
  // visit only (`studyPeek`); nothing about Study is saved, so leaving it brings back the sidebar
  // as the user had it. Settings › Study › "Focus mode while studying" (STUDY-CARD-RESTYLE R3)
  // turns it off: then Study is laid out like any other screen. A change applies at once.
  const studying = route.screen === "study";
  const focused = studying && settings.ui.studyFocus;
  const [studyPeek, setStudyPeek] = useState(false);
  const [wasFocused, setWasFocused] = useState(focused);
  if (wasFocused !== focused) {
    setWasFocused(focused);
    setStudyPeek(false);
  }
  const wideCollapsed = focused ? !studyPeek : savedCollapsed;
  // The deck Study reports it is studying (`onStudyDeck`; null: the whole collection, none known,
  // or Study gone). Custom study from Study uses only this.
  const [studyDeck, setStudyDeck] = useState<number | null>(null);
  /** Study's latest read of its deck: custom study waits for it, so an early shortcut can't toast. */
  const studyDeckRead = useRef<Promise<number | null>>(Promise.resolve(null));
  const reportStudyDeck = useCallback((read: Promise<number | null>) => {
    studyDeckRead.current = read;
    void read.then((deck) => {
      if (studyDeckRead.current === read) setStudyDeck(deck);
    });
  }, []);
  const routeDeck = route.screen === "deck" && route.param ? Number(route.param) : undefined;
  const customStudyDeck = routeDeck ?? (studying ? (studyDeck ?? undefined) : undefined);
  const collapsed = narrow ? !narrowOpen : wideCollapsed;
  // Where the sidebar shows is the stylesheet's call at the `fold` breakpoint (SIDEBAR-FOLD): the
  // wide choice above it, the peek below it. `narrow` arrives one change event after the first
  // layout at a new width; the stylesheet needs no event, so the fold and the resize are one layout.
  const fold = { showWide: !wideCollapsed, showNarrow: narrowOpen };
  const sidebarScreens = SIDEBAR_SCREENS.filter((id) => id !== "insights" || insightsEnabled);

  // Every route change after launch is a screen change (DESIGN_SYSTEM §2.5): the old screen holds
  // while the new one's code loads, then one view transition swaps them (`screen-transition.ts`).
  const navNow = useRef(nav);
  const mainRef = useRef<HTMLElement>(null);
  /** Each history entry's scroll position, by `entryKey`, kept for the last `SCROLL_ENTRIES`. */
  const [scrollMemory] = useState(() => createScrollMemory(SCROLL_ENTRIES));
  /**
   * The screen in `<main>` (its `routeKey`, set once React has rendered it). Without the View
   * Transitions API a commit isn't rendered at once, so two navigations in one tick find the DOM
   * still on the screen before both.
   */
  const rendered = useRef(routeKey(route));
  useLayoutEffect(() => {
    navNow.current = nav;
    rendered.current = routeKey(route);
  });
  /** The last screen change's wait for its heading (`followHeading`), if any. */
  const stopFollow = useRef<(() => void) | null>(null);
  /** The state the screen change in progress commits, until it does (null: none waiting). */
  const pending = useRef<NavigationState | null>(null);
  /**
   * The screen that change shows, for the sidebar: its selection moves at the click, so choosing
   * the screen on show is a selection again (and cancels the change). The title waits for the swap.
   */
  const [waitingFor, setWaitingFor] = useState<Route | null>(null);
  // Unmounted: a change still waiting never commits, and nothing goes on restoring or focusing.
  useEffect(
    () => () => {
      cancelScreenChange();
      stopFollow.current?.();
      scrollMemory.cancel();
    },
    [scrollMemory],
  );
  /** A same-route move to another entry is waiting for its render to settle (scroll, focus). */
  const settleEntry = useRef(false);
  /** Moves started so far: a navigation that waits on a read gives way to one pressed after it. */
  const moves = useRef(0);
  useEffect(() => {
    if (!settleEntry.current) return;
    settleEntry.current = false;
    const page = mainRef.current;
    if (!page) return;
    // As a screen change's `after`: the entry's own scroll (a new one at the top), then focus.
    scrollMemory.restore(entryKey(navNow.current), page);
    stopFollow.current?.();
    stopFollow.current = followHeading(page);
  }, [nav, scrollMemory]);
  // A profile switch or a restore (FRESH-SCREENS b). The state changes while rendering, so no
  // screen of the closed collection is ever mounted on the new one (a deck page makes its deck
  // current as it opens). It never goes through `move`: nothing here can be kept, so nothing asks.
  const epoch = useCollectionEpoch();
  const [seenEpoch, setSeenEpoch] = useState(epoch);
  if (seenEpoch !== epoch) {
    setSeenEpoch(epoch);
    setNav(reopened);
    setWaitingFor(null);
    setPaletteOpen(false);
    setCardInfoId(undefined);
    // Import stays: a restore runs in it, and its result is still to come.
    if (overlay !== "import") setOverlayState(null);
  }
  const settledEpoch = useRef(epoch);
  useLayoutEffect(() => {
    if (settledEpoch.current === epoch) return;
    settledEpoch.current = epoch;
    if (overlayNow.current !== "import") overlayNow.current = null;
    // A change still waiting, or a Study start reading its deck, never lands.
    moves.current += 1;
    cancelScreenChange();
    pending.current = null;
    settleEntry.current = true;
  }, [epoch]);
  const move = (
    update: (state: NavigationState) => NavigationState,
    direction: ScreenDirection,
  ) => {
    const shown = (state: NavigationState) => shownRoute(currentRoute(state), insightsEnabled);
    const onShow = shown(navNow.current);
    // A screen with unsaved work asks before it goes; the move starts anew if it may.
    if (wouldLose() && !sameRoute(shown(update(pending.current ?? navNow.current)), onShow)) {
      leaving(() => {
        move(update, direction);
      });
      return;
    }
    moves.current += 1;
    // A change still waiting to commit (in the hold, or its transition not yet swapped) gives way:
    // this one starts from the state that change would commit, so two Backs go two steps back, and
    // commits its own state whole. The history is the same as if each change had finished.
    const next = update(pending.current ?? navNow.current);
    const target = shown(next);
    // A navigation that leads to the screen on show (choosing it again, or Forward then Back)
    // changes no screen and cancels a change still waiting (Today, while one to Decks waits for its
    // code); the cancel runs the `after` the screen on show may still be owed (`changeScreen`),
    // so it comes first, while `navNow` is still the entry on show.
    if (sameRoute(target, onShow)) {
      // A screen that mounts anew on the same route (a replaced Study entry: Study is keyed on its
      // entry) settles like a screen change once rendered. One that stays (the screen on show
      // chosen again: `go` keeps its entry) changes nothing, as before.
      const newEntry = screenKey(next, target) !== screenKey(navNow.current, onShow);
      if (pending.current !== null) cancelScreenChange();
      if (newEntry && rendered.current === routeKey(onShow))
        scrollMemory.save(entryKey(navNow.current), mainRef.current);
      // A navigation before React renders this state starts from it.
      navNow.current = next;
      pending.current = null;
      // Kept until the render settles it: a later move in the same tick that stays doesn't undo it.
      settleEntry.current ||= newEntry;
      setWaitingFor(null);
      setNav(next);
      return;
    }
    pending.current = next;
    setWaitingFor(target);
    // The probe as this change starts: the first change after launch loads it and stays untimed,
    // even if it is in by the time the transition's update runs (§2.5).
    const probe = motion;
    let seen: ScrollSeen | null = null;
    void changeScreen({
      direction,
      kind: screenKind(target.screen),
      level: motionLevel,
      measure: () => probe?.probeScreen(onShow.screen, target.screen),
      // Test registries bring their own components; only the app's screens have code to fetch.
      prepare: screens === undefined ? () => preloadScreen(target.screen) : undefined,
      // The screen that will show (Today for an Insights visit while it is off): it reports ready.
      ready: (ended) => expectScreenReady(routeKey(target), ended),
      leave: () => {
        seen = scrollMemory.look(mainRef.current);
      },
      commit: () => {
        // The new screen goes in: the old one's wait for its heading ends. (A change that never
        // commits leaves it running: the screen on show stays.)
        stopFollow.current?.();
        stopFollow.current = null;
        // Saved only from the entry's own screen: an entry whose screen never showed has no
        // position (the DOM is still the screen before it).
        if (rendered.current === routeKey(shown(navNow.current)))
          scrollMemory.save(entryKey(navNow.current), mainRef.current, seen);
        // A navigation before React renders this state starts from it.
        navNow.current = next;
        pending.current = null;
        // A same-route entry not yet rendered is gone: this change's `after` settles the screen.
        settleEntry.current = false;
        // One render: the sidebar's selection and the screen arrive together.
        setWaitingFor(null);
        setNav(next);
      },
      // Runs once, for the screen on show: when its change is the latest, or when the changes
      // after it are cancelled (`changeScreen`).
      after: () => {
        const page = mainRef.current;
        if (!page) return;
        // A visit Back or Forward returns to comes back where it was left; a new one at the top.
        scrollMemory.restore(entryKey(navNow.current), page);
        // Focus with nowhere to be (it was on the old screen, now gone, or nowhere) goes to the
        // new screen's heading, now or when it comes (code or data still loading); focus anywhere
        // else (the sidebar, the toolbar, a field in the new screen) stays (§4).
        stopFollow.current?.();
        stopFollow.current = followHeading(page);
      },
    });
  };
  const go = (screen: ScreenId, param?: string) => {
    if (screen === "insights" && !insightsEnabled) return;
    const to = { screen, param };
    // The entry on show chosen again while a change waits: that change and its entry go (`move`
    // cancels it), and the history and the screen stay as they are (Study isn't mounted anew). The
    // screen on show, as `move` sees it: an Insights entry while Insights is off is Today.
    move(
      (state) =>
        sameRoute(shownRoute(currentRoute(navNow.current), insightsEnabled), to)
          ? navNow.current
          : navigate(state, to),
      "forward",
    );
  };
  // Study opens on the deck the screen asked for (null: Study All), else the deck being looked at,
  // else the collection's current deck; its full name is the Reviewer's heading. A name that
  // cannot be read leaves the heading out. `replaceKey`: replace that Study entry, and only while
  // it is still the one on show (the user may have left it while the deck was read). Without it,
  // a move started while the deck was read wins: Study doesn't open over it (or cancel it).
  const study = (deckId?: number | null, replaceKey: number | null = null) => {
    const viewed = route.screen === "deck" && route.param ? Number(route.param) : null;
    const id = deckId !== undefined ? deckId : (viewed ?? settings.lastDeckId);
    const atPress = moves.current;
    if (id === null) openStudy(undefined, replaceKey);
    else
      void deckName(id).then((name) => {
        if (replaceKey === null && moves.current !== atPress) return;
        openStudy(name, replaceKey);
      });
  };
  /**
   * What a link from outside waits for (`DeepLinkRoutes`): a sheet asked for counts before it shows,
   * but not Custom Study once its deck is left (it shows nothing then).
   */
  const inTheWay = (): string | null => {
    const id = overlayNow.current;
    if (id !== null && (id !== "customStudy" || customStudyDeck !== undefined))
      return overlayName(id);
    return modalOpen() ? dialogName() : null;
  };
  /** A study link: from Study it is a new session in place of the one on show, on its deck. */
  const studyFromLink = (deckId: number | null) => {
    setPaletteOpen(false);
    study(deckId, studyOnShow());
  };
  /**
   * Opens Study on `param`; with `replaceKey`, in place of that entry while it is on show and no
   * change away from it waits (the user is leaving: neither entry is touched).
   */
  const openStudy = (param: string | undefined, replaceKey: number | null) => {
    if (replaceKey === null) go("study", param);
    else if (pending.current === null && entryKey(navNow.current) === replaceKey)
      move((state) => replace(state, { screen: "study", param }), "forward");
  };
  /** The Study entry on show with no change waiting, else null. */
  const studyOnShow = () =>
    pending.current === null && currentRoute(navNow.current).screen === "study"
      ? entryKey(navNow.current)
      : null;
  /** Studies core's current deck in place of the Study entry `studyEntry`. */
  const restudy = (studyEntry: number) => {
    const studyParam = currentRoute(navNow.current).param;
    // An unreadable deck is never Study All (null): it, or its unreadable name, keeps Study's
    // own heading.
    void readCurrentDeck().then((id) => {
      if (id === null) openStudy(studyParam, studyEntry);
      else
        void deckName(id).then((name) => {
          openStudy(name === "" ? studyParam : name, studyEntry);
        });
    });
  };
  // The window's width as it is now, not as of the last change event: an action in the ~50 ms
  // after a resize across the fold must not save a peek as the wide window's choice.
  const narrowNow = () =>
    typeof window.matchMedia === "function" ? window.matchMedia(NARROW_QUERY).matches : narrow;
  const changeCollapsed = (next: boolean) => {
    // In a narrow window the sidebar is a temporary peek: the saved choice is for wide windows.
    if (narrowNow()) {
      setNarrowOpen(!next);
      return;
    }
    if (focused) {
      setStudyPeek(!next);
      return;
    }
    setCollapsed(next);
    try {
      store?.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
    } catch {
      // Not remembered; the sidebar still toggles.
    }
  };
  const shortcutOf = (action: MenuAction) => {
    const shortcut = actionShortcut(action, os);
    return shortcut ? shortcutToString(shortcut, os) : undefined;
  };
  /** Runs an action from a frame control; says so when nothing handles it yet. */
  const run = (action: MenuAction) => {
    if (!bus.dispatch(action, "program")) {
      announceUnavailable(action);
    }
  };

  // Edit › Undo / Redo on every screen; Study's own handler stays on top (UNDO-MENU-GLOBAL).
  useCollectionUndoFallback();
  useActionHandlers({
    goBack: () => {
      move(back, "back");
    },
    goForward: () => {
      move(forward, "forward");
    },
    goToday: () => {
      go("today");
    },
    goDecks: () => {
      go("decks");
    },
    openBrowse: () => {
      go("browse");
    },
    // Study and Statistics live in the main window (A-Q24); Browse also has its own window.
    studyNow: () => {
      study();
    },
    openStats: () => {
      go("stats");
    },
    toggleSidebar: () => {
      changeCollapsed(narrowNow() ? narrowOpen : !wideCollapsed);
    },
    commandPalette: () => {
      preload(commandPalette);
      armPaletteTypeAhead();
      setPaletteOpen((open) => !open);
    },
    // Screens that exist in this tree; a missing one leaves the action unhandled ("isn't available").
    ...(screenRegistry.notetypes && {
      openNoteTypes: () => {
        go("notetypes");
      },
    }),
    ...(screenRegistry.settings && {
      openSettings: () => {
        go("settings");
      },
    }),
    ...(overlayRegistry.import && {
      import: () => {
        if (overlayNow.current === "import") return; // on show already, maybe with a file
        replaceOverlay("import", () => {
          importTaken.current = false;
          setImportLink(null);
        });
      },
    }),
    ...(overlayRegistry.export && {
      export: () => {
        if (overlayNow.current === "export") return; // on show already, maybe on notes or running
        replaceOverlay("export", () => {
          setExportNotes(undefined);
        });
      },
    }),
    ...(overlayRegistry.newFilteredDeck && {
      newFilteredDeck: () => {
        replaceOverlay("newFilteredDeck");
      },
    }),
    // Deck Options is a window for a normal deck; a filtered deck has no such options but its own
    // sheet (the reference's `display_options_for_deck`, qt/aqt/deckoptions.py).
    ...(overlayRegistry.filteredDeckOptions && {
      openDeckOptions: () => {
        void filteredCurrentDeck()
          .then((deck) => {
            if (deck === null) return openWindow("deckOptions");
            if (overlayNow.current === "filteredDeckOptions") return;
            const open = inTheWay();
            if (open !== null) {
              toast.show({
                id: "unavailable-openDeckOptions",
                title: STRINGS.toast.closeFirst(open, overlayName("filteredDeckOptions")),
              });
              return;
            }
            setFilteredDeckId(deck);
            setOverlay("filteredDeckOptions");
          })
          .catch(() => {
            toast.show({
              id: "deck-options-failed",
              title: STRINGS.toast.deckOptionsFailed,
              kind: "error",
            });
          });
      },
    }),
    // Custom study applies to the open deck or the one being studied; elsewhere it says to open one.
    ...(overlayRegistry.customStudy && {
      customStudy: () => {
        const needsDeck = () => {
          toast.show({ id: "custom-study-needs-deck", title: STRINGS.toast.openDeckFirst });
        };
        if (routeDeck !== undefined) replaceOverlay("customStudy");
        else if (!studying) needsDeck();
        else {
          const read = studyDeckRead.current;
          const atPress = overlayNow.current;
          void read.then((deck) => {
            // Study changed (left, Keep going) while its read was pending: that read is not asked.
            if (studyDeckRead.current !== read) return;
            const open = overlayNow.current;
            if (deck === null) needsDeck();
            // A sheet opened while the read was pending (Card Info) stays.
            else if (open === null) setOverlay("customStudy");
            // One already open at the press (Import) stays too, but custom study says it didn't open.
            else if (open === atPress && open !== "customStudy")
              toast.show({
                id: "unavailable-customStudy",
                title: STRINGS.toast.closeFirst(overlayName(open), overlayName("customStudy")),
              });
          });
        }
      },
    }),
    ...(overlayRegistry.cardInfo && {
      openCardInfo: () => {
        replaceOverlay("cardInfo", () => {
          setCardInfoId(undefined);
        });
      },
    }),
    // Window-wide search opens the palette; screens with their own search (Browse) override it.
    find: () => {
      preload(commandPalette);
      armPaletteTypeAhead();
      setPaletteOpen(true);
    },
  });

  // The palette lists only handled actions; one registered while it is open (the sync button's
  // code loads after first paint, and ⌘K works from the moment the screen shows) joins the list.
  const watchPaletteItems = useCallback(
    (onChange: () => void) => bus.onHandlersChange(onChange),
    [bus],
  );
  const getPaletteItems = (): PaletteItem[] => [
    ...sidebarScreens.map((screen): PaletteItem => {
      const action = SCREEN_ACTIONS[screen];
      return {
        id: `go:${screen}`,
        title: STRINGS.screens[screen],
        group: "navigation",
        shortcut: action ? shortcutOf(action) : undefined,
        keywords: SCREEN_KEYWORDS[screen],
        run: () => {
          go(screen);
        },
      };
    }),
    ...(bus.handles("openBrowseWindow")
      ? [
          {
            id: "action:openBrowseWindow",
            title: STRINGS.palette.openBrowseWindow,
            group: "actions",
            keywords: ["detach", "window", "browser"],
            run: () => {
              bus.dispatch("openBrowseWindow", "palette");
            },
          } satisfies PaletteItem,
        ]
      : []),
    ...MENU_ACTIONS.filter((action) => !PALETTE_HIDDEN.has(action) && bus.handles(action)).map(
      (action): PaletteItem => ({
        id: `action:${action}`,
        title: actionTitle(action),
        group: "actions",
        shortcut: shortcutOf(action),
        run: () => {
          bus.dispatch(action, "palette");
        },
      }),
    ),
  ];

  // §2.5 Scroll: the toolbar's hairline and material appear once the screen scrolls beneath it.
  const scrolledUnder = useScrolledUnder(mainRef, routeKey(route));
  // §2.5 Hold, then swap: a screen's code loads on hover or focus of whatever leads to it. Test
  // registries bring their own components, so only the app's screens are preloaded.
  const frameRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = frameRef.current;
    if (screens !== undefined || !root) return;
    return installPreloadIntent(root, preloadScreen);
  }, [screens]);

  const nodes: TreeNode[] = sidebarScreens.map((screen) => ({
    id: screen,
    label: STRINGS.screens[screen],
    icon: SCREEN_ICONS[screen],
    screenIntent: screen,
  }));

  // §5.3 Focus layout: Study's toolbar is quiet. Back, Forward, Search and Add leave it (their
  // shortcuts and the palette still run them; End Session stands in for Back), the title is only
  // for `main`'s name, and the bar keeps its height so the card does not move.
  const toolbarActions: ToolbarAction[] = [
    ...(focused
      ? []
      : [
          {
            id: "find",
            label: STRINGS.toolbar.search,
            icon: <Search />,
            shortcut: shortcutOf("find"),
            onSelect: () => {
              run("find");
            },
          },
          {
            id: "add",
            label: STRINGS.toolbar.add,
            icon: <Plus />,
            shortcut: shortcutOf("openAdd"),
            onSelect: () => {
              run("openAdd");
            },
          },
        ]),
    // With the sync mount the real button (state-aware) sits in the toolbar's trailing slot; a
    // build without sync has neither (V1-HIDE-b).
    ...(frameMounts.sync || !featureEnabled("sync")
      ? []
      : [
          {
            id: "sync",
            label: STRINGS.toolbar.sync,
            icon: <RefreshCw />,
            shortcut: shortcutOf("sync"),
            onSelect: () => {
              run("sync");
            },
          } satisfies ToolbarAction,
        ]),
  ];

  const leading = (
    <div
      className={cx(
        "flex min-w-0 items-center gap-1",
        overlayTitleBar && TITLE_BAR_PAD[foldState(fold)],
      )}
    >
      {os === "win" && <WindowsMenu os={os} onRun={run} />}
      <IconButton
        label={STRINGS.toolbar.toggleSidebar}
        shortcut={shortcutOf("toggleSidebar")}
        pressed={!collapsed}
        onClick={() => {
          run("toggleSidebar");
        }}
      >
        <PanelLeft className="rtl:-scale-x-100" />
      </IconButton>
      {!focused && (
        <>
          <IconButton
            label={STRINGS.toolbar.back}
            shortcut={shortcutOf("goBack")}
            disabled={!canGoBack(nav)}
            onClick={() => {
              run("goBack");
            }}
          >
            <ChevronLeft className="rtl:-scale-x-100" />
          </IconButton>
          <IconButton
            label={STRINGS.toolbar.forward}
            shortcut={shortcutOf("goForward")}
            disabled={!canGoForward(nav)}
            onClick={() => {
              run("goForward");
            }}
          >
            <ChevronRight className="rtl:-scale-x-100" />
          </IconButton>
        </>
      )}
      <div
        id={titleId}
        className={focused ? "sr-only" : "ms-1 min-w-0 truncate text-ui font-semibold text-label"}
      >
        {STRINGS.screens[route.screen]}
      </div>
    </div>
  );

  /** The screen the sidebar marks: the one being opened, else the one showing. */
  const shownScreen = (waitingFor ?? route).screen;
  const sidebar = (
    // Only a vibrant (macOS) sidebar paints its own translucent fill. Elsewhere the sidebar is
    // the page colour (§2.1), which the frame already paints, so the tint runs under it unbroken.
    <div className={cx("flex h-full min-h-0 flex-col", os === "mac" && "bg-sidebar")}>
      {overlayTitleBar && <div data-tauri-drag-region="" className="h-12 shrink-0" />}
      <Sidebar
        label={STRINGS.sidebar.label}
        nodes={nodes}
        selectedId={sidebarScreens.includes(shownScreen as SidebarScreen) ? shownScreen : null}
        onSelect={(id) => {
          go(id as SidebarScreen);
          setNarrowOpen(false);
        }}
        className="min-h-0 flex-1"
      />
      {/* Pinned to the bottom (A-SIDEBAR-SETTINGS): the openSettings action, as ⌘, runs it. */}
      {screenRegistry.settings && (
        <SidebarButton
          label={STRINGS.screens.settings}
          icon={SCREEN_ICONS.settings}
          current={shownScreen === "settings"}
          screenIntent="settings"
          onClick={() => {
            run("openSettings");
            setNarrowOpen(false);
          }}
        />
      )}
    </div>
  );

  const main = (
    <div className="flex h-full min-w-0 flex-col">
      <Toolbar
        label={STRINGS.toolbar.label}
        overflowLabel={STRINGS.toolbar.overflow}
        leading={leading}
        actions={toolbarActions}
        trailing={
          frameMounts.sync && <SyncMount api={frameMounts.sync.api} shortcut={shortcutOf("sync")} />
        }
        dragRegion={overlayTitleBar}
        scrolled={scrolledUnder}
      />
      <main
        ref={mainRef}
        aria-labelledby={titleId}
        // The screen change's hook (theme.css, §2.5): this element alone takes part.
        data-screen-main=""
        className="flex min-h-0 flex-1 flex-col overflow-auto"
      >
        <Screen
          key={`${String(epoch)}/${screenKey(nav, route)}`}
          screen={route.screen}
          param={route.param}
          registry={screenRegistry}
          from={nav.index > 0 ? nav.stack[nav.index - 1]?.screen : undefined}
          onExit={() => {
            move(back, "back");
          }}
          onBrowse={(search) => {
            go("browse", search);
          }}
          onOpenDeck={(deckId) => {
            go("deck", String(deckId));
          }}
          onStudy={study}
          onStudyDeck={reportStudyDeck}
          onCurrentDeckChanged={() => {
            const entry = studyOnShow();
            if (entry !== null) restudy(entry);
          }}
          limitsRaised={limitsRaised}
          onOpenStats={(deckId) => {
            // The deck is handed to Statistics in the route, as its search. Only its name is read;
            // nothing is written, so no undo entry and "Study" still starts where it did. An
            // unreadable name opens the whole collection rather than the wrong deck.
            void deckName(deckId).then((name) => {
              go("stats", name === "" ? undefined : deckSearch(name));
            });
          }}
          onOpenCardInfo={(cardId) => {
            setCardInfoId(cardId);
            setOverlay("cardInfo");
          }}
          onExportNotes={
            overlayRegistry.export &&
            ((noteIds) => {
              setExportNotes(noteIds);
              setOverlay("export");
            })
          }
        />
      </main>
    </div>
  );

  const Overlay = overlay ? overlayRegistry[overlay] : undefined;

  return (
    <div
      ref={frameRef}
      data-app-frame=""
      data-narrow={narrow ? "true" : "false"}
      className="relative isolate h-dvh w-full overflow-hidden bg-window text-label"
    >
      <PageTint />
      <SplitView
        separatorLabel={STRINGS.sidebar.resize}
        fixed="start"
        defaultSize={SIDEBAR_DEFAULT}
        minSize={SIDEBAR_MIN}
        maxSize={SIDEBAR_MAX}
        collapsible
        collapsed={collapsed}
        onCollapsedChange={changeCollapsed}
        fold={fold}
        persistKey="main.sidebar"
        storage={store ?? undefined}
        start={sidebar}
        end={main}
        className="h-full"
      />
      {palette && (
        <palette.CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          getItems={getPaletteItems}
          watchItems={watchPaletteItems}
          recentsStorage={store}
        />
      )}
      {Overlay && (
        <Suspense fallback={null}>
          <Overlay
            open
            deckId={
              overlay === "customStudy"
                ? customStudyDeck
                : overlay === "filteredDeckOptions"
                  ? filteredDeckId
                  : routeDeck
            }
            onLimitsRaised={() => {
              setLimitsRaised((n) => n + 1);
            }}
            cardId={cardInfoId}
            {...(overlay === "export" &&
              exportNotes && { target: { kind: "notes", noteIds: exportNotes } })}
            {...(overlay === "import" && {
              initialPath: importLink?.kind === "import" ? importLink.file : null,
              refused: importLink?.kind === "refused" ? importLink.name : null,
              onTaken: (taken: boolean) => {
                importTaken.current = taken;
                // The sheet has no file: the one it was opened at is done with, so the same file
                // can be handed over again.
                if (!taken) setImportLink(null);
                // The picker was cancelled: a file that arrived meanwhile fills the sheet.
                if (!taken)
                  void import("../platform/deeplinks").then((m) => {
                    m.openWaitingLinks();
                  });
              },
            })}
            onOpenDeck={(id) => {
              // A new filtered deck is current now, so the Study entry it was made from would
              // resume on it: the deck's page takes that entry's place.
              if (overlay === "newFilteredDeck" && studyOnShow() !== null)
                move((state) => replace(state, { screen: "deck", param: String(id) }), "forward");
              else go("deck", String(id));
            }}
            // Custom study built a deck and made it current: study it. From inside Study this
            // replaces the Study entry, so End Session does not land in the old one.
            onStudy={() => {
              if (studying) restudy(entryKey(navNow.current));
              // Elsewhere an unreadable deck falls back to the usual one.
              else
                void readCurrentDeck().then((id) => {
                  study(id ?? undefined);
                });
            }}
            onBrowse={(search) => {
              setOverlay(null);
              go("browse", search);
            }}
            onOpenChange={(open) => {
              if (!open) setOverlay(null);
            }}
          />
        </Suspense>
      )}
      <HeadlessMounts
        mounts={frameMounts}
        onSampleCreated={(deckId) => {
          go("deck", String(deckId));
        }}
        links={{ inTheWay, onImport: openImportAt, onStudy: studyFromLink }}
      />
      <ToastViewport label={STRINGS.toast.region} closeLabel={STRINGS.toast.close} />
    </div>
  );
}

const MENU_TITLES: Readonly<Record<string, string>> = menuTable.menus;

function MenuEntries({
  entries,
  os,
  onRun,
}: {
  entries: readonly MenuEntry[];
  os: Platform;
  onRun: (action: MenuAction) => void;
}) {
  // Edit › Undo / Redo name the change they would undo (UNDO-MENU-LABEL).
  const undoLabels = useUndoMenuLabels();
  const title = (action: MenuAction) =>
    (action === "undo" ? undoLabels.undo : action === "redo" ? undoLabels.redo : null) ??
    actionTitle(action);
  return (
    <>
      {entries.map((entry, index) => {
        if (entry === "-") return <MenuSeparator key={`sep-${String(index)}`} />;
        if (typeof entry === "object") {
          return (
            <Submenu key={entry.submenu} label={MENU_TITLES[entry.submenu] ?? entry.submenu}>
              <MenuEntries entries={entry.items} os={os} onRun={onRun} />
            </Submenu>
          );
        }
        const shortcut = actionShortcut(entry, os);
        return (
          <MenuItem
            key={entry}
            shortcut={shortcut ? shortcutToString(shortcut, os) : undefined}
            onSelect={() => {
              onRun(entry);
            }}
          >
            {title(entry)}
          </MenuItem>
        );
      })}
    </>
  );
}

/**
 * The key `<main>`'s screen mounts under: its route; Study's also its entry, so a replaced Study
 * entry is a new session.
 */
function screenKey(state: NavigationState, route: Route): string {
  return route.screen === "study" ? `${routeKey(route)}#${entryKey(state)}` : routeKey(route);
}

/**
 * The current deck's id if it is a filtered deck, else null (the options window shows the current
 * deck, or Default when none is stored). Throws when it can't be read.
 */
async function filteredCurrentDeck(): Promise<number | null> {
  const current = await call("configGetJson", "curDeck");
  if (typeof current !== "number") return null;
  const deck = await call("decksGet", current);
  return deck?.kind.filtered ? deck.id : null;
}

/** The full "A::B" name of a deck, or "" when it is unreadable. */
async function deckName(id: number): Promise<string> {
  try {
    const result = await commands.decksGet(id);
    return result.status === "ok" ? (result.data?.name ?? "") : "";
  } catch {
    return "";
  }
}

/** Windows' in-window menu bar replacement (§6). */
function WindowsMenu({ os, onRun }: { os: Platform; onRun: (action: MenuAction) => void }) {
  return (
    <Menu
      label={STRINGS.toolbar.menu}
      trigger={
        <IconButton label={STRINGS.toolbar.menu}>
          <Ellipsis />
        </IconButton>
      }
    >
      {windowsMenu().map((section) => (
        <Submenu key={section.menu} label={MENU_TITLES[section.menu] ?? section.menu}>
          <MenuEntries entries={section.items} os={os} onRun={onRun} />
        </Submenu>
      ))}
    </Menu>
  );
}
