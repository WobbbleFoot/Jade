/**
 * Reviewer modes (P11.05b): auto-advance, the session time limit sheet, full screen with
 * edge-reveal bars and the leech notice. Decisions live in `modes.ts`; these hooks apply them.
 */
import { useEffect, useRef, useState } from "react";
import { Button, Sheet, toast } from "../../design/primitives";
import type { Rating } from "../../ipc/bindings";
import {
  type AutoAdvanceConfig,
  autoAdvanceStep,
  edgeReveal,
  isFullScreenKey,
  timeLimitReached,
} from "./modes";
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
 * next card. Continue starts a new period; End leaves the reviewer.
 */
export function useTimeLimit(snap: StudySnapshot, limitMins: number, now: () => number) {
  const [periodStart, setPeriodStart] = useState(now);
  const [open, setOpen] = useState(false);
  const [studied, setStudied] = useState(0);
  const { shownSeq, history } = snap;
  // Checked when a new card shows (never interrupts a card mid-answer).
  const [seenSeq, setSeenSeq] = useState(shownSeq);
  if (seenSeq !== shownSeq) {
    setSeenSeq(shownSeq);
    if (!open && timeLimitReached(periodStart, now(), limitMins)) {
      setStudied(history.length);
      setOpen(true);
    }
  }
  return {
    open,
    studied,
    minutes: limitMins,
    resume: () => {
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

/**
 * Full screen (⌃⌘F / F11) through the Fullscreen API on the reviewer element. While full screen,
 * the bars hide and come back when the pointer nears the top or bottom edge, or when they hold
 * keyboard focus (edge reveal).
 */
export function useFullScreen(target: React.RefObject<HTMLElement | null>, mac: boolean) {
  const [full, setFull] = useState(false);
  const [edge, setEdge] = useState<"top" | "bottom" | null>(null);
  const toggle = () => {
    const el = target.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else if (typeof el.requestFullscreen === "function")
      void el.requestFullscreen().catch(() => undefined);
  };
  useEffect(() => {
    const onChange = () => {
      setFull(document.fullscreenElement === target.current && target.current !== null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!isFullScreenKey(e, mac)) return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mac]);
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!full) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setEdge(edgeReveal(e.clientY - rect.top, rect.height));
  };
  return { full, edge, toggle, onPointerMove };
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
