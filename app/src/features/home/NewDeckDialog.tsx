/** New Deck (⌘⇧N): a name field; "::" nests it. Submits on Return. */
import { useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Dialog, DialogClose } from "../../design/primitives/Dialog";
import { TextField } from "../../design/primitives/TextField";
import { STRINGS } from "./strings";

export interface NewDeckDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Resolves true when the deck was created (the dialog closes). */
  onCreate: (name: string) => Promise<boolean>;
}

export function NewDeckDialog({ open, onOpenChange, onCreate }: NewDeckDialogProps) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = name.trim() !== "";

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const ok = await onCreate(name.trim());
    setBusy(false);
    if (ok) {
      setName("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setName("");
        onOpenChange(next);
      }}
      size="sm"
      title={STRINGS.newDeck.title}
      description={STRINGS.newDeck.description}
      footer={
        <>
          <DialogClose>
            <Button>{STRINGS.newDeck.cancel}</Button>
          </DialogClose>
          <Button
            variant="primary"
            disabled={!valid}
            loading={busy}
            onClick={() => {
              void submit();
            }}
          >
            {STRINGS.newDeck.create}
          </Button>
        </>
      }
    >
      <TextField
        aria-label={STRINGS.newDeck.nameLabel}
        placeholder={STRINGS.newDeck.placeholder}
        value={name}
        onValueChange={setName}
        spellCheck={false}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void submit();
          }
        }}
      />
    </Dialog>
  );
}
