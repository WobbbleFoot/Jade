/**
 * Audio recorder dialog (P12.06). Two modes:
 * - `insert`: record, listen, then hand the bytes to `onInsert` (the field editor stores them via
 *   the core media command and inserts `[sound:rec-<ts>.<ext>]`).
 * - `compare`: "record own voice" in the reviewer: record and play back next to the card audio;
 *   nothing is stored.
 * States: starting, recording (level meter, elapsed), review (playback), denied, unavailable,
 * error, saving. The microphone is released on stop, cancel, close and unmount.
 */
import { AlertCircle, Mic, MicOff, Play, Square } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../../../design/primitives/Button";
import { Dialog } from "../../../design/primitives/Dialog";
import { TILE_ON_SHEET, TILE_PADDING } from "../../../design/primitives/Tile";
import { cx } from "../../../design/primitives/cx";
import {
  browserRecorderEnv,
  type RecorderEnv,
  type RecorderSession,
  type Recording,
  startRecording,
} from "./recorder";
import { formatElapsed, RECORDING_STRINGS as S } from "./strings";

export type RecorderMode = "insert" | "compare";

export interface RecorderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: RecorderMode;
  /** Insert mode: store the recording; resolve `true` on success. */
  onInsert?: (recording: Recording) => Promise<boolean>;
  /** Compare mode: replays the card's own audio. */
  onPlayCard?: (() => void) | undefined;
  env?: RecorderEnv | undefined;
}

type Phase =
  | { kind: "starting" }
  | { kind: "recording" }
  | { kind: "review"; recording: Recording }
  | { kind: "saving"; recording: Recording }
  | { kind: "denied" | "unavailable" | "error" };

export function RecorderDialog({ open, onOpenChange, ...rest }: RecorderDialogProps) {
  const mode = rest.mode ?? "insert";
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      dismissible={false}
      title={mode === "compare" ? S.titleVoice : S.title}
    >
      {open && (
        <RecorderBody
          {...rest}
          mode={mode}
          onClose={() => {
            onOpenChange(false);
          }}
        />
      )}
    </Dialog>
  );
}

function Notice({
  icon,
  title,
  body,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-2 text-center">
      <span className="text-label-3">{icon}</span>
      <p className="text-reading font-semibold text-label">{title}</p>
      <p className="text-reading text-label-2">{body}</p>
      {children}
    </div>
  );
}

function RecorderBody({
  mode,
  onInsert,
  onPlayCard,
  env,
  onClose,
}: Omit<RecorderDialogProps, "open" | "onOpenChange"> & {
  mode: RecorderMode;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "starting" });
  const [attempt, setAttempt] = useState(0);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const session = useRef<RecorderSession | null>(null);
  const recEnv = useRef<RecorderEnv>(env ?? browserRecorderEnv());
  const lastUrl = useRef<string | null>(null);

  // (Re)start whenever `attempt` changes; the microphone is released on cleanup.
  useEffect(() => {
    let cancelled = false;
    void startRecording(recEnv.current).then((r) => {
      if (cancelled) {
        if (r.status === "started") r.session.cancel();
        return;
      }
      if (r.status === "started") {
        session.current = r.session;
        setPhase({ kind: "recording" });
      } else {
        setPhase({ kind: r.status });
      }
    });
    return () => {
      cancelled = true;
      session.current?.cancel();
      session.current = null;
    };
  }, [attempt]);

  useEffect(
    () => () => {
      if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
    },
    [],
  );

  // Level meter + elapsed time while recording.
  const recording = phase.kind === "recording";
  useEffect(() => {
    if (!recording) return;
    const started = recEnv.current.now();
    let raf = 0;
    const tick = () => {
      setLevel(session.current?.level() ?? 0);
      setElapsed(recEnv.current.now() - started);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [recording]);

  /** Releases the microphone, then closes (also covers parents that keep `open` true). */
  const close = () => {
    session.current?.cancel();
    session.current = null;
    onClose();
  };

  const stop = async () => {
    const s = session.current;
    if (!s) return;
    session.current = null;
    try {
      const rec = await s.stop();
      if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
      lastUrl.current = rec.url;
      setLevel(0);
      setPhase({ kind: "review", recording: rec });
    } catch {
      setPhase({ kind: "error" });
    }
  };

  const insert = async (rec: Recording) => {
    if (!onInsert) return;
    setSaveFailed(false);
    setPhase({ kind: "saving", recording: rec });
    const ok = await onInsert(rec);
    if (ok) onClose();
    else {
      setSaveFailed(true);
      setPhase({ kind: "review", recording: rec });
    }
  };

  const retry = () => {
    setPhase({ kind: "starting" });
    setSaveFailed(false);
    setAttempt((a) => a + 1);
  };

  switch (phase.kind) {
    case "starting":
      return (
        <div className="flex flex-col gap-3">
          <p role="status" className="text-reading text-label-2">
            {S.starting}
          </p>
          <div className="flex justify-end">
            <Button variant="plain" onClick={close}>
              {S.cancel}
            </Button>
          </div>
        </div>
      );
    case "recording":
      return (
        <div className="flex flex-col gap-3">
          <div data-tile="" className={cx(TILE_ON_SHEET, TILE_PADDING.md, "flex flex-col gap-3")}>
            <div className="flex items-center gap-2">
              <Mic aria-hidden className="text-danger-text" />
              <span className="flex-1 text-reading text-label">{S.recording}</span>
              <span
                className="text-reading text-label-2 tabular-nums"
                aria-label={S.elapsed(formatElapsed(elapsed))}
              >
                {formatElapsed(elapsed)}
              </span>
            </div>
            {/* The track takes the stronger fill so it stays visible on the sheet tile (--fill-3). */}
            <div
              role="meter"
              aria-label={S.level}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(level * 100)}
              className="h-2 overflow-hidden rounded-full bg-fill-1"
            >
              {/* Transform only, no transition: the meter is data, so it needs no Reduce Motion variant. */}
              <div
                className="h-full origin-left rounded-full bg-accent rtl:origin-right"
                style={{ transform: `scaleX(${level.toFixed(3)})` }}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="plain" onClick={close}>
              {S.cancel}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                void stop();
              }}
            >
              <Square aria-hidden className="fill-current" />
              {S.stop}
            </Button>
          </div>
        </div>
      );
    case "review":
    case "saving": {
      const busy = phase.kind === "saving";
      const rec = phase.recording;
      return (
        <div className="flex flex-col gap-3">
          <div data-tile="" className={cx(TILE_ON_SHEET, TILE_PADDING.md, "flex flex-col gap-3")}>
            <p className="text-reading text-label-2">
              {mode === "compare" ? S.reviewVoice : S.review}
            </p>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <audio controls src={rec.url} aria-label={S.playback} className="w-full" />
            {saveFailed && (
              <p role="alert" className="text-ui text-danger-text">
                {S.saveFailed}
              </p>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {mode === "compare" && onPlayCard && (
              <Button variant="plain" onClick={onPlayCard}>
                <Play aria-hidden />
                {S.playCard}
              </Button>
            )}
            <Button variant="plain" disabled={busy} onClick={retry}>
              {S.retry}
            </Button>
            <Button
              variant={mode === "compare" ? "primary" : "plain"}
              disabled={busy}
              onClick={close}
            >
              {mode === "compare" ? S.close : S.discard}
            </Button>
            {mode === "insert" && (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  void insert(rec);
                }}
              >
                {busy ? S.saving : S.insert}
              </Button>
            )}
          </div>
        </div>
      );
    }
    case "denied":
    case "unavailable":
    case "error": {
      const k = phase.kind;
      const copy = k === "denied" ? S.denied : k === "unavailable" ? S.unavailable : S.failed;
      return (
        <Notice
          icon={k === "error" ? <AlertCircle aria-hidden /> : <MicOff aria-hidden />}
          title={copy.title}
          body={copy.body}
        >
          <div className="flex gap-2 pt-1">
            <Button variant={k === "unavailable" ? "primary" : "plain"} onClick={close}>
              {S.close}
            </Button>
            {k !== "unavailable" && (
              <Button variant="primary" onClick={retry}>
                {S.tryAgain}
              </Button>
            )}
          </div>
        </Notice>
      );
    }
  }
}
