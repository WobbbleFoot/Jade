/**
 * Export one deck (and its children) as an .apkg (P12.08). The core does the export through
 * `exportApkg`; there is no native save dialog command yet (CCR), so the path is typed.
 */
import { useRef, useState } from "react";
import { Button } from "../../../design/primitives/Button";
import { Checkbox } from "../../../design/primitives/Checkbox";
import { cx } from "../../../design/primitives/cx";
import { Dialog } from "../../../design/primitives/Dialog";
import { TextField } from "../../../design/primitives/TextField";
import { TILE_ON_SHEET } from "../../../design/primitives/Tile";
import { type AppError, commands, type Deck } from "../../../ipc/bindings";
import { newJobId } from "../../maintenance/api";
import { DEFAULT_EXPORT, type ExportChoices, exportOptionsFor, normaliseExportPath } from "./logic";
import { EXTRAS } from "./strings";

/** The export choices, in order, with the string each is labelled by. */
const OPTIONS = [
  ["withScheduling", "scheduling"],
  ["withMedia", "media"],
  ["withDeckConfigs", "deckConfigs"],
  ["legacy", "legacy"],
] as const satisfies readonly (readonly [keyof ExportChoices, keyof typeof EXTRAS.export])[];

/** A row of the group: the list-row height, text 24 px in (half the tile's inset, half the row's). */
const OPTION_ROW = "min-h-(--row-list) px-3 py-2";

export type ExportApi = Pick<typeof commands, "exportApkg" | "jobsNewId">;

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

  // Set before the first await, so a second Enter in the same tick cannot start a second export.
  const inFlight = useRef(false);

  const submit = async () => {
    setTouched(true);
    if (empty || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const id = await newJobId(api);
    const r =
      id.status === "error"
        ? id
        : await api
            .exportApkg(normaliseExportPath(path), exportOptionsFor(deck.id, choices), id.data)
            .catch((x: unknown): { status: "error"; error: AppError } => ({
              status: "error",
              error: { kind: "Internal", message: String(x) },
            }));
    inFlight.current = false;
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
        <label className="flex flex-col gap-1 text-ui text-label">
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
          <p role="alert" className="text-ui text-danger-text">
            {s.pathRequired}
          </p>
        )}
        {/* The options are one group (§3): a tile on the dialog, hairlines between rows. */}
        <div
          data-tile=""
          className={cx(TILE_ON_SHEET, "flex flex-col divide-y divide-separator px-3")}
        >
          {OPTIONS.map(([key, label]) => (
            <Checkbox
              key={key}
              className={OPTION_ROW}
              label={s[label]}
              checked={choices[key]}
              onCheckedChange={toggle(key)}
            />
          ))}
        </div>
        {error && (
          <p role="alert" className="text-ui text-danger-text">
            {s.failed}
          </p>
        )}
      </div>
    </Dialog>
  );
}
