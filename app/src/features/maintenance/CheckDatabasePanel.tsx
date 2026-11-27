import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import type { CheckDatabaseOutput } from "../../ipc/bindings";
import { defaultApi, type MaintenanceApi, newJobId, useAsync } from "./api";
import { ErrorView, ListBox, Loading, Panel } from "./shared";
import { phaseMessage, problemMessage, STRINGS } from "./strings";

const S = STRINGS.checkDatabase;

export function CheckDatabasePanel({
  api = defaultApi,
  autoStart = false,
}: {
  api?: MaintenanceApi;
  autoStart?: boolean;
}) {
  const [result, run] = useAsync(async () => {
    const r = await api.maintenanceCheckDatabase(newJobId());
    return r.status === "ok" ? { status: "ok" as const, data: r.data.output } : r;
  }, autoStart);

  const footer =
    result.state === "idle" ? (
      <Button variant="primary" onClick={() => void run()}>
        {S.start}
      </Button>
    ) : result.state === "ok" ? (
      <Button onClick={() => void run()}>{S.again}</Button>
    ) : null;

  return (
    <Panel intro={S.intro} footer={footer}>
      {result.state === "loading" && <Loading label={phaseMessage("dbcheck.progress.integrity")} />}
      {result.state === "error" && <ErrorView error={result.error} onRetry={() => void run()} />}
      {result.state === "ok" && <Report output={result.data} />}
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
