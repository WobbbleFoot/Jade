/**
 * The deck page's ••• (DESIGN_SYSTEM §5.2; owner, 2026-12-03: "A ••• More menu (Recommended)"):
 * Statistics, Edit Description…, Export…, then Rename…; and the two sheets it opens. Export goes
 * through the app's one export path (`ExportSheet`); the description editor is P12.08's.
 */
import { BarChart3, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert, Dialog, DialogClose } from "../../design/primitives/Dialog";
import { FormField } from "../../design/primitives/Field";
import { IconButton } from "../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator } from "../../design/primitives/Menu";
import { TextField } from "../../design/primitives/TextField";
import type { DeckId } from "../../ipc/bindings";
import { leaving, useLeaveGuard } from "../../platform/leave";
import { DeckDescription } from "../options/extras/DeckDescription";
import { STRINGS } from "./strings";

export interface DeckMoreMenuProps {
  /** The deck's own name (the leaf), for the button's label. */
  name: string;
  /** Filtered decks have no description of their own to edit. */
  filtered: boolean;
  onStats: () => void;
  onDescription: () => void;
  onExport: () => void;
  onRename: () => void;
}

export function DeckMoreMenu({
  name,
  filtered,
  onStats,
  onDescription,
  onExport,
  onRename,
}: DeckMoreMenuProps) {
  return (
    <Menu
      label={STRINGS.more.menu}
      align="start"
      trigger={
        <IconButton label={STRINGS.more.label(name)}>
          <MoreHorizontal />
        </IconButton>
      }
    >
      <MenuItem icon={<BarChart3 />} onSelect={onStats}>
        {STRINGS.more.stats}
      </MenuItem>
      {!filtered && <MenuItem onSelect={onDescription}>{STRINGS.more.description}</MenuItem>}
      <MenuItem onSelect={onExport}>{STRINGS.more.export}</MenuItem>
      <MenuSeparator />
      <MenuItem onSelect={onRename}>{STRINGS.more.rename}</MenuItem>
    </Menu>
  );
}

export interface RenameDeckDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The deck's own name (the leaf); "::" in the new name nests it, as on the Decks page. */
  name: string;
  /** Resolves true when the deck was renamed (the dialog closes). */
  onRename: (leaf: string) => Promise<boolean>;
}

export function RenameDeckDialog({ open, onOpenChange, name, onRename }: RenameDeckDialogProps) {
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const next = value.trim();
  const valid = next !== "" && next !== name;

  // Each opening starts from the deck's name: the page opens the sheet by setting `open`, which
  // never calls `onOpenChange(true)`, and the dialog stays mounted between openings.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValue(name);
      setFailed(false);
    }
  }

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setFailed(false);
    // A rejected call (IPC down) is a failure like any other: never a spinner that never stops.
    const ok = await onRename(next).then(
      (done) => done,
      () => false,
    );
    setBusy(false);
    if (ok) onOpenChange(false);
    else setFailed(true);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={STRINGS.rename.title}
      description={STRINGS.rename.hint}
      footer={
        <>
          <DialogClose>
            <Button>{STRINGS.rename.cancel}</Button>
          </DialogClose>
          <Button
            variant="primary"
            disabled={!valid}
            loading={busy}
            onClick={() => {
              void submit();
            }}
          >
            {STRINGS.rename.save}
          </Button>
        </>
      }
    >
      <FormField label={STRINGS.rename.label} error={failed ? STRINGS.rename.failed : undefined}>
        <TextField
          value={value}
          onValueChange={(v) => {
            setValue(v);
            setFailed(false);
          }}
          spellCheck={false}
          onFocus={(e) => {
            if (e.currentTarget instanceof HTMLInputElement) e.currentTarget.select();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
        />
      </FormField>
    </Dialog>
  );
}

export interface DescriptionSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deckId: DeckId;
}

/**
 * The description editor in a sheet; the page reloads when it closes, so the new text shows.
 * Closing over an unsaved draft (Done, Escape, a click outside) asks first; Keep Editing returns
 * to the sheet with the draft and focus where it was.
 */
export function DescriptionSheet({ open, onOpenChange, deckId }: DescriptionSheetProps) {
  // The editor mounts with each opening and reports its draft from there (clean at first).
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  // One question for the sheet (Done, Escape) and for its window (close, Quit).
  const leave = useLeaveGuard(open && dirty, { busy: open && saving });
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && dirty)
            leaving(() => {
              setDirty(false);
              onOpenChange(false);
            });
          else onOpenChange(next);
        }}
        size="lg"
        title={STRINGS.description.title}
        footer={
          <DialogClose>
            <Button>{STRINGS.description.done}</Button>
          </DialogClose>
        }
      >
        {open && (
          <DeckDescription
            deckId={deckId}
            onDirtyChange={setDirty}
            onSavingChange={setSaving}
            titled={false}
          />
        )}
      </Dialog>
      <Alert
        open={leave.open}
        onOpenChange={(next) => {
          if (!next) leave.keep();
        }}
        title={STRINGS.description.discardTitle}
        message={STRINGS.description.discardMessage}
        confirmLabel={STRINGS.description.discard}
        cancelLabel={STRINGS.description.keepEditing}
        destructive
        onConfirm={leave.discard}
      />
    </>
  );
}
