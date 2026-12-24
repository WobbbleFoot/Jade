/**
 * Deck options (P11.11, DESIGN_SYSTEM §5.6): preset picker with "Used by N decks", Save (⌘S)
 * with an unsaved-changes guard, preset actions (Add, Clone, Rename, Delete, Save to All
 * Subdecks) and every option section. Values come from the backend; nothing is computed here.
 */
import { Ellipsis } from "lucide-react";
import { type KeyboardEvent, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert, Dialog } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { IconButton } from "../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator } from "../../design/primitives/Menu";
import { Select } from "../../design/primitives/Select";
import { TextField } from "../../design/primitives/TextField";
import type { DeckId } from "../../ipc/bindings";
import { commitField, useLeaveGuard } from "../../platform/leave";
import { Loading } from "../maintenance/shared";
import { fullDeckPath } from "../study/deck-path";
import {
  defaultApi,
  type DeckOptionsController,
  type OptionsApi,
  type SaveNote,
  type TodaySource,
  UNKNOWN_TODAY,
  useDeckOptions,
} from "./api";
import { CustomScript } from "./CustomScript";
import { FsrsOptions } from "./FsrsOptions";
import { uniquePresetName } from "./logic";
import { UnreadableContext } from "./rows";
import {
  Advanced,
  Audio,
  Burying,
  DailyLimits,
  DisplayOrder,
  EasyDays,
  Lapses,
  NewCards,
  Timers,
} from "./sections";
import { STRINGS } from "./strings";

/** `failed`: an Add from this dialog failed (its error shows in the dialog until the next try). */
type NameDialog = null | { kind: "add" | "clone" | "rename"; value: string; failed?: boolean };

/**
 * "Save changes?" before unsaved options are lost. While a save runs it still lands, so "your
 * changes will be lost" is false, and what was asked for happens when it ends: the buttons wait,
 * and Escape does nothing.
 */
function SaveQuestion({
  open,
  busy,
  canSave = true,
  onCancel,
  onDiscard,
  onSave,
}: {
  open: boolean;
  busy: boolean;
  /** False while there are no options on hand to save (they are being read, or can't be). */
  canSave?: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const s = STRINGS.guard;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      size="sm"
      title={s.title}
      description={s.body}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onDiscard}>
            {s.discard}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={onCancel}>
            {s.cancel}
          </Button>
          <Button variant="primary" disabled={busy || !canSave} onClick={onSave}>
            {s.save}
          </Button>
        </>
      }
    />
  );
}

function PresetBar({
  c,
  title,
  onClose,
}: {
  c: DeckOptionsController;
  /** The window's heading, which takes focus from a Save that turned disabled. */
  title: RefObject<HTMLHeadingElement | null>;
  onClose?: (() => void) | undefined;
}) {
  const s = STRINGS.preset;
  const [dialog, setDialog] = useState<NameDialog>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [guard, setGuard] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  // Save turns disabled once everything is saved. If it has focus, the heading takes it before the
  // browser drops it to the page (WCAG 2.4.3): a held Enter presses nothing there.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.disabled && bar.current?.contains(active))
      title.current?.focus({ preventScroll: true });
  }, [c.savable, c.busy, title]);
  const presets = c.loaded?.presets ?? [];
  const preset = c.preset;
  if (!preset) return null;

  const submitName = async () => {
    if (!dialog) return;
    const name = dialog.value.trim();
    if (name === "") return;
    if (dialog.kind === "rename") {
      c.rename(name);
      setDialog(null);
      return;
    }
    // Closes only once the Add landed: a refused second Enter (an Add already runs) or a failed
    // Add keeps the dialog and the name.
    if (await c.add(name, dialog.kind === "clone" ? preset : undefined)) setDialog(null);
    else setDialog((d) => (d ? { ...d, failed: true } : d));
  };
  // This dialog's Add failed. A refused Enter also sets `failed`, but the running Add has cleared
  // the error, so nothing shows unless that Add fails too; a retry clears it again.
  const addFailed = dialog?.failed === true && c.error !== null;

  const all = presets.map((p) => p.config);
  // Actions that change the preset list wait for a running action, and for a fresh list after a
  // re-read failed (a second Add would duplicate the one that landed).
  const locked = c.busy !== null || c.stale;
  return (
    <div
      ref={bar}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-separator px-5 py-3"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span id="deck-options-preset" className="text-ui text-label">
          {s.label}
        </span>
        <Select
          aria-labelledby="deck-options-preset"
          options={presets.map((p) => ({
            value: String(p.config.id),
            label: c.preset?.id === p.config.id ? preset.name : p.config.name,
          }))}
          value={String(preset.id)}
          onValueChange={(v) => {
            c.select(Number(v));
          }}
        />
        <span className="text-fine text-label-2">{s.usedBy(c.useCount)}</span>
        {c.dirty && (
          <span className="text-fine text-label-2" role="status">
            {STRINGS.guard.unsaved}
          </span>
        )}
      </div>
      <Menu
        label={s.actions}
        align="end"
        trigger={
          <IconButton label={s.actions} variant="plain">
            <Ellipsis aria-hidden />
          </IconButton>
        }
      >
        <MenuItem
          disabled={locked}
          onSelect={() => {
            setDialog({ kind: "add", value: uniquePresetName(s.newName, all) });
          }}
        >
          {s.add}
        </MenuItem>
        <MenuItem
          disabled={locked}
          onSelect={() => {
            setDialog({ kind: "clone", value: uniquePresetName(s.copyOf(preset.name), all) });
          }}
        >
          {s.clone}
        </MenuItem>
        <MenuItem
          onSelect={() => {
            setDialog({ kind: "rename", value: preset.name });
          }}
        >
          {s.rename}
        </MenuItem>
        <MenuItem
          disabled={preset.id === 1 || locked}
          destructive
          onSelect={() => {
            setConfirmRemove(true);
          }}
        >
          {s.remove}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          disabled={locked}
          onSelect={() => {
            void c.save(true);
          }}
        >
          {s.saveSubdecks}
        </MenuItem>
      </Menu>
      {onClose && (
        <Button
          variant="secondary"
          onClick={() => {
            if (c.unsaved) setGuard(true);
            else onClose();
          }}
        >
          {STRINGS.guard.cancel}
        </Button>
      )}
      <Button
        variant="primary"
        // Rescheduling is part of a save: Save keeps focus until all of it is done.
        loading={c.busy === "saving" || c.busy === "rescheduling"}
        disabled={!c.savable || c.busy !== null || c.saveBlocked}
        onClick={() => {
          void c.save();
        }}
      >
        {s.save}
      </Button>

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        size="sm"
        title={dialog ? s[`${dialog.kind}Title`] : ""}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setDialog(null);
              }}
            >
              {s.cancel}
            </Button>
            <Button
              variant="primary"
              loading={c.busy === "adding"}
              disabled={!dialog || dialog.value.trim() === ""}
              onClick={() => {
                void submitName();
              }}
            >
              {dialog ? s.confirm[dialog.kind] : ""}
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1 text-ui text-label">
          {s.nameLabel}
          <TextField
            value={dialog?.value ?? ""}
            invalid={dialog?.value.trim() === ""}
            onValueChange={(value) => {
              setDialog((d) => (d ? { ...d, value } : d));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitName();
            }}
          />
        </label>
        {/* The page behind the dialog is inert, so an Add's error is shown here. */}
        {addFailed && (
          <p role="alert" className="text-ui text-danger-text">
            {STRINGS.window.saveFailed}
          </p>
        )}
      </Dialog>

      <Alert
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        destructive
        title={s.removeTitle(preset.name)}
        message={s.removeBody(c.useCount)}
        confirmLabel={s.removeConfirm}
        cancelLabel={s.cancel}
        onConfirm={async () => {
          await c.remove();
        }}
      />

      {onClose && (
        <SaveQuestion
          open={guard}
          busy={c.busy !== null}
          onCancel={() => {
            setGuard(false);
          }}
          onDiscard={() => {
            c.discard();
            setGuard(false);
            onClose();
          }}
          onSave={() => {
            void c.save().then((ok) => {
              setGuard(false);
              if (ok) onClose();
            });
          }}
        />
      )}
    </div>
  );
}

/** The save bar's sentence for a failed action, from what the save said did not land. */
function barText(note: SaveNote | null, rescheduleFailed: boolean): string {
  const w = STRINGS.window;
  if (note !== null) {
    return rescheduleFailed ? `${w.notes[note]} ${w.rescheduleAlso}` : w.notes[note];
  }
  return rescheduleFailed ? w.rescheduleFailed : w.saveFailed;
}

export function DeckOptions({
  deckId,
  api = defaultApi,
  today = UNKNOWN_TODAY,
  reopened,
  onClose,
}: {
  deckId: DeckId;
  api?: OptionsApi;
  /** Today's day number for today-only limits (see `TodaySource`). */
  today?: TodaySource;
  /** How often the window was opened again for this deck (see `useDeckOptions`). */
  reopened?: number;
  /** Shows a Cancel button guarded by "Save changes?" when there are unsaved edits. */
  onClose?: () => void;
}) {
  const c = useDeckOptions(api, deckId, today, reopened);
  // The steps and the FSRS parameters commit on blur.
  const leave = useLeaveGuard(c.unsaved, {
    busy: c.busy !== null,
    onDiscard: c.discard,
    commitsOnBlur: true,
  });
  const [saving, setSaving] = useState(false);
  return (
    <>
      <OptionsView api={api} c={c} onClose={onClose} />
      {/* Closing the window, or opening it for another deck (`leaving`), whatever is on screen. It
          stays up while its own Save runs; a landed Save lets the request go on by itself. */}
      <SaveQuestion
        open={leave.open || saving}
        busy={c.busy !== null}
        canSave={c.loaded !== null}
        onCancel={leave.keep}
        onDiscard={leave.discard}
        onSave={() => {
          setSaving(true);
          void c.save().then((ok) => {
            setSaving(false);
            if (!ok) leave.keep();
          });
        }}
      />
    </>
  );
}

/** The options, or their loading or error view. */
function OptionsView({
  api,
  c,
  onClose,
}: {
  api: OptionsApi;
  c: DeckOptionsController;
  onClose: (() => void) | undefined;
}) {
  const w = STRINGS.window;
  const title = useRef<HTMLHeadingElement>(null);
  // As it is after the field being edited has committed.
  const latest = useRef(c);
  useLayoutEffect(() => {
    latest.current = c;
  });

  if (c.state.state === "error") {
    return (
      <div
        role="alert"
        data-error-kind={c.state.error.kind}
        className="flex h-full w-full flex-1 flex-col justify-center bg-window"
      >
        <EmptyState
          title={w.errorTitle}
          description={w.errorBody}
          action={
            <Button
              onClick={() => {
                void c.reload();
              }}
            >
              {w.retry}
            </Button>
          }
        />
      </div>
    );
  }
  if (!c.preset || !c.deck) {
    return (
      <div className="flex h-full w-full flex-1 flex-col bg-window">
        <Loading label={w.loading} />
      </div>
    );
  }

  const inner = c.preset.inner;
  const edit = c.editInner;
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      commitField();
      // The FSRS parameters' field is built anew when they change: focus must stay in the page.
      if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
      const now = latest.current;
      // A script over the cap is not blocked here: Save says why it wrote nothing.
      if (now.savable && now.busy === null) void now.save();
    }
  };

  return (
    // The ⌘S handler listens on the window content; the controls inside stay focusable.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-window"
      onKeyDown={onKeyDown}
    >
      <PresetBar c={c} title={title} onClose={onClose} />
      {(c.error !== null || c.stale) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-separator px-5 py-2">
          {/* The first error of an action wins; a failed re-read after a landed write says so. */}
          <p role="alert" className="min-w-0 flex-1 text-ui text-danger-text">
            {c.error ? barText(c.saveNote, c.rescheduleFailed) : w.reloadFailed}
          </p>
          {c.stale && (
            <Button
              size="sm"
              variant="secondary"
              loading={c.busy === "reloading"}
              disabled={c.busy !== null}
              onClick={() => {
                void c.retryRefresh();
              }}
            >
              {w.reload}
            </Button>
          )}
        </div>
      )}
      <div className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-5">
          {/* The window's only title (the native title bar names the window kind, not the
              deck), at the size of Settings' tab titles (§5.6, §5.9). */}
          <h1 ref={title} tabIndex={-1} className="text-section-title text-label">
            {w.title(fullDeckPath(c.deck.name))}
          </h1>
          {/* Remount sections when the preset changes, or the edits are dropped, so the text
              fields start again. */}
          <div key={`${c.preset.id}-${c.generation}`} className="flex flex-col gap-6">
            <UnreadableContext value={c.markUnreadable}>
              <DailyLimits c={c} />
              <NewCards inner={inner} edit={edit} />
              <Lapses inner={inner} edit={edit} />
              <DisplayOrder inner={inner} edit={edit} />
              <FsrsOptions api={api} c={c} inner={inner} edit={edit} />
              <Burying inner={inner} edit={edit} />
              <Audio inner={inner} edit={edit} />
              <Timers inner={inner} edit={edit} />
              <EasyDays inner={inner} edit={edit} />
              <Advanced inner={inner} edit={edit} />
            </UnreadableContext>
          </div>
          {/* Collection-wide, so outside the per-preset remount: caret, scroll and undo stay. */}
          {/* Read-only for the whole save, its reschedule included. */}
          <CustomScript
            script={c.script}
            saving={c.busy === "saving" || c.busy === "rescheduling"}
          />
        </div>
      </div>
    </div>
  );
}
