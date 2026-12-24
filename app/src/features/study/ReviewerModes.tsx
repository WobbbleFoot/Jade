/**
 * Reviewer modes (P11.05b): auto-advance, the session time limit sheet, full screen with
 * edge-reveal bars and the leech notice. Decisions live in `modes.ts`; these hooks apply them.
 */
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Sheet } from "../../design/primitives/Dialog";
import { toast } from "../../design/primitives/toast-store";
import type { Rating } from "../../ipc/bindings";
import { type AutoAdvanceConfig, autoAdvanceStep, edgeReveal, timeLimitReached } from "./modes";
import type { StudySession, StudySnapshot } from "./session";
import { STUDY_STRINGS } from "./strings";

/**
 * Runs the preset's auto-advance while `enabled`: a timer per phase of each card, cancelled by
 * any change (the user answering first, a new card, hiding the window, pausing).
 */
export function useAutoAdvance(
  session: StudySession,
  snap: StudySnapshot,
  cfg: AutoAdvanceConfig | undefined,
  enabled: boolean,
  actions: { answer: (r: Rating) => void; bury: () => void },
) {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const onVisibility = () => {
      setHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  const { phase, shownSeq } = snap;
  useEffect(() => {
    if (!cfg || !enabled || hidden) return;
    const next = autoAdvanceStep(phase, cfg);
    if (!next) return;
    const id = setTimeout(() => {
      const { step } = next;
      if (step.kind === "reveal") session.reveal();
      else if (step.kind === "answer") latest.current.answer(step.rating);
      else if (step.kind === "bury") latest.current.bury();
      else
        toast.show({
          id: "auto-advance",
          title:
            step.side === "question"
              ? STUDY_STRINGS.modes.remindQuestion
              : STUDY_STRINGS.modes.remindAnswer,
        });
    }, next.delayMs);
    return () => {
      clearTimeout(id);
    };
  }, [session, phase, shownSeq, cfg, enabled, hidden]);
}

/**
 * The session time limit (preferences `timeLimitMins`): once reached, the sheet shows before the
 * next card. Continue starts a new period; End leaves the reviewer. The sheet names what this
 * period really had: its cards (one answered twice is one card) and the minutes that passed, which
 * can be more than the limit, as a card is never interrupted. A limit reached on the end
 * screen has no sheet: a session that goes on from there starts a new period with its first card.
 * One that goes on before that (Keep going) stays in its period.
 */
export function useTimeLimit(snap: StudySnapshot, limitMins: number, now: () => number) {
  const [periodStart, setPeriodStart] = useState(now);
  const [open, setOpen] = useState(false);
  const [had, setHad] = useState({ cards: 0, minutes: 0 });
  const { phase, shownSeq, history } = snap;
  /** The end screen showed since the last card. */
  const [ended, setEnded] = useState(false);
  if (phase === "done" && !ended) setEnded(true);
  // How many of the session's answers are from before this period. An Undo can take some away.
  const [before, setBefore] = useState(0);
  if (before > history.length) setBefore(history.length);
  // Checked when a new card shows (never interrupts a card mid-answer).
  const [seenSeq, setSeenSeq] = useState(shownSeq);
  if (seenSeq !== shownSeq) {
    setSeenSeq(shownSeq);
    const at = now();
    if (ended) setEnded(false);
    const reached = !open && timeLimitReached(periodStart, at, limitMins);
    if (reached && ended) {
      setBefore(history.length);
      setPeriodStart(at);
    } else if (reached) {
      setHad({
        cards: new Set(history.slice(before).map((q) => q.card.id)).size,
        minutes: Math.floor((at - periodStart) / 60_000),
      });
      setOpen(true);
    }
  }
  return {
    open,
    studied: had.cards,
    minutes: had.minutes,
    resume: () => {
      setBefore(history.length);
      setPeriodStart(now());
      setOpen(false);
    },
  };
}

export function TimeLimitSheet({
  open,
  studied,
  minutes,
  onContinue,
  onEnd,
}: {
  open: boolean;
  studied: number;
  minutes: number;
  onContinue: () => void;
  onEnd?: (() => void) | undefined;
}) {
  const s = STUDY_STRINGS.modes;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onContinue();
      }}
      title={s.timeUpTitle}
      description={s.timeUpBody(studied, minutes)}
      size="sm"
      footer={
        <>
          {onEnd && <Button onClick={onEnd}>{s.end}</Button>}
          <Button variant="primary" onClick={onContinue}>
            {s.continue}
          </Button>
        </>
      }
    />
  );
}

/** Where the window's full-screen state comes from (the native window in the app, the DOM in a browser). */
export interface FullScreenSource {
  current(): Promise<boolean>;
  /** Calls `handler` whenever the state may have changed; returns the unsubscribe. */
  onChange(handler: () => void): Promise<() => void>;
}

/** Tauri: the window's own state. The View menu (macOS ⌃⌘F) and the OS toggle it; resizes signal it. */
const tauriFullScreen: FullScreenSource = {
  async current() {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().isFullscreen();
  },
  async onChange(handler) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().onResized(handler);
  },
};

/** Browser (dev server, tests): the Fullscreen API on the document. */
const domFullScreen: FullScreenSource = {
  current: () => Promise.resolve(Boolean(document.fullscreenElement)),
  onChange(handler) {
    document.addEventListener("fullscreenchange", handler);
    return Promise.resolve(() => {
      document.removeEventListener("fullscreenchange", handler);
    });
  },
};

/**
 * Reviewer full screen follows the window's full-screen state (A-Q18: the reviewer binds no
 * full-screen key of its own; the View menu's Full Screen item owns ⌃⌘F). While full screen, the
 * bars hide and come back when the pointer nears the top or bottom edge, or when they hold
 * keyboard focus (edge reveal).
 */
export function useFullScreen(
  source: FullScreenSource = isTauri() ? tauriFullScreen : domFullScreen,
) {
  const [full, setFull] = useState(false);
  const [edge, setEdge] = useState<"top" | "bottom" | null>(null);
  useEffect(() => {
    let alive = true;
    let off: (() => void) | undefined;
    const refresh = () => {
      void source
        .current()
        .then((v) => {
          if (alive) setFull(v);
        })
        .catch(() => undefined);
    };
    refresh();
    void source
      .onChange(refresh)
      .then((u) => {
        if (alive) off = u;
        else u();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      off?.();
    };
  }, [source]);
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!full) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setEdge(edgeReveal(e.clientY - rect.top, rect.height));
  };
  return { full, edge, onPointerMove };
}

/** Class for a bar in full screen: hidden unless revealed by the edge or focused. */
export function edgeBarClass(full: boolean, shown: boolean): string {
  if (!full) return "";
  return shown
    ? "opacity-100 transition-opacity crossfade"
    : "opacity-0 focus-within:opacity-100 transition-opacity crossfade";
}

/** The leech notice (CCR-12 `leeched`): the core already tagged/suspended it per the preset. */
export function useLeechNotice(session: StudySession) {
  useEffect(() => {
    session.setLeechHandler(() => {
      toast.show({ title: STUDY_STRINGS.modes.leech, kind: "info", duration: 6000 });
    });
    return () => {
      session.setLeechHandler(undefined);
    };
  }, [session]);
}
