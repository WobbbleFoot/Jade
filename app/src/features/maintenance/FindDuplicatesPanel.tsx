import { useEffect, useId, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FIELD_LABEL, FIELD_LAYOUT, FormSection } from "../../design/primitives/Field";
import { Select } from "../../design/primitives/Select";
import { TextField } from "../../design/primitives/TextField";
import { toast } from "../../design/primitives/toast-store";
import type { DuplicateGroup } from "../../ipc/bindings";
import { defaultApi, type MaintenanceApi, useAsync } from "./api";
import { ErrorView, ListBox, Loading, Panel } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.duplicates;
const MAX_ROWS = 500;
/** A row's control: a steady width on the right, the full row when the sheet is narrow. */
const CONTROL = "w-72 max-w-full";

export function FindDuplicatesPanel({ api = defaultApi }: { api?: MaintenanceApi }) {
  const ids = { nt: useId(), field: useId(), search: useId() };
  const [notetypes, reloadTypes] = useAsync(() => api.notetypesNames(), true);
  const [chosenNt, setNtId] = useState<string | null>(null);
  // Defaults to the first note type once loaded.
  const firstNt = notetypes.state === "ok" ? notetypes.data[0] : undefined;
  const ntId = chosenNt ?? (firstNt ? String(firstNt.id) : null);
  const [fields, setFields] = useState<string[]>([]);
  const [field, setField] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [groups, find] = useAsync(
    () => api.notesFindDuplicates(Number(ntId), field ?? "", search),
    false,
  );

  // Load the chosen note type's fields.
  useEffect(() => {
    if (ntId === null) return;
    let live = true;
    void api
      .notetypesGet(Number(ntId))
      .then((r) => (r.status === "ok" && r.data ? r.data.fields.map((f) => f.name) : []))
      // A transport failure (not an AppError) leaves the field list empty; Find stays disabled.
      .catch((): string[] => [])
      .then((names) => {
        if (!live) return;
        setFields(names);
        setField(names[0] ?? null);
      });
    return () => {
      live = false;
    };
  }, [api, ntId]);

  const tagAll = async (list: readonly DuplicateGroup[]) => {
    const r = await api.browserAddTags(
      list.flatMap((g) => g.noteIds),
      "duplicate",
    );
    toast.show(
      r.status === "ok"
        ? { title: S.tagged(r.data.output), kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
  };

  if (notetypes.state === "loading") return <Loading label={S.loading} />;
  if (notetypes.state === "error") {
    return <ErrorView error={notetypes.error} onRetry={() => void reloadTypes()} />;
  }
  if (notetypes.state === "ok" && notetypes.data.length === 0) {
    return <EmptyState size="inline" title={S.noNotetypes} />;
  }
  const types = notetypes.state === "ok" ? notetypes.data : [];

  return (
    <Panel
      intro={S.intro}
      footer={
        groups.state === "ok" &&
        groups.data.length > 0 && (
          <Button onClick={() => void tagAll(groups.data)}>{S.tagDuplicates}</Button>
        )
      }
    >
      <form
        className="mb-4 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void find();
        }}
      >
        {/* The search fields as a grouped form (§3, §5.11): rows in one tile, inset hairlines. */}
        <FormSection>
          <div className={FIELD_LAYOUT.row}>
            <label htmlFor={ids.nt} className={FIELD_LABEL.row}>
              {S.notetype}
            </label>
            <div className={CONTROL}>
              <Select
                id={ids.nt}
                options={types.map((t) => ({ value: String(t.id), label: t.name }))}
                value={ntId}
                onValueChange={setNtId}
              />
            </div>
          </div>
          <div className={FIELD_LAYOUT.row}>
            <label htmlFor={ids.field} className={FIELD_LABEL.row}>
              {S.field}
            </label>
            <div className={CONTROL}>
              <Select
                id={ids.field}
                options={fields.map((f) => ({ value: f, label: f }))}
                value={field}
                onValueChange={setField}
                disabled={fields.length === 0}
              />
            </div>
          </div>
          <div className={FIELD_LAYOUT.row}>
            <label htmlFor={ids.search} className={FIELD_LABEL.row}>
              {S.search}
            </label>
            <div className={CONTROL}>
              <TextField
                id={ids.search}
                value={search}
                onValueChange={setSearch}
                placeholder={S.searchPlaceholder}
              />
            </div>
          </div>
        </FormSection>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={field === null}>
            {S.find}
          </Button>
        </div>
      </form>
      {groups.state === "idle" && (
        <EmptyState size="inline" title={S.idleTitle} description={S.idleBody} />
      )}
      {groups.state === "loading" && <Loading label={S.loading} />}
      {groups.state === "error" && <ErrorView error={groups.error} onRetry={() => void find()} />}
      {groups.state === "ok" &&
        (groups.data.length === 0 ? (
          <EmptyState size="inline" title={S.noneTitle} description={S.noneBody} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <h3 className="text-reading font-semibold text-label">
              {S.summary(
                groups.data.length,
                groups.data.reduce((n, g) => n + g.noteIds.length, 0),
              )}
            </h3>
            <ListBox label={S.tab}>
              {groups.data.slice(0, MAX_ROWS).map((g, i) => (
                <li key={i} className="flex items-center gap-3 px-3 py-2 text-reading">
                  <span className="flex-1 truncate text-label">{g.text || S.empty}</span>
                  <span className="text-fine tabular-nums text-label-2">
                    {S.group(g.noteIds.length)}
                  </span>
                </li>
              ))}
              {groups.data.length > MAX_ROWS && (
                <li className="px-3 py-2 text-fine text-label-2">
                  {STRINGS.checkMedia.more(groups.data.length - MAX_ROWS)}
                </li>
              )}
            </ListBox>
          </div>
        ))}
    </Panel>
  );
}
