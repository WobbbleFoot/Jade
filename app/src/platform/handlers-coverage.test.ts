/**
 * Handler-coverage ratchet (WIRE-DECKOPTIONS). A menu action with no handler is a silent dead
 * button: `dispatch` returns false and nothing happens. This scan fails when
 *
 *   1. a non-test source dispatches an action by literal (`dispatch("x")`, `current("x")`,
 *      `withCurrent(id, "x")`) that nothing handles, or
 *   2. an action in the catalogue (reachable from the native menu, a shortcut or the palette) has
 *      no handler anywhere.
 *
 * "Handled" means: it is in `WINDOW_ACTIONS` (the default handlers open a window), or some
 * non-test source registers it as a key of a `useActionHandlers({...})` object or a
 * `bus.register("x", ...)` call. The scan is static and deliberately simple.
 *
 * A dispatch (1) is covered only by a handler it can rely on: a window action, one the frame
 * (`app-frame/`) or `platform/` registers, or one registered in the dispatcher's own feature.
 * That is what makes it catch the WIRE-DECKOPTIONS bug: `openDeckOptions` was handled only by
 * the Study screen, so the Options buttons on the deck page and the Today menu did nothing. The
 * catalogue check (2) accepts a handler anywhere, because the Study screen's own actions are
 * rightly screen-scoped. It does not prove a handler is mounted on every screen.
 *
 * Known gaps are listed in `KNOWN_GAPS` (catalogue) and `DISPATCH_GAPS` (dispatches), each naming
 * the step that closes it. The lists may only shrink: an entry that is now handled fails the
 * test, so delete it when its step lands. Reviewer/StudyScreen dispatches
 * (`bus.dispatch(action, ...)` with a variable, `buryCard`) are handled by the Reviewer's own
 * `useActionHandlers`, so they need no entry.
 */
import type { MenuAction } from "../ipc/bindings";
import { MENU_ACTIONS } from "./catalogue";
import { ACTION_FEATURE, actionShipped } from "./features";
import { WINDOW_ACTIONS } from "./windows";

type Sources = Readonly<Record<string, string>>;

const raw = import.meta.glob<string>("../**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Non-test application sources, by path. */
const APP_SOURCES: Sources = Object.fromEntries(
  Object.entries(raw).filter(
    ([path]) =>
      !/\.test\.tsx?$/.test(path) &&
      !path.includes("/test-") &&
      !path.includes("/testing") &&
      !path.endsWith("/ipc/bindings.ts") &&
      !path.includes("/ipc/mock/"),
  ),
);

/** Actions with no handler yet, and the step that fixes each. Delete an entry when it lands. */
const KNOWN_GAPS: Readonly<Partial<Record<MenuAction, string>>> = {
  // Empty: View > Zoom landed in MENU-ZOOM (platform/zoom.ts).
};

/**
 * Actions this build does not ship (A-V1-GAPS: Help and Keyboard Shortcuts, `features.json`). The
 * bus refuses them, so having no handler is right while their flag is off. The exemption lasts
 * only while off: with the flag on, the action needs a handler like any other.
 */
const HIDDEN = (Object.keys(ACTION_FEATURE) as MenuAction[]).filter((a) => !actionShipped(a));

/** Literal dispatches whose handler exists only on another screen, and the step that fixes each. */
const DISPATCH_GAPS: Readonly<Partial<Record<MenuAction, string>>> = {
  // Empty: Card Info dispatches nothing. Edit calls the host's `onEdit` (EDITNOTE-OUTSIDE-STUDY)
  // and Browse its `onBrowse` (CARDINFO-BROWSE), and each button is hidden without its host handler.
};

const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/** The first capture group of every match of `pattern` (a global regex) in `text`. */
const captures = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));

/** Action literals a source dispatches. */
export function dispatchedLiterals(source: string): string[] {
  const code = stripComments(source);
  return [
    ...new Set([
      ...captures(code, /\b(?:dispatch|current)\(\s*"(\w+)"/g),
      ...captures(code, /\bwithCurrent\([^,()]+,\s*"(\w+)"/g),
    ]),
  ];
}

/** Actions a source registers a handler for (an object key in `useActionHandlers`, or `register`). */
export function registeredActions(source: string, actions: readonly string[]): string[] {
  const code = stripComments(source);
  if (!/\buseActionHandlers\(|\.register\(/.test(code)) return [];
  // A `MenuAction[] = [...]` table in such a file is a loop registration (the Reviewer's card
  // actions: `for (const a of CARD_ACTIONS) handlers[a] = ...`).
  const tables = captures(code, /MenuAction\[\]\s*=\s*\[([^\]]*)\]/g).flatMap((body) =>
    captures(body, /"(\w+)"/g),
  );
  return actions.filter((action) => {
    // `name: fn`, `name() {}`, shorthand `name,` / `name }`, or a quoted key `"name": fn`.
    const key = new RegExp(`(?:^|[\\s{,])(?:"${action}"\\s*:|${action}\\s*(?::|\\(|,|\\}))`, "m");
    const call = new RegExp(`\\.register\\(\\s*"${action}"`);
    return key.test(code) || call.test(code) || tables.includes(action);
  });
}

/** The scope a source belongs to: `features/<feature>`, or its top-level directory. */
export function scopeOf(path: string): string {
  const parts = path.replace(/^(\.\.\/)+/, "").split("/");
  return parts[0] === "features" ? parts.slice(0, 2).join("/") : (parts[0] ?? "");
}

/**
 * Scopes whose handlers are always mounted in the main window: the frame, the platform, and the
 * maintenance sheets, which the frame mounts on every screen (`HeadlessMounts`, checked below).
 */
const GLOBAL_SCOPES = ["app-frame", "platform", "features/maintenance"];

/**
 * What the sources in scope handle, plus the window actions (the default handlers) when
 * `withWindows` is set.
 */
export function handledActions(
  sources: Sources,
  actions: readonly string[] = MENU_ACTIONS,
  inScope: (scope: string) => boolean = () => true,
  withWindows = true,
): Set<string> {
  const handled = new Set<string>(withWindows ? Object.keys(WINDOW_ACTIONS) : []);
  const all = Object.entries(sources)
    .filter(([path]) => inScope(scopeOf(path)))
    .map(([, source]) => source);
  for (const source of all) {
    for (const action of registeredActions(source, actions)) handled.add(action);
  }
  // The Reviewer registers the flag actions by spreading `Object.keys(FLAG_ACTIONS)`.
  if (all.some((s) => s.includes("...(Object.keys(FLAG_ACTIONS)"))) {
    for (const source of all) {
      for (const body of captures(stripComments(source), /\bFLAG_ACTIONS\b[^=]*=\s*\{([^}]*)\}/g)) {
        for (const key of captures(body, /(\w+)\s*:/g)) handled.add(key);
      }
    }
  }
  return handled;
}

/**
 * Dispatched literals with no handler a dispatcher can rely on, and catalogue actions with no
 * handler anywhere (both sorted). A dispatch is covered by a global handler (a window action,
 * or one the frame or platform registers) or by one in the dispatcher's own feature: a button on
 * the deck page cannot count on a handler that only exists while the Study screen is mounted.
 */
export function unhandled(
  sources: Sources,
  catalogue: readonly string[] = MENU_ACTIONS,
): { dispatched: string[]; catalogue: string[] } {
  const anywhere = handledActions(sources, catalogue);
  const global = handledActions(sources, catalogue, (scope) => GLOBAL_SCOPES.includes(scope));
  const dispatched = new Set<string>();
  for (const scope of new Set(Object.keys(sources).map(scopeOf))) {
    const own = handledActions(sources, catalogue, (s) => s === scope, false);
    for (const [path, source] of Object.entries(sources)) {
      if (scopeOf(path) !== scope) continue;
      for (const action of dispatchedLiterals(source)) {
        if (!global.has(action) && !own.has(action)) dispatched.add(action);
      }
    }
  }
  return {
    dispatched: [...dispatched].sort(),
    catalogue: catalogue.filter((a) => !anywhere.has(a)).sort(),
  };
}

const known = Object.keys(KNOWN_GAPS).sort();

describe("handler coverage ratchet", () => {
  it("sees the real sources (the scan is not reading nothing)", () => {
    expect(Object.keys(APP_SOURCES).length).toBeGreaterThan(100);
    const handled = handledActions(APP_SOURCES);
    // One from each registration route: default window handler, screen object, frame object.
    expect(handled.has("openDeckOptions")).toBe(true);
    expect(handled.has("buryCard")).toBe(true);
    expect(handled.has("flagRed")).toBe(true);
    expect(handled.has("studyNow")).toBe(true);
    const literals = Object.values(APP_SOURCES).flatMap(dispatchedLiterals);
    expect(literals).toContain("openStats");
    expect(literals).toContain("studyNow");
  });

  it("every dispatched action literal has a handler it can rely on or a known-gap entry", () => {
    const gaps = unhandled(APP_SOURCES).dispatched.filter((a) => !(a in DISPATCH_GAPS));
    expect(gaps).toEqual([]);
  });

  it("the maintenance handlers are in the mount that the frame always has", () => {
    const mount = APP_SOURCES["../features/maintenance/MaintenanceMount.tsx"] ?? "";
    expect(registeredActions(mount, MENU_ACTIONS)).toContain("checkDatabase");
    expect(APP_SOURCES["../app-frame/HeadlessMounts.tsx"]).toContain("<MaintenanceMount ");
  });

  it("known dispatch gaps are real: an entry that is now handled must be deleted", () => {
    const still = new Set(unhandled(APP_SOURCES).dispatched);
    expect(Object.keys(DISPATCH_GAPS).filter((a) => !still.has(a))).toEqual([]);
  });

  it("every catalogue action has a handler, a known-gap entry or is switched off", () => {
    const gaps = unhandled(APP_SOURCES).catalogue.filter(
      (a) => !known.includes(a) && !(HIDDEN as string[]).includes(a),
    );
    expect(gaps).toEqual([]);
  });

  it("the Zoom actions are handled (MENU-ZOOM)", () => {
    const handled = handledActions(APP_SOURCES);
    for (const action of ["zoomIn", "zoomOut", "zoomReset"]) expect(handled.has(action)).toBe(true);
  });

  it("an action is exempt for being switched off only while it is off", () => {
    for (const action of Object.keys(ACTION_FEATURE) as MenuAction[]) {
      expect(HIDDEN.includes(action), action).toBe(!actionShipped(action));
      // With the flag on, the exemption is gone: the same action must have a handler.
      const exempt = (a: MenuAction) => !actionShipped(a, () => false);
      const stillExempt = (a: MenuAction) => !actionShipped(a, () => true);
      expect(exempt(action)).toBe(true);
      expect(stillExempt(action)).toBe(false);
    }
  });

  it("known gaps are real: an entry that is now handled must be deleted", () => {
    const stillUnhandled = new Set(unhandled(APP_SOURCES).catalogue);
    expect(known.filter((a) => !stillUnhandled.has(a))).toEqual([]);
  });

  it("every known gap names its follow-up step", () => {
    for (const [action, step] of [
      ...Object.entries(KNOWN_GAPS),
      ...Object.entries(DISPATCH_GAPS),
    ]) {
      expect(step, action).toMatch(/\S/);
    }
  });

  // Non-vacuity controls: the scan must be able to fail.
  describe("non-vacuity", () => {
    const ghosts = ["ghostAction", "otherGhost"];

    it("fails on a seeded dispatch that nothing handles", () => {
      const seeded = {
        "seed/Button.tsx": `onClick={() => bus.dispatch("openAdd", "program")}
          onAuxClick={() => bus.dispatch("ghostAction", "program")}`,
      };
      // "openAdd" is a window action, so only the ghost is reported.
      expect(unhandled(seeded, ghosts).dispatched).toEqual(["ghostAction"]);
    });

    it("fails on a seeded catalogue action nobody registers", () => {
      expect(unhandled({}, ["ghostAction", "openAdd"]).catalogue).toEqual(["ghostAction"]);
    });

    it("passes once a handler is registered, by either route", () => {
      const sources = {
        "seed/Screen.tsx": `useActionHandlers({ ghostAction: () => run() });`,
        "seed/Other.tsx": `bus.register("otherGhost", () => run());`,
        "seed/Button.tsx": `bus.dispatch("ghostAction"); current("otherGhost");`,
      };
      expect(unhandled(sources, ghosts)).toEqual({ dispatched: [], catalogue: [] });
    });

    it("fails a dispatch whose only handler lives on another screen (the Deck Options bug)", () => {
      const sources = {
        "../features/deck/Overview.tsx": `onClick={() => void current("ghostAction")}`,
        "../features/study/Reviewer.tsx": `useActionHandlers({ ghostAction: () => run() });`,
      };
      const result = unhandled(sources, ghosts);
      expect(result.dispatched).toEqual(["ghostAction"]);
      // Registered somewhere, so the catalogue check alone would have passed.
      expect(result.catalogue).toEqual(["otherGhost"]);
    });

    it("accepts a dispatch handled by the frame, or by its own feature", () => {
      const sources = {
        "../features/deck/Overview.tsx": `bus.dispatch("ghostAction"); bus.dispatch("otherGhost");`,
        "../app-frame/AppFrame.tsx": `useActionHandlers({ ghostAction: () => go() });`,
        "../features/deck/Own.tsx": `bus.register("otherGhost", () => go());`,
      };
      expect(unhandled(sources, ghosts)).toEqual({ dispatched: [], catalogue: [] });
    });

    it("does not count a comment or a dispatch literal as a handler", () => {
      const source = `// ghostAction: () => run()
        useActionHandlers({ other: () => bus.dispatch("ghostAction") });`;
      expect(registeredActions(source, ghosts)).toEqual([]);
    });
  });
});
