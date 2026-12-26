/**
 * Reviewer II (P11.05): action shortcuts, the ••• menu, the per-card timer and the TTS
 * "no voice" notice. Actions are `MenuAction`s on the command bus (reviewer scope), so the
 * window keyboard layer, the native menu, ⌘K and keys forwarded from the card frame all reach
 * the same handlers.
 */
import { Flag as FlagIcon, MoreHorizontal } from "lucide-react";
import { memo, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { showUndoRefused } from "../../app-frame/undo-refusal";
import { useActionHandlers, useCommandBus } from "../../app-frame/useActionHandlers";
import type { CardFrameHandle } from "../../card-frame/CardFrame";
import { toBcp47, createWebSpeechTts, type TtsEngine } from "../../card-frame/tts";
import { IconButton } from "../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator, Submenu } from "../../design/primitives/Menu";
import { toast } from "../../design/primitives/toast-store";
import type { Platform } from "../../design/theme";
import { errorSentence } from "../../i18n/errors";
import type { AppError, CardId, MenuAction, NoteId } from "../../ipc/bindings";
import { collectionEpoch } from "../../ipc/collection-epoch";
import { actionShortcut } from "../../platform/catalogue";
import { shortcutToString } from "../../platform/shortcuts";
import {
  type ActionKey,
  type ActionOutcome,
  FLAG_ACTIONS,
  frameActionForKey,
  flagOf,
  type ReviewerActionsApi,
  reviewerActionForKey,
  runCardAction,
  runUndo,
} from "./actions";
import { useRecordOwnVoice } from "../editor/recording/useRecordOwnVoice";
import type { StudySession } from "./session";
import { STUDY_STRINGS } from "./strings";

export interface ReviewerActionOptions {
  session: StudySession;
  /** Called before an undo that does not come through the bus (the toast's). */
  beforeAction?: () => void;
  api: ReviewerActionsApi;
  frame: RefObject<CardFrameHandle | null>;
  onEditNote?: ((noteId: NoteId) => void) | undefined;
  onCardInfo?: ((cardId: CardId) => void) | undefined;
  onDeckOptions?: (() => void) | undefined;
  /** An undo or redo ran: it may have changed the current deck. */
  onReverted?: (() => void) | undefined;
}

const CARD_ACTIONS: readonly MenuAction[] = [
  "buryCard",
  "buryNote",
  "suspendCard",
  "suspendNote",
  "toggleMark",
  "deleteNote",
  ...(Object.keys(FLAG_ACTIONS) as MenuAction[]),
];

/**
 * Registers the reviewer's bus handlers; returns a key → action dispatcher for frame keys (`run`),
 * the undo chip's action and the record dialog.
 */
export function useReviewerActions(o: ReviewerActionOptions) {
  const bus = useCommandBus();
  const busy = useRef(false);
  const voice = useRecordOwnVoice({ onPlayCard: () => o.frame.current?.replayAudio() });

  const current = () => {
    const { phase, current: c } = o.session.getSnapshot();
    return (phase === "question" || phase === "answer") && c ? c.queued.card : null;
  };

  const settle = (outcome: ActionOutcome) => {
    const { undoStep } = outcome;
    if (outcome.reload) void o.session.start();
    toast.show({
      id: "reviewer-action",
      title: outcome.message,
      kind: "success",
      action:
        undoStep === null
          ? undefined
          : {
              label: STUDY_STRINGS.actions.undo,
              onAction: () => {
                o.beforeAction?.();
                void undo("undo", undoStep);
              },
            },
    });
  };

  const fail = (message: string = STUDY_STRINGS.actions.failed) => {
    toast.show({ id: "reviewer-action", title: message, kind: "error" });
  };

  /** The list is empty: nothing failed, so it isn't said as an error. */
  const nothingTo = (which: "undo" | "redo") => {
    const { nothingToUndo, nothingToRedo } = STUDY_STRINGS.actions;
    toast.show({
      id: "reviewer-action",
      title: which === "undo" ? nothingToUndo : nothingToRedo,
    });
  };

  /**
   * Resolves once the grades before what was pressed are saved. Throws when another collection was
   * opened meanwhile: the press was for the closed one.
   */
  const graded = async () => {
    const collection = collectionEpoch();
    await o.session.idle();
    if (collectionEpoch() === collection) return;
    const cause = { kind: "Conflict", details: { reason: "anotherCollection" } };
    throw new Error("another collection was opened", { cause });
  };

  const undo = async (which: "undo" | "redo", onlyStep: number | null = null) => {
    if (busy.current) return;
    busy.current = true;
    try {
      // No answer is taken until the history is in step with the collection again: one landing
      // meanwhile would be the entry `undoAnswer` drops (Z, then 3 quickly).
      const outcome = await o.session.whileReverting(async () => {
        // Pending answers reach the backend first, so Undo reverts the latest one.
        await graded();
        const result = await runUndo(o.api, which, onlyStep);
        // The session bar counts answers from the session's history: keep it in step.
        if (result.answer) {
          if (which === "undo") o.session.undoAnswer();
          else o.session.redoAnswer();
        }
        // A flag or a mark undone or redone: the shown card stays. Its flags come with the queue; a
        // mark is a tag of its note, which the card may show.
        if (result.flag) await o.session.refreshQueue();
        else if (!result.reload) await o.session.refreshCurrent();
        return result;
      });
      settle(outcome);
      o.onReverted?.();
    } catch (e) {
      const cause = e instanceof Error ? (e.cause as Partial<AppError> | undefined) : undefined;
      if (showUndoRefused(cause, "reviewer-action")) return;
      // Core's answer to an empty list; any other failure is told as what it is.
      if (cause?.kind === "InvalidInput") nothingTo(which);
      else if (isForAnotherCollection(cause)) fail();
      else fail(errorSentence(cause?.kind ?? "Internal"));
    } finally {
      busy.current = false;
    }
  };

  /** The undo chip: undoes the answer it names, or nothing when something newer was done (T3). */
  const undoAnswer = () =>
    o.session
      .whileReverting(async () => {
        // The answer may still be on its way to the backend, which numbers it.
        await graded();
        const step = o.session.lastAnswerStep();
        if (step === null) nothingTo("undo");
        else await undo("undo", step);
      })
      .catch(() => {
        fail();
      });

  const cardAction = async (action: MenuAction) => {
    const card = current();
    if (!card || busy.current) return;
    busy.current = true;
    try {
      await graded();
      const outcome = await runCardAction(
        o.api,
        action,
        { cardId: card.id, noteId: card.noteId, flags: card.flags },
        // A new change ends the collection's redo chain: no answer undone before it comes back.
        // Once it is written.
        () => {
          o.session.changed();
        },
      );
      if (outcome?.flags !== undefined) o.session.setFlags(card.id, outcome.flags);
      if (outcome) settle(outcome);
    } catch {
      fail();
    } finally {
      busy.current = false;
    }
  };

  const handlers: Partial<Record<MenuAction, () => void>> = {
    undo: () => void undo("undo"),
    redo: () => void undo("redo"),
    replayAudio: () => {
      o.frame.current?.replayAudio();
    },
    recordVoice: () => {
      voice.start();
    },
    editNote: () => {
      const card = current();
      if (card && o.onEditNote) o.onEditNote(card.noteId);
      else if (card) toast.show({ title: STUDY_STRINGS.actions.notYet(STUDY_STRINGS.menu.edit) });
    },
    openCardInfo: () => {
      const card = current();
      if (card && o.onCardInfo) o.onCardInfo(card.id);
      else if (card)
        toast.show({ title: STUDY_STRINGS.actions.notYet(STUDY_STRINGS.menu.cardInfo) });
    },
    openDeckOptions: () => {
      if (o.onDeckOptions) o.onDeckOptions();
      else toast.show({ title: STUDY_STRINGS.actions.notYet(STUDY_STRINGS.menu.options) });
    },
  };
  for (const action of CARD_ACTIONS) handlers[action] = () => void cardAction(action);
  useActionHandlers(handlers);

  /** Keys from the card frame (or window aliases): true when one ran an action. */
  const run = (
    key: ActionKey,
    platform: Platform,
    aliasesOnly = false,
    fromFrame = false,
  ): boolean => {
    // Frame keys can be forged by card JS (A-P11.04): a restricted subset only.
    const action = fromFrame
      ? frameActionForKey(key, platform)
      : reviewerActionForKey(key, platform, aliasesOnly);
    return action ? bus.dispatch(action, "keyboard") : false;
  };
  return { run, voiceDialog: voice.dialog, undoAnswer };
}

// ───────────────────────────────── ••• menu ─────────────────────────────────

function Item({
  action,
  platform,
  children,
  destructive,
  disabled,
}: {
  action: MenuAction;
  platform: Platform;
  children: string;
  destructive?: boolean;
  disabled?: boolean;
}) {
  const bus = useCommandBus();
  const shortcut = actionShortcut(action, platform);
  return (
    <MenuItem
      destructive={destructive}
      disabled={disabled}
      shortcut={shortcut ? shortcutToString(shortcut, platform) : undefined}
      onSelect={() => {
        bus.dispatch(action, "menu");
      }}
    >
      {children}
    </MenuItem>
  );
}

/** Memoised: answering a card must not re-render the closed menu (perf budget §5.3). */
export const ReviewerMenu = memo(function ReviewerMenu({
  platform,
  hasCard,
  flags,
}: {
  platform: Platform;
  hasCard: boolean;
  flags: number;
}) {
  const m = STUDY_STRINGS.menu;
  const current = flagOf(flags);
  const off = !hasCard;
  return (
    <Menu
      label={m.label}
      align="end"
      trigger={
        <IconButton label={m.label}>
          <MoreHorizontal />
        </IconButton>
      }
    >
      <Item action="editNote" platform={platform} disabled={off}>
        {m.edit}
      </Item>
      <Submenu label={m.flag} icon={<FlagIcon />} disabled={off}>
        {(Object.entries(FLAG_ACTIONS) as [MenuAction, keyof typeof STUDY_STRINGS.flags][]).map(
          ([action, flag]) => (
            <Item key={action} action={action} platform={platform}>
              {`${STUDY_STRINGS.flags[flag]}${flag === current ? " ✓" : ""}`}
            </Item>
          ),
        )}
      </Submenu>
      <Item action="toggleMark" platform={platform} disabled={off}>
        {m.mark}
      </Item>
      <MenuSeparator />
      <Item action="buryCard" platform={platform} disabled={off}>
        {m.buryCard}
      </Item>
      <Item action="buryNote" platform={platform} disabled={off}>
        {m.buryNote}
      </Item>
      <Item action="suspendCard" platform={platform} disabled={off}>
        {m.suspendCard}
      </Item>
      <Item action="suspendNote" platform={platform} disabled={off}>
        {m.suspendNote}
      </Item>
      <MenuSeparator />
      <Item action="openCardInfo" platform={platform} disabled={off}>
        {m.cardInfo}
      </Item>
      <Item action="replayAudio" platform={platform} disabled={off}>
        {m.replay}
      </Item>
      <Item action="recordVoice" platform={platform} disabled={off}>
        {m.record}
      </Item>
      <Item action="openDeckOptions" platform={platform}>
        {m.options}
      </Item>
      <MenuSeparator />
      <Item action="undo" platform={platform}>
        {m.undo}
      </Item>
      <Item action="redo" platform={platform}>
        {m.redo}
      </Item>
      <MenuSeparator />
      <Item action="deleteNote" platform={platform} destructive disabled={off}>
        {m.deleteNote}
      </Item>
    </Menu>
  );
});

// ───────────────────────────────── Timer ─────────────────────────────────

/**
 * "0:07": elapsed time on the shown card, restarting with each card (`seq`). It keeps the time
 * while it isn't `shown` too, so switching it on in the middle of a card shows the right one.
 * `stopOnAnswer` freezes what it shows at the reveal; the time recorded with the answer runs on.
 */
export function CardTimer({
  seq,
  shown = true,
  answered = false,
  stopOnAnswer = false,
  now = () => Date.now(),
}: {
  seq: number;
  shown?: boolean;
  /** The answer is on screen. */
  answered?: boolean;
  stopOnAnswer?: boolean;
  now?: () => number;
}) {
  const [card, setCard] = useState(() => ({
    seq,
    start: now(),
    answeredAt: answered ? now() : null,
  }));
  const [, tick] = useState(0);
  if (card.seq !== seq) setCard({ seq, start: now(), answeredAt: null });
  else if (answered && card.answeredAt === null) setCard({ ...card, answeredAt: now() });
  useEffect(() => {
    if (!shown) return;
    const id = setInterval(() => {
      tick((n) => n + 1);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [shown]);
  if (!shown) return null;
  const until = stopOnAnswer && card.answeredAt !== null ? card.answeredAt : now();
  const secs = Math.max(0, Math.floor((until - card.start) / 1000));
  const text = `${String(Math.floor(secs / 60))}:${String(secs % 60).padStart(2, "0")}`;
  return (
    <span role="timer" className="text-ui text-label-2 tabular-nums">
      <span className="sr-only">{`${STUDY_STRINGS.timer.label} `}</span>
      {text}
    </span>
  );
}

// ───────────────────────────────── TTS notice ─────────────────────────────────

/** The reviewer's TTS engine: says once per language when no voice is installed. */
export function useReviewerTts(): TtsEngine {
  return useMemo(() => {
    const told = new Set<string>();
    return createWebSpeechTts({
      onUnavailable: (req) => {
        const lang = toBcp47(req.lang);
        if (told.has(lang)) return;
        told.add(lang);
        toast.show({ title: STUDY_STRINGS.actions.noVoice(lang), kind: "info", duration: 8000 });
      },
    });
  }, []);
}
