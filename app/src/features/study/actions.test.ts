// Reviewer actions (P11.05): pure helpers and the action runner over the mock backend.
import { clearMocks } from "@tauri-apps/api/mocks";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { MockStore } from "../../ipc/mock/base";
import { actionShortcut, MENU_ACTIONS } from "../../platform/catalogue";
import { hasCommandModifier } from "../../platform/shortcuts";
import {
  FLAG_ACTIONS,
  flagOf,
  nextFlag,
  ipcReviewerActions,
  frameActionForKey,
  reviewerActionForKey,
  runCardAction,
  runUndo,
} from "./actions";

const key = (k: string, mods: Partial<{ ctrl: boolean; meta: boolean; shift: boolean }> = {}) => ({
  key: k,
  ctrlKey: mods.ctrl ?? false,
  metaKey: mods.meta ?? false,
  altKey: false,
  shiftKey: mods.shift ?? false,
});

describe("reviewer action helpers", () => {
  it("reads and toggles flags like the reference (same flag again clears it)", () => {
    expect(flagOf(0)).toBe("none");
    expect(flagOf(1)).toBe("red");
    expect(flagOf(7)).toBe("purple");
    expect(nextFlag("red", "red")).toBe("none");
    expect(nextFlag("red", "blue")).toBe("blue");
  });

  it("maps reviewer keys to actions (DESIGN_SYSTEM §5.3)", () => {
    expect(reviewerActionForKey(key("-"), "linux")).toBe("buryCard");
    expect(reviewerActionForKey(key("="), "linux")).toBe("buryNote");
    expect(reviewerActionForKey(key("@", { shift: true }), "linux")).toBe("suspendCard");
    expect(reviewerActionForKey(key("!", { shift: true }), "linux")).toBe("suspendNote");
    expect(reviewerActionForKey(key("*", { shift: true }), "linux")).toBe("toggleMark");
    expect(reviewerActionForKey(key("e"), "linux")).toBe("editNote");
    expect(reviewerActionForKey(key("i"), "linux")).toBe("openCardInfo");
    expect(reviewerActionForKey(key("r"), "linux")).toBe("replayAudio");
    expect(reviewerActionForKey(key("1", { ctrl: true }), "linux")).toBe("flagRed");
    expect(reviewerActionForKey(key("7", { meta: true }), "mac")).toBe("flagPurple");
    expect(reviewerActionForKey(key("Backspace", { meta: true }), "mac")).toBe("deleteNote");
    expect(reviewerActionForKey(key("z"), "linux")).toBe("undo");
    expect(reviewerActionForKey(key("Z", { shift: true }), "linux")).toBe("undo");
    expect(reviewerActionForKey(key("F5"), "linux")).toBe("replayAudio");
    // Window keys: only the reviewer's aliases (the app keyboard layer maps the rest).
    expect(reviewerActionForKey(key("-"), "linux", true)).toBeNull();
    expect(reviewerActionForKey(key("z"), "linux", true)).toBe("undo");
  });
});

describe("frame keys are least-privilege (A-P11.04, ADR-0006)", () => {
  it("still allows the plain reviewer shortcuts", () => {
    expect(frameActionForKey(key("-"), "linux")).toBe("buryCard");
    expect(frameActionForKey(key("e"), "linux")).toBe("editNote");
    expect(frameActionForKey(key("r"), "linux")).toBe("replayAudio");
  });

  it("never lets card JavaScript undo, redo or delete", () => {
    expect(frameActionForKey(key("z"), "linux")).toBeNull();
    expect(frameActionForKey(key("Z", { shift: true }), "linux")).toBeNull();
    expect(frameActionForKey(key("z", { ctrl: true }), "linux")).toBeNull();
    expect(frameActionForKey(key("y", { ctrl: true }), "linux")).toBeNull();
    expect(frameActionForKey(key("Backspace", { ctrl: true }), "linux")).toBeNull();
    expect(frameActionForKey(key("Backspace", { meta: true }), "mac")).toBeNull();
  });

  it("never maps Space or 1-4 to an answer action: the reviewer's own path owns them (STUDY-ANSWER-MENU)", () => {
    for (const k of [" ", "1", "2", "3", "4"]) {
      expect(frameActionForKey(key(k), "linux")).toBeNull();
      expect(frameActionForKey(key(k), "mac")).toBeNull();
    }
  });

  it("allows exactly the seven flag chords (KEYS-GUARD): no menu takes them any more", () => {
    const flags = ["Red", "Orange", "Green", "Blue", "Pink", "Turquoise", "Purple"];
    flags.forEach((name, i) => {
      const digit = String(i + 1);
      expect(frameActionForKey(key(digit, { ctrl: true }), "linux")).toBe(`flag${name}`);
      expect(frameActionForKey(key(digit, { ctrl: true }), "win")).toBe(`flag${name}`);
      expect(frameActionForKey(key(digit, { meta: true }), "mac")).toBe(`flag${name}`);
      // Any other modifier with it is another chord.
      expect(frameActionForKey(key(digit, { ctrl: true, shift: true }), "linux")).toBeNull();
      expect(
        frameActionForKey({ ...key(digit, { ctrl: true }), altKey: true }, "linux"),
      ).toBeNull();
      expect(frameActionForKey(key(digit, { ctrl: true }), "mac")).toBeNull();
    });
  });

  it("allows Browse and Find too, which change nothing (KEYS-GUARD): exactly their own chord", () => {
    for (const [letter, action] of [
      ["b", "openBrowse"],
      ["f", "find"],
    ] as const) {
      expect(frameActionForKey(key(letter, { ctrl: true }), "linux")).toBe(action);
      expect(frameActionForKey(key(letter, { ctrl: true }), "win")).toBe(action);
      expect(frameActionForKey(key(letter, { meta: true }), "mac")).toBe(action);
      // On macOS Control+B and Control+F move the caret.
      expect(frameActionForKey(key(letter, { ctrl: true }), "mac")).toBeNull();
      for (const platform of ["linux", "win", "mac"] as const) {
        const mod = platform === "mac" ? { meta: true } : { ctrl: true };
        expect(frameActionForKey(key(letter, { ...mod, shift: true }), platform)).toBeNull();
        expect(frameActionForKey({ ...key(letter, mod), altKey: true }, platform)).toBeNull();
      }
    }
  });

  it("matches the key's place where the layout types no 1-7 or Latin letter (KEYS-GUARD)", () => {
    const ctrl = (typed: string, code: string) => ({ ...key(typed, { ctrl: true }), code });
    // French AZERTY, then a Persian layout.
    expect(frameActionForKey(ctrl("&", "Digit1"), "linux")).toBe("flagRed");
    expect(frameActionForKey(ctrl("۷", "Digit7"), "linux")).toBe("flagPurple");
    expect(frameActionForKey(ctrl("и", "KeyB"), "linux")).toBe("openBrowse");
    // The code opens nothing the typed key may not do: undo, redo, answers, delete.
    expect(frameActionForKey(ctrl("я", "KeyZ"), "linux")).toBeNull();
    expect(frameActionForKey(ctrl("н", "KeyY"), "linux")).toBeNull();
    expect(frameActionForKey(ctrl("Backspace", "Backspace"), "linux")).toBeNull();
    for (const code of ["Digit1", "Digit2", "Digit3", "Digit4", "Space"])
      expect(frameActionForKey({ ...key("&"), code }, "linux")).toBeNull();
  });

  it("drops every other modified chord from the frame", () => {
    for (const platform of ["mac", "win", "linux"] as const) {
      const seen = MENU_ACTIONS.flatMap((action) => {
        const s = actionShortcut(action, platform);
        if (!s || !hasCommandModifier(s)) return [];
        const pressed = {
          key: s.key,
          ctrlKey: s.ctrl || (platform !== "mac" && s.primary),
          metaKey: platform === "mac" && s.primary,
          altKey: s.alt,
          shiftKey: s.shift,
        };
        const got = frameActionForKey(pressed, platform);
        return got === null ? [] : [got];
      });
      expect(seen).toEqual(["find", ...Object.keys(FLAG_ACTIONS), "openBrowse"]);
    }
    expect(frameActionForKey({ ...key("e"), altKey: true }, "linux")).toBeNull();
    expect(frameActionForKey(key("e", { ctrl: true }), "linux")).toBeNull();
  });
});

describe("runCardAction over the mock backend", () => {
  let store: MockStore;
  beforeEach(() => {
    store = installMockIpc("?dataset=typical");
  });
  afterEach(() => {
    clearMocks();
  });

  const target = () => {
    const card = store.cards.find((c) => c.queue === "review");
    if (!card) throw new Error("fixture has review cards");
    return { cardId: card.id, noteId: card.noteId, flags: card.flags, card };
  };

  it("buries and suspends through scheduler_bury_or_suspend", async () => {
    const t = target();
    expect(await runCardAction(ipcReviewerActions, "buryCard", t)).toMatchObject({
      reload: true,
      undoStep: expect.any(Number) as number,
      message: "Card buried until tomorrow",
    });
    expect(t.card.queue).toBe("userBuried");
    await runCardAction(ipcReviewerActions, "suspendNote", t);
    expect(t.card.queue).toBe("suspended");
  });

  it("flags, then clears the same flag", async () => {
    const t = target();
    await runCardAction(ipcReviewerActions, "flagGreen", t);
    expect(flagOf(t.card.flags)).toBe("green");
    const out = await runCardAction(ipcReviewerActions, "flagGreen", { ...t, flags: t.card.flags });
    expect(out?.message).toBe("Flag removed");
    expect(flagOf(t.card.flags)).toBe("none");
  });

  it("undoing a flag keeps the queue; undoing a bury reloads it", async () => {
    const t = target();
    await runCardAction(ipcReviewerActions, "flagGreen", t);
    expect((await runUndo(ipcReviewerActions, "undo")).reload).toBe(false);
    const redone = await commands.collectionRedo(null);
    expect(redone).toMatchObject({ data: { op: "setFlag", changes: { studyQueues: false } } });
    await runCardAction(ipcReviewerActions, "buryCard", t);
    expect((await runUndo(ipcReviewerActions, "undo")).reload).toBe(true);
  });

  it("deletes the note and undo reports the op", async () => {
    const t = target();
    await runCardAction(ipcReviewerActions, "deleteNote", t);
    expect(store.notes.some((n) => n.id === t.noteId)).toBe(false);
    expect((await runUndo(ipcReviewerActions, "undo")).message).toBe("Undid Delete Note");
  });

  it("surfaces backend errors", async () => {
    const api = {
      ...commands,
      schedulerBuryOrSuspend: () =>
        Promise.resolve({ status: "error" as const, error: { kind: "Db" as const, message: "x" } }),
    };
    await expect(runCardAction(api, "buryCard", target())).rejects.toThrow("x");
  });

  // AW-REF-c1 r2, AW-CLEAN-c1: the mark reads the note first (the reference reviewer), so a failed
  // read writes nothing; the redo chain ends on the write only.
  it("a failed read of the note writes no mark; a failed write reports none", async () => {
    const error = { status: "error" as const, error: { kind: "Db" as const, message: "x" } };
    const saved = vi.fn();
    const addTags = vi.fn(commands.browserAddTags);
    const removeTags = vi.fn(commands.browserRemoveTags);
    const readFails = {
      ...commands,
      notesGet: () => Promise.resolve(error),
      browserAddTags: addTags,
      browserRemoveTags: removeTags,
    };
    await expect(runCardAction(readFails, "toggleMark", target(), saved)).rejects.toThrow("x");
    expect(saved).not.toHaveBeenCalled();
    expect(addTags).not.toHaveBeenCalled();
    expect(removeTags).not.toHaveBeenCalled();
    const writeFails = {
      ...commands,
      browserAddTags: () => Promise.resolve(error),
      browserRemoveTags: () => Promise.resolve(error),
    };
    saved.mockClear();
    await expect(runCardAction(writeFails, "toggleMark", target(), saved)).rejects.toThrow("x");
    expect(saved).not.toHaveBeenCalled();
  });

  // AW-CLEAN-c1: the reference reviewer reads the note's tag, then adds or removes it (no blind
  // toggle), so the toast always names what happened.
  it("marks an unmarked note with addTags and unmarks a marked one with removeTags", async () => {
    const t = target();
    const note = store.notes.find((n) => n.id === t.noteId);
    if (!note) throw new Error("fixture has the note");
    const addTags = vi.fn(commands.browserAddTags);
    const removeTags = vi.fn(commands.browserRemoveTags);
    const api = { ...commands, browserAddTags: addTags, browserRemoveTags: removeTags };
    note.tags = ["verb"];
    expect((await runCardAction(api, "toggleMark", t))?.message).toBe("Note marked");
    expect(addTags).toHaveBeenCalledWith([t.noteId], "marked");
    expect(removeTags).not.toHaveBeenCalled();
    addTags.mockClear();
    note.tags = ["verb", "Marked"];
    expect(await runCardAction(api, "toggleMark", t)).toMatchObject({
      message: "Mark removed",
      reload: false,
      undoStep: expect.any(Number) as number,
    });
    expect(removeTags).toHaveBeenCalledWith([t.noteId], "marked");
    expect(addTags).not.toHaveBeenCalled();
  });

  it("undo after a Study mark names the tag op", async () => {
    const t = target();
    const note = store.notes.find((n) => n.id === t.noteId);
    if (!note) throw new Error("fixture has the note");
    note.tags = [];
    await runCardAction(ipcReviewerActions, "toggleMark", t);
    expect((await runUndo(ipcReviewerActions, "undo")).message).toBe("Undid Add Tags");
    note.tags = ["marked"];
    await runCardAction(ipcReviewerActions, "toggleMark", t);
    expect((await runUndo(ipcReviewerActions, "undo")).message).toBe("Undid Remove Tags");
  });
});
