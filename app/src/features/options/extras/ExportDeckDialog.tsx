/**
 * Export one deck (and its children) as an .apkg (P12.08). The core does the export through
 * `exportApkg`; there is no native save dialog command yet (CCR), so the path is typed.
 */
import { useState } from "react";
import { Button } from "../../../design/primitives/Button";
import { Checkbox } from "../../../design/primitives/Checkbox";
import { Dialog } from "../../../design/primitives/Dialog";
import { TextField } from "../../../design/primitives/TextField";
import { type AppError, commands, type Deck } from "../../../ipc/bindings";
import { newJobId } from "../../maintenance/api";
import { DEFAULT_EXPORT, type ExportChoices, exportOptionsFor, normaliseExportPath } from "./logic";
import { EXTRAS } from "./strings";

export type ExportApi = Pick<typeof commands, "exportApkg">;

export function ExportDeckDialog({
  deck,
  open,
  onOpenChange,
  onDone,
  api = commands,
}: {
  deck: Deck;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: (notes: number) => void;
  api?: ExportApi;
}) {
  const s = EXTRAS.export;
  const [path, setPath] = useState("");
  const [choices, setChoices] = useState<ExportChoices>(DEFAULT_EXPORT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [touched, setTouched] = useState(false);
  const empty = path.trim() === "";

  const submit = async () => {
    setTouched(true);
    if (empty) return;
    setBusy(true);
    setError(null);
    const r = await api
      .exportApkg(normaliseExportPath(path), exportOptionsFor(deck.id, choices), newJobId())
      .catch((x: unknown): { status: "error"; error: AppError } => ({
        status: "error",
        error: { kind: "Internal", message: String(x) },
      }));
    setBusy(false);
    if (r.status === "error") {
      setError(r.error);
      return;
    }
    onOpenChange(false);
    onDone?.(r.data);
  };

  const toggle = (key: keyof ExportChoices) => (v: boolean) => {
    setChoices((c) => ({ ...c, [key]: v }));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={s.title(deck.name)}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {s.cancel}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={busy}
            onClick={() => {
              void submit();
            }}
          >
            {s.confirm}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-body text-label">
          {s.path}
          <TextField
            value={path}
            placeholder={s.pathHint}
            invalid={touched && empty}
            onValueChange={setPath}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
          />
        </label>
        {touched && empty && (
          <p role="alert" className="text-footnote text-danger-text">
            {s.pathRequired}
          </p>
        )}
        <Checkbox
          label={s.scheduling}
          checked={choices.withScheduling}
          onCheckedChange={toggle("withScheduling")}
        />
        <Checkbox
          label={s.media}
          checked={choices.withMedia}
          onCheckedChange={toggle("withMedia")}
        />
        <Checkbox
          label={s.deckConfigs}
          checked={choices.withDeckConfigs}
          onCheckedChange={toggle("withDeckConfigs")}
        />
        <Checkbox label={s.legacy} checked={choices.legacy} onCheckedChange={toggle("legacy")} />
        {error && (
          <p role="alert" className="text-callout text-danger-text">
            {s.failed}
          </p>
        )}
      </div>
    </Dialog>
  );
}
