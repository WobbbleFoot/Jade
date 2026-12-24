/**
 * Settings → Appearance → Insights (prompts/phase-18-insights.md §9). Three controls: card map
 * colours, which card statistics rows show and in what order, and the study streak on deck screens.
 * Each change applies at once and is saved through `configSetJson` (undoable, D11); a failed save
 * puts the control back to its saved value and says so in a plain sentence. The on/off switch for
 * the whole feature (P18.11) is the first row: while it is off the three controls stay visible
 * but disabled, with a sentence saying why.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Checkbox } from "../../design/primitives/Checkbox";
import { FormRow, FormSection } from "../../design/primitives/Field";
import { IconButton } from "../../design/primitives/IconButton";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Toggle } from "../../design/primitives/Toggle";
import { normaliseInsightsEnabled } from "../../app-frame/insights-enabled";
import { type commands, type Value } from "../../ipc/bindings";
import { queryKey } from "../../ipc/queries";
import { type Result, useAsync } from "../maintenance/api";
import { Loading } from "../maintenance/shared";
import {
  type CardStatRow,
  type CardStatRowId,
  INSIGHTS_KEYS,
  type InsightsSettings,
  type MapTheme,
  moveRow,
  normaliseCardStatRows,
  normaliseMapTheme,
  normaliseShowDeckStreak,
} from "./insightsModel";
import { useFollowStored } from "./api";
import { GroupRow, about } from "./panels";
import { InfoBeside } from "../../design/primitives/InfoHover";
import { STRINGS } from "./strings";

export type InsightsApi = Pick<typeof commands, "configGetJson" | "configSetJson">;

async function load(api: InsightsApi): Promise<Result<InsightsSettings>> {
  const [enabled, theme, rows, streak] = await Promise.all([
    api.configGetJson(INSIGHTS_KEYS.enabled),
    api.configGetJson(INSIGHTS_KEYS.mapTheme),
    api.configGetJson(INSIGHTS_KEYS.cardStatRows),
    api.configGetJson(INSIGHTS_KEYS.showDeckStreak),
  ]);
  for (const r of [enabled, theme, rows, streak]) if (r.status === "error") return r;
  return {
    status: "ok",
    data: {
      enabled: normaliseInsightsEnabled(enabled.status === "ok" ? enabled.data : null),
      mapTheme: normaliseMapTheme(theme.status === "ok" ? theme.data : null),
      cardStatRows: normaliseCardStatRows(rows.status === "ok" ? rows.data : null),
      showDeckStreak: normaliseShowDeckStreak(streak.status === "ok" ? streak.data : null),
    },
  };
}

/** Loads the three preferences and saves each change; see the file comment. */
export function useInsightsControls(api: InsightsApi) {
  const [state, reload, setState] = useAsync(() => load(api), true);
  const [failed, setFailed] = useState(false);
  // Readers (`useInsightsSettings`) see a saved change at once. No client: a test or the gallery.
  const client = useContext(QueryClientContext);
  const follow = useFollowStored(
    () => load(api),
    (stored) => {
      setState({ state: "ok", data: stored });
    },
  );
  const seq = useRef<Partial<Record<keyof InsightsSettings, number>>>({});

  const save = <K extends keyof InsightsSettings>(
    field: K,
    value: InsightsSettings[K],
    stored: Value,
  ) => {
    if (state.state !== "ok") return;
    const previous = state.data[field];
    const id = (seq.current[field] ?? 0) + 1;
    seq.current[field] = id;
    setFailed(false);
    follow.saving();
    setState((s) => (s.state === "ok" ? { state: "ok", data: { ...s.data, [field]: value } } : s));
    const restore = () => {
      if (seq.current[field] !== id) return;
      setFailed(true);
      setState((s) =>
        s.state === "ok" ? { state: "ok", data: { ...s.data, [field]: previous } } : s,
      );
    };
    void api
      .configSetJson(INSIGHTS_KEYS[field], stored, true)
      .then((r) => {
        if (r.status === "ok") {
          client?.setQueryData(queryKey("configGetJson", [INSIGHTS_KEYS[field]]), stored);
        } else {
          restore();
        }
      }, restore)
      .finally(follow.saved);
  };

  return {
    state,
    reload,
    failed,
    setEnabled: (v: boolean) => {
      save("enabled", v, v);
    },
    setMapTheme: (v: MapTheme) => {
      save("mapTheme", v, v);
    },
    setShowDeckStreak: (v: boolean) => {
      save("showDeckStreak", v, v);
    },
    setRows: (rows: readonly CardStatRow[]) => {
      save(
        "cardStatRows",
        rows,
        rows.map(({ id, visible }) => ({ id, visible })),
      );
    },
  };
}

type Direction = "up" | "down";

function StatRows({
  rows,
  disabled,
  onChange,
}: {
  rows: readonly CardStatRow[];
  disabled: boolean;
  onChange: (rows: readonly CardStatRow[]) => void;
}) {
  const s = STRINGS.insights;
  const titleId = useId();
  const noteId = useId();
  const list = useRef<HTMLUListElement>(null);
  const refocus = useRef<{ id: CardStatRowId; dir: Direction } | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // Moving a row re-inserts its element, which drops focus; put it back on the moved row's button.
  // At either end the pressed button is now disabled, so focus goes to its partner.
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    const button = (dir: Direction) =>
      list.current?.querySelector<HTMLButtonElement>(`[data-move="${target.id}-${dir}"]`);
    const preferred = button(target.dir);
    const next =
      preferred && !preferred.disabled ? preferred : button(target.dir === "up" ? "down" : "up");
    next?.focus();
  }, [rows]);

  const move = (index: number, dir: Direction) => {
    const row = rows[index];
    if (!row) return;
    const delta = dir === "up" ? -1 : 1;
    onChange(moveRow(rows, index, delta));
    refocus.current = { id: row.id, dir };
    setAnnouncement(s.moved(s.rows[row.id], index + delta + 1, rows.length));
  };

  return (
    <div className="flex flex-col gap-1 px-3 py-2">
      <span className="flex items-center gap-1">
        <span id={titleId} className="text-reading text-label">
          {s.statRows}
        </span>
        <InfoBeside info={about(s.statRows, s.statRowsNote)} descriptionId={noteId} />
      </span>
      <ul
        ref={list}
        aria-labelledby={titleId}
        aria-describedby={noteId}
        className="mt-1 flex flex-col divide-y divide-separator"
      >
        {rows.map((row, i) => {
          const label = s.rows[row.id];
          return (
            <li key={row.id} className="flex min-h-11 items-center gap-2 py-1">
              <Checkbox
                label={label}
                checked={row.visible}
                disabled={disabled}
                onCheckedChange={(visible) => {
                  onChange(rows.map((r) => (r.id === row.id ? { ...r, visible } : r)));
                }}
                className="min-w-0 flex-1"
              />
              <IconButton
                label={s.moveUp(label)}
                size="sm"
                disabled={disabled || i === 0}
                data-move={`${row.id}-up`}
                onClick={() => {
                  move(i, "up");
                }}
              >
                <ChevronUp aria-hidden="true" />
              </IconButton>
              <IconButton
                label={s.moveDown(label)}
                size="sm"
                disabled={disabled || i === rows.length - 1}
                data-move={`${row.id}-down`}
                onClick={() => {
                  move(i, "down");
                }}
              >
                <ChevronDown aria-hidden="true" />
              </IconButton>
            </li>
          );
        })}
      </ul>
      {rows.every((r) => !r.visible) && (
        <p className="text-ui text-label-2">{s.statRowsNoneShown}</p>
      )}
      <div role="status" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}

export function InsightsSection({ api }: { api: InsightsApi }) {
  const s = STRINGS.insights;
  const c = useInsightsControls(api);

  if (c.state.state === "error") {
    return (
      <FormSection headerStyle="title" header={s.section}>
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <p className="min-w-0 flex-1 text-ui text-label-2">{s.loadFailed}</p>
          <Button
            variant="secondary"
            onClick={() => {
              void c.reload();
            }}
          >
            {STRINGS.common.retry}
          </Button>
        </div>
      </FormSection>
    );
  }
  if (c.state.state !== "ok") {
    return (
      <FormSection headerStyle="title" header={s.section}>
        <Loading label={STRINGS.common.loading} textClass="text-ui" />
      </FormSection>
    );
  }
  const data = c.state.data;
  const off = !data.enabled;
  return (
    <FormSection
      headerStyle="title"
      header={s.section}
      footer={
        c.failed ? (
          <span role="alert" className="text-danger-text">
            {STRINGS.common.saveFailed}
          </span>
        ) : undefined
      }
    >
      <FormRow label={s.enabled} info={about(s.enabled, s.enabledNote)}>
        <Toggle checked={data.enabled} onCheckedChange={c.setEnabled} />
      </FormRow>
      {off && (
        <p role="status" className="px-3 py-2 text-ui text-label-2">
          {s.offReason}
        </p>
      )}
      <div>
        <GroupRow label={s.mapTheme} info={about(s.mapTheme, s.mapThemeNote)}>
          {(labelId, describedById) => (
            <SegmentedControl<MapTheme>
              aria-labelledby={labelId}
              aria-describedby={describedById}
              options={[
                { value: "lastAnswer", label: s.mapThemeLastAnswer },
                { value: "ratio", label: s.mapThemeRatio },
              ]}
              disabled={off}
              value={data.mapTheme}
              onValueChange={c.setMapTheme}
            />
          )}
        </GroupRow>
      </div>
      <StatRows rows={data.cardStatRows} disabled={off} onChange={c.setRows} />
      <FormRow label={s.streak}>
        <Toggle
          checked={data.showDeckStreak}
          disabled={off}
          onCheckedChange={c.setShowDeckStreak}
        />
      </FormRow>
    </FormSection>
  );
}
