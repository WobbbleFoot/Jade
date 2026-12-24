/** Backups tab: schedule, retention counts, recent backups and "Back Up Now" (§5.9, ADR-0008). */
import { useState, useId } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormSection } from "../../design/primitives/Field";
import { Skeleton } from "../../design/primitives/Skeleton";
import { TILE } from "../../design/primitives/Tile";
import { useAsync } from "../maintenance/api";
import type { SettingsApi } from "./api";
import { LIMITS } from "./model";
import { NumberRow, PanelBody, type PanelProps, about } from "./panels";
import { InfoBeside } from "../../design/primitives/InfoHover";
import { formatBytes, formatDate, STRINGS } from "./strings";

type Notice = { tone: "ok" | "error"; text: string } | null;

export function BackupsPanel({ data, setPrefs, updating, api }: PanelProps & { api: SettingsApi }) {
  const s = STRINGS.backups;
  const b = data.prefs.backups;
  const restoreNoteId = useId();
  const [list, reloadList] = useAsync(() => api.exportListBackups(), true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const backUpNow = async () => {
    setBusy(true);
    setNotice(null);
    const r = await api.exportBackupNow();
    setBusy(false);
    if (r.status === "error") {
      setNotice({ tone: "error", text: s.failed });
      return;
    }
    setNotice({ tone: "ok", text: r.data === null ? s.skipped : s.backedUp });
    await reloadList();
  };

  return (
    <PanelBody name="backups">
      <FormSection headerStyle="title" header={s.sectionSchedule}>
        <NumberRow
          label={s.interval}
          value={b.minimumIntervalMins}
          {...LIMITS.minimumIntervalMins}
          unit={STRINGS.common.minutes}
          disabled={updating}
          onChange={(minimumIntervalMins) => {
            setPrefs({ backups: { minimumIntervalMins } });
          }}
        />
      </FormSection>
      <FormSection
        headerStyle="title"
        header={s.sectionKeep}
        info={about(s.sectionKeep, s.keepNote)}
      >
        {(["daily", "weekly", "monthly"] as const).map((k) => (
          <NumberRow
            key={k}
            label={s[k]}
            value={b[k]}
            {...LIMITS.backupCount}
            disabled={updating}
            onChange={(n) => {
              setPrefs({ backups: { [k]: n } });
            }}
          />
        ))}
      </FormSection>
      <section
        aria-labelledby="settings-backups-list"
        aria-describedby={restoreNoteId}
        className="flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1">
            <h2 id="settings-backups-list" className="text-tile-title text-label">
              {s.sectionList}
            </h2>
            <InfoBeside info={about(s.sectionList, s.restoreNote)} descriptionId={restoreNoteId} />
          </span>
          <Button
            variant="secondary"
            loading={busy}
            onClick={() => {
              void backUpNow();
            }}
          >
            {s.backupNow}
          </Button>
        </div>
        {notice && (
          <p
            role={notice.tone === "error" ? "alert" : "status"}
            className={
              notice.tone === "error" ? "text-ui text-danger-text" : "text-ui text-label-2"
            }
          >
            {notice.text}
          </p>
        )}
        {list.state === "loading" || list.state === "idle" ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : list.state === "error" ? (
          <EmptyState
            size="inline"
            title={s.listError}
            action={
              <Button
                onClick={() => {
                  void reloadList();
                }}
              >
                {STRINGS.common.retry}
              </Button>
            }
          />
        ) : list.data.length === 0 ? (
          <EmptyState size="inline" title={s.empty} description={s.emptyBody} />
        ) : (
          <ul
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable list must be keyboard reachable (axe scrollable-region-focusable)
            tabIndex={0}
            aria-label={s.sectionList}
            data-tile=""
            className={`${TILE} flex max-h-72 flex-col divide-y divide-separator overflow-y-auto px-3`}
          >
            {list.data.map((backup) => (
              <li
                key={backup.path}
                className="flex min-h-11 items-center justify-between gap-4 px-3 py-2"
              >
                <span className="min-w-0 truncate text-reading text-label" title={backup.path}>
                  {formatDate(backup.created)}
                </span>
                <span className="shrink-0 text-ui text-label-2 tabular-nums">
                  {formatBytes(backup.sizeBytes)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PanelBody>
  );
}
