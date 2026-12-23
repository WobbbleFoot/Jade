/**
 * CSV/TSV import options (P08.06): delimiter, HTML, note type, deck, duplicate handling, global
 * tags, a column → field mapping table and a preview of the first rows. Changing the delimiter
 * or note type asks core for fresh metadata (it re-guesses the mapping) and keeps the choices
 * made so far; other edits are local.
 */
import { type ReactNode, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FIELD_LABEL, FIELD_LAYOUT, FORM_SECTION_HEADER } from "../../design/primitives/Field";
import { Skeleton } from "../../design/primitives/Skeleton";
import { TextField } from "../../design/primitives/TextField";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import { cx } from "../../design/primitives/cx";
import type {
  CsvDelimiter,
  CsvDupeResolution,
  CsvMetadata,
  CsvRoleColumns,
  NotetypeId,
} from "../../ipc/bindings";
import type { TransferApi } from "./api";
import { Group, SelectRow, ToggleRow } from "./controls";
import {
  columnNumber,
  CSV_ROLES,
  type CsvChoices,
  type CsvRole,
  csvReady,
  hasNoDeck,
  isNotUtf8,
  keepChoices,
  keptColumns,
  mapField,
  mapRole,
  NO_COLUMNS,
} from "./logic";
import { useLoad } from "./shared";
import { STRINGS } from "./strings";

const T = STRINGS.csv;
const DELIMITERS: CsvDelimiter[] = ["tab", "comma", "semicolon", "pipe", "colon", "space"];
const DUPES: CsvDupeResolution[] = ["update", "preserve", "duplicate"];
const PREVIEW_ROWS = 5;
const NONE = "none";

const toColumn = (v: string): number | null => (v === NONE ? null : Number(v));
const fromColumn = (c: number | null): string => (c === null ? NONE : String(c));

export function CsvOptions({
  path,
  api,
  footer,
}: {
  path: string;
  api: TransferApi;
  /** Renders the sheet footer; `meta` is `null` until the import is ready to run. */
  footer: (meta: CsvMetadata | null) => ReactNode;
}) {
  const [delimiter, setDelimiter] = useState<CsvDelimiter | null>(null);
  const [notetypeId, setNotetypeId] = useState<NotetypeId | null>(null);
  /** The special columns kept for another note type; `null` leaves them to the file's header. */
  const [columns, setColumns] = useState<CsvRoleColumns | null>(null);
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([path, delimiter, notetypeId, columns, retry]);
  const loaded = useLoad(key, () => api.importCsvMetadata(path, delimiter, notetypeId, columns));
  const [edited, setEdited] = useState<{ key: string; meta: CsvMetadata } | null>(null);
  const [choices, setChoices] = useState<CsvChoices | null>(null);

  const decks = useLoad("decks", () => api.decksGetAll());
  const notetypes = useLoad("notetypes", () => api.notetypesNames());

  /** The metadata as chosen so far, over what core gave. */
  const withEdits = (data: CsvMetadata) =>
    edited?.key === key ? edited.meta : choices ? keepChoices(data, choices) : data;
  // The file's deck column was taken away and no deck picked: the cards go to the current deck.
  // Core knows which one that is, and the sheet has to show it.
  const noDeck = loaded?.state === "ok" && hasNoDeck(withEdits(loaded.data));
  const [deckRetry, setDeckRetry] = useState(0);
  const currentDeck = useLoad(noDeck ? `${key} ${String(deckRetry)}` : null, () =>
    api.importCsvMetadata(path, delimiter, notetypeId, NO_COLUMNS),
  );

  if (loaded === null || loaded.state === "loading") {
    return (
      <>
        <div role="status" className="flex flex-col gap-2" aria-busy="true" aria-label={T.loading}>
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
        {footer(null)}
      </>
    );
  }
  const error =
    loaded.state === "error"
      ? loaded.error
      : currentDeck?.state === "error"
        ? currentDeck.error
        : null;
  if (loaded.state === "error" || error !== null) {
    return (
      <>
        <div role="alert" data-error-kind={error?.kind}>
          <EmptyState
            size="inline"
            title={STRINGS.common.errorTitle}
            description={
              error && isNotUtf8(error) ? STRINGS.import.notUtf8 : STRINGS.import.errorBody
            }
            action={
              <Button
                onClick={() => {
                  // Only the deck is asked for again: a new `key` would drop the user's mapping.
                  (noDeck ? setDeckRetry : setRetry)((n) => n + 1);
                }}
              >
                {STRINGS.common.retry}
              </Button>
            }
          />
        </div>
        {footer(null)}
      </>
    );
  }

  const offered = loaded.data;
  const mapped = withEdits(offered);
  const meta =
    currentDeck?.state === "ok" ? { ...mapped, deckId: currentDeck.data.deckId } : mapped;
  const update = (next: CsvMetadata) => {
    setEdited({ key, meta: next });
  };
  /** The metadata is about to be asked for again: remember what was chosen. */
  const keep = (chosen: CsvMetadata, kept: CsvRoleColumns | null) => {
    setChoices({ offered, chosen });
    setColumns(kept);
    setEdited(null);
  };

  const deckOptions =
    decks?.state === "ok"
      ? decks.data
          .filter((d) => d.kind.normal !== undefined)
          .map((d) => ({ value: String(d.id), label: d.name }))
      : [];
  const notetypeOptions =
    notetypes?.state === "ok"
      ? notetypes.data.map((n) => ({ value: String(n.id), label: n.name }))
      : [];

  return (
    <>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
        <Group title={T.section}>
          <SelectRow
            label={T.delimiter}
            value={meta.delimiter}
            options={DELIMITERS.map((d) => ({ value: d, label: T.delimiters[d] }))}
            onChange={(v) => {
              if (v === meta.delimiter) return;
              // The file splits differently: the special columns no longer mean anything.
              keep(meta, null);
              setDelimiter(v);
            }}
          />
          <SelectRow
            label={T.notetype}
            value={meta.notetypeId === null ? null : String(meta.notetypeId)}
            options={notetypeOptions}
            onChange={(v) => {
              // One note type for every row: a column naming each row's no longer applies.
              const chosen = { ...meta, notetypeColumn: null };
              if (Number(v) === meta.notetypeId) {
                update(chosen);
                return;
              }
              keep(chosen, keptColumns({ offered, chosen }));
              setNotetypeId(Number(v));
            }}
          />
          <SelectRow
            label={T.deck}
            value={meta.deckId === null ? null : String(meta.deckId)}
            options={deckOptions}
            onChange={(v) => {
              update({ ...meta, deckId: Number(v) });
            }}
          />
          <SelectRow
            label={T.dupes}
            value={meta.dupeResolution}
            options={DUPES.map((d) => ({ value: d, label: T.dupeResolution[d] }))}
            onChange={(v) => {
              update({ ...meta, dupeResolution: v });
            }}
          />
          <ToggleRow
            label={T.isHtml}
            checked={meta.isHtml}
            onChange={(v) => {
              update({ ...meta, isHtml: v });
            }}
          />
          <div className={FIELD_LAYOUT.row}>
            <span aria-hidden="true" className={FIELD_LABEL.row}>
              {T.globalTags}
            </span>
            <TextField
              key={key}
              size="sm"
              aria-label={T.globalTags}
              placeholder={T.globalTagsHint}
              defaultValue={meta.globalTags.join(" ")}
              onValueChange={(v) => {
                update({ ...meta, globalTags: v.split(/\s+/).filter(Boolean) });
              }}
              className="max-w-64 min-w-40"
            />
          </div>
        </Group>
        <Mapping meta={meta} notetypeId={meta.notetypeId} api={api} onChange={update} />
        <Preview meta={meta} />
      </div>
      {!csvReady(meta) && (
        <p role="status" className="text-ui text-warning-text">
          {T.firstFieldRequired}
        </p>
      )}
      {footer(csvReady(meta) && currentDeck?.state !== "loading" ? meta : null)}
    </>
  );
}

function Mapping({
  meta,
  notetypeId,
  api,
  onChange,
}: {
  meta: CsvMetadata;
  notetypeId: NotetypeId | null;
  api: TransferApi;
  onChange: (m: CsvMetadata) => void;
}) {
  const notetype = useLoad(notetypeId === null ? null : `nt:${notetypeId}`, () =>
    notetypeId === null
      ? Promise.resolve({ status: "ok" as const, data: null })
      : api.notetypesGet(notetypeId),
  );
  const fieldNames =
    notetype?.state === "ok" && notetype.data
      ? notetype.data.fields.map((f) => f.name)
      : meta.fieldColumns.map((_, i) => `${T.target} ${i + 1}`);
  const columns = [
    { value: NONE, label: T.nothing },
    ...meta.columnLabels.map((l, i) => ({
      value: String(columnNumber(i)),
      label: T.column(i, l),
    })),
  ];
  // Without labels (no header row), still offer one entry per previewed column.
  const width = Math.max(meta.columnLabels.length, ...meta.preview.map((r) => r.length));
  for (let i = meta.columnLabels.length; i < width; i++) {
    columns.push({ value: String(columnNumber(i)), label: T.column(i, "") });
  }
  // Core maps the fields itself while a column names each row's note type (see `csvReady`).
  const mapped = meta.notetypeColumn === null ? meta.fieldColumns : [];

  return (
    <Group title={T.mapping} footer={T.mappingHint}>
      {mapped.map((c, i) => (
        <SelectRow
          key={`f${i}`}
          label={fieldNames[i] ?? `${T.target} ${i + 1}`}
          value={fromColumn(c)}
          options={columns}
          onChange={(v) => {
            onChange(mapField(meta, i, toColumn(v)));
          }}
        />
      ))}
      {CSV_ROLES.map((role: CsvRole) => (
        <SelectRow
          key={role}
          label={T.roles[role]}
          value={fromColumn(meta[role])}
          options={columns}
          onChange={(v) => {
            onChange(mapRole(meta, role, toColumn(v)));
          }}
        />
      ))}
    </Group>
  );
}

function Preview({ meta }: { meta: CsvMetadata }) {
  const rows = meta.preview.slice(0, PREVIEW_ROWS);
  const width = Math.max(meta.columnLabels.length, ...rows.map((r) => r.length), 0);
  const cols = Array.from({ length: width }, (_, i) => i);
  return (
    <section className="flex flex-col">
      <h3 className={FORM_SECTION_HEADER}>{T.preview}</h3>
      {rows.length === 0 ? (
        <p className="px-6 text-fine text-label-2">{T.previewEmpty}</p>
      ) : (
        // A plain table on tokens, not the shared `Table`: that is a virtualised grid with
        // selection and sorting, and this is five read-only rows (as FsrsOptions' small table).
        <div data-tile="" className={cx(TILE_ON_SHEET, "max-h-48 overflow-auto px-3")}>
          <table className="w-full border-collapse text-start text-ui">
            <caption className="sr-only">{T.preview}</caption>
            {/* Opaque behind the sticky head: the sheet colour under the tile's fill. */}
            <thead className="sticky top-0 bg-elevated">
              <tr>
                {cols.map((i) => (
                  <th
                    key={i}
                    scope="col"
                    className="bg-fill-3 px-3 py-2 text-start font-semibold whitespace-nowrap text-label-2"
                  >
                    {T.column(i, meta.columnLabels[i] ?? "")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r} className="border-t border-separator">
                  {cols.map((i) => (
                    <td key={i} className="max-w-48 truncate px-3 py-2 text-label">
                      {row[i] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
