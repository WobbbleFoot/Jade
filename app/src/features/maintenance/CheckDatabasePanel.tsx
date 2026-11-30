import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import type { CheckDatabaseOutput } from "../../ipc/bindings";
import { useJob } from "../import/api";
import { defaultApi, type MaintenanceApi } from "./api";
import { JobBody, useAutoStart } from "./job";
import { ListBox, Panel } from "./shared";
import { phaseMessage, problemMessage, STRINGS } from "./strings";

const S = STRINGS.checkDatabase;

/**
 * Check Database. It is a core job: the live phase shows while it runs, and Cancel stops it. A
 * cancel changes nothing: every repair runs in one transaction that a cancel rolls back, and
 * the file check before it only reads.
 */
export function CheckDatabasePanel({
  api = defaultApi,
  autoStart = false,
}: {
  api?: MaintenanceApi;
  /** Run when the tool opens (the menu action does; the tab opened by hand waits for Start). */
  autoStart?: boolean;
}) {
  const { job, start, cancel } = useJob<CheckDatabaseOutput>((id) => api.jobsCancel(id));
  const run = () => {
    void start(async (id) => {
      const r = await api.maintenanceCheckDatabase(id);
      return r.status === "ok" ? { status: "ok" as const, data: r.data.output } : r;
    });
  };
  useAutoStart(autoStart, run);

  const footer =
    job.state === "idle" && !autoStart ? (
      <Button variant="primary" onClick={run}>
        {S.start}
      </Button>
    ) : job.state === "ok" ? (
      <Button onClick={run}>{S.again}</Button>
    ) : null;

  return (
    <Panel intro={S.intro} footer={footer}>
      <JobBody
        job={job}
        auto={autoStart}
        phase={(label) => phaseMessage(label ?? "dbcheck.progress.integrity")}
        onCancel={() => void cancel()}
        onRetry={run}
        cancelled={{ title: S.cancelledTitle, body: S.cancelledBody }}
      />
      {job.state === "ok" && <Report output={job.data} />}
    </Panel>
  );
}

function Report({ output }: { output: CheckDatabaseOutput }) {
  const total = output.problems.reduce((sum, [, n]) => sum + n, 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" aria-live="polite">
      {!output.integrityOk && (
        <p role="alert" className="rounded-md bg-danger-fill/10 p-3 text-body text-danger-text">
          {S.integrityFailed}
        </p>
      )}
      {output.problems.length === 0 ? (
        output.integrityOk && <EmptyState size="inline" title={S.okTitle} description={S.okBody} />
      ) : (
        <>
          <h3 className="text-headline text-label">{S.fixedTitle(total)}</h3>
          <ListBox label={S.fixedTitle(total)}>
            {output.problems.map(([key, count]) => (
              <li key={key} className="px-3 py-2 text-body text-label">
                {problemMessage(key, count)}
              </li>
            ))}
          </ListBox>
        </>
      )}
    </div>
  );
}
