import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import type { AppError, CheckDatabaseOutput } from "../../ipc/bindings";
import { defaultReveal, type Reveal } from "../profiles/api";
import { defaultApi, type MaintenanceApi } from "./api";
import { JobBody, useAutoStart } from "./job";
import { ListBox, Panel } from "./shared";
import { useJob } from "./useJob";
import { phaseMessage, problemMessage, STRINGS } from "./strings";

const S = STRINGS.checkDatabase;

/**
 * Check Database. It is a core job: the live phase shows while it runs, and Cancel stops it. A
 * cancel changes nothing: every repair runs in one transaction that a cancel rolls back, and
 * the file check before it only reads.
 */
export function CheckDatabasePanel({
  api = defaultApi,
  reveal = defaultReveal,
  autoStart = false,
}: {
  api?: MaintenanceApi;
  reveal?: Reveal;
  /** Run when the tool opens (the menu action does; the tab opened by hand waits for Start). */
  autoStart?: boolean;
}) {
  const { job, run: runJob, cancel } = useJob<CheckDatabaseOutput>(api);
  const run = () => {
    void runJob(async (id) => {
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
        errorBody={refusal}
        cancelled={{ title: S.cancelledTitle, body: S.cancelledBody }}
      />
      {job.state === "ok" && <Report output={job.data} reveal={reveal} />}
    </Panel>
  );
}

/** The check was refused because nothing to go back to could be written: says why. */
function refusal({ details }: AppError): string | undefined {
  if (!details || typeof details !== "object" || Array.isArray(details)) return undefined;
  if (details["reason"] !== "noCopy") return undefined;
  return S.noCopy[causeOf(details["cause"])];
}

/** The causes with their own sentence; anything else is `other`. */
function causeOf(cause: unknown): keyof typeof S.noCopy {
  return cause === "diskFull" || cause === "notWritable" ? cause : "other";
}

/** Where the raw copy is that took a normal backup's place. */
function RawCopy({ path, text, reveal }: { path: string; text: string; reveal: Reveal }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 flex-1 basis-60 text-ui text-label-2">{text}</p>
      <Button size="sm" variant="plain" onClick={() => void reveal(path).catch(() => undefined)}>
        {S.showCopy}
      </Button>
    </div>
  );
}

function Report({ output, reveal }: { output: CheckDatabaseOutput; reveal: Reveal }) {
  const total = output.problems.reduce((sum, [, n]) => sum + n, 0);
  const rebuilt = output.problems.some(([key]) => key === "dbcheck.fileRebuilt");
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" aria-live="polite">
      {!output.integrityOk && (
        <p role="alert" className="rounded-md bg-danger-fill/10 p-3 text-ui text-danger-text">
          {output.noCopyCause === null
            ? S.integrityFailed
            : S.leftAlone[causeOf(output.noCopyCause)]}
        </p>
      )}
      {output.rawCopyPath !== null && (
        <RawCopy
          path={output.rawCopyPath}
          // A normal backup is only tried of a file that isn't damaged.
          text={output.integrityOk && !rebuilt ? S.rawCopy : S.rawCopyDamaged}
          reveal={reveal}
        />
      )}
      {output.problems.length === 0 ? (
        output.integrityOk && <EmptyState size="inline" title={S.okTitle} description={S.okBody} />
      ) : (
        <>
          <h3 className="text-reading font-semibold text-label">{S.fixedTitle(total)}</h3>
          <ListBox label={S.fixedTitle(total)}>
            {output.problems.map(([key, count]) => (
              <li key={key} className="px-3 py-2 text-reading text-label">
                {problemMessage(key, count)}
              </li>
            ))}
          </ListBox>
        </>
      )}
    </div>
  );
}
