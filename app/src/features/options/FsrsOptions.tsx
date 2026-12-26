/**
 * FSRS options (P11.12, DESIGN_SYSTEM §5.6): global switch, desired retention with a workload
 * preview, parameter optimisation / evaluation as cancellable core jobs, and rescheduling.
 * All maths (training, loss, simulation) runs in the core; this file only shows results.
 */
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { Button } from "../../design/primitives/Button";
import { FormRow, FormSection } from "../../design/primitives/Field";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Slider } from "../../design/primitives/Slider";
import { TextArea, TextField } from "../../design/primitives/TextField";
import { LineChart } from "../../design/charts/CartesianChart";
import type {
  ComputeParamsResponse,
  DeckConfigInner,
  FsrsEvaluation,
  FsrsTrainingRequest,
  WorkloadPoint,
} from "../../ipc/bindings";
import type { DeckOptionsController, OptionsApi } from "./api";
import { FSRS_STRINGS as S } from "./fsrsStrings";
import { type JobState, useJob } from "../maintenance/useJob";
import {
  formatParams,
  isValidDate,
  type Metric,
  metricValue,
  nearestPoint,
  parseParams,
  SIM_RETENTIONS,
} from "./fsrsLogic";
import { JobBar } from "./JobBar";
import { focusIsLost } from "../study/keys";
import { NumberOption, OptionRow, ToggleOption, useTypedText } from "./rows";

import { normalOf } from "./logic";
import { westernDigits } from "../../i18n/numbers";

const DEFAULT_RETENTION = 0.9;

/** The core's progress labels (scheduler/fsrs progress_label) for the two jobs shown below. */
const SIMULATING = "progress.fsrsSimulating";
const RESCHEDULING = "progress.fsrsRescheduling";

/** A running job with no progress event yet (the bar is indeterminate, with `labelKey`). */
const RUNNING = {
  state: "running",
  progress: null,
  cancelling: false,
} as const satisfies JobState<unknown>;

function WorkloadChart({
  api,
  c,
  retention,
  params,
}: {
  api: OptionsApi;
  c: DeckOptionsController;
  retention: number;
  params: readonly (number | null)[];
}) {
  const presetId = c.preset?.id ?? 1;
  const [metric, setMetric] = useState<Metric>("reviews");
  // A core job like Optimize: its progress events feed the bar (FSRS-JOBBAR-SIM-RESCHED).
  const sim = useJob<WorkloadPoint[]>(api);
  const { run, cancel } = sim;
  const paramsKey = JSON.stringify(params);

  useEffect(() => {
    // Debounce: the user may be dragging parameters; one simulation per pause.
    const timer = setTimeout(() => {
      void run((id) =>
        api.schedulerFsrsSimulate(
          {
            presetId,
            params: JSON.parse(paramsKey) as number[],
            desiredRetentions: [...SIM_RETENTIONS],
            daysToSimulate: 365,
          },
          id,
        ),
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      // The parameters changed or the chart closed: a run whose id is still on its way never
      // starts (no 365-day run for nothing), and one already running is stopped.
      void cancel();
    };
  }, [api, presetId, paramsKey, run, cancel]);

  // Idle (the debounce) and a cancelled stale run both read as "still working": a new run follows.
  const points =
    sim.job.state === "ok"
      ? { state: "ok" as const, data: sim.job.data }
      : sim.job.state === "error"
        ? { state: "error" as const }
        : { state: "loading" as const };

  const w = S.workload;
  const format = (n: number) => (metric === "minutes" ? w.minutesValue(n) : w.reviewsValue(n));
  const here = points.state === "ok" ? nearestPoint(points.data, retention) : null;
  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-reading font-semibold text-label">{w.title}</h2>
        <SegmentedControl<Metric>
          size="sm"
          aria-label={w.metricLabel}
          value={metric}
          onValueChange={setMetric}
          options={[
            { value: "reviews", label: w.metrics.reviews },
            { value: "minutes", label: w.metrics.minutes },
            { value: "memorised", label: w.metrics.memorised },
          ]}
        />
      </div>
      {points.state === "loading" && (
        <JobBar job={sim.job.state === "running" ? sim.job : RUNNING} labelKey={SIMULATING} />
      )}
      {points.state === "error" && (
        <p role="alert" className="py-6 text-center text-ui text-label-2">
          {w.failed}
        </p>
      )}
      {points.state === "ok" && points.data.length === 0 && (
        <p className="py-6 text-center text-ui text-label-2">{w.empty}</p>
      )}
      {points.state === "ok" && points.data.length > 0 && (
        <LineChart
          title={w.metrics[metric]}
          xLabel={w.xLabel}
          area
          height={160}
          headingLevel={3}
          formatValue={metric === "memorised" ? w.reviewsValue : format}
          data={points.data.map((p) => ({
            key: String(p.desiredRetention),
            label: S.retentionValue(p.desiredRetention ?? 0),
            values: [metricValue(p, metric)],
          }))}
        />
      )}
      {here && (
        <p className="text-ui text-label-2 tabular-nums" aria-live="polite">
          {w.readout(
            S.retentionValue(retention),
            w.reviewsValue(here.reviewsPerDay ?? 0),
            w.minutesValue(here.minutesPerDay ?? 0),
          )}
        </p>
      )}
      <p className="text-fine text-label-3">{w.note}</p>
    </div>
  );
}

function ParamsText({
  params,
  onCommit,
}: {
  params: readonly (number | null)[];
  onCommit: (p: number[]) => void;
}) {
  const { draft, setDraft, typed, setFocused } = useTypedText(formatParams(params), parseParams);
  const parsed = parseParams(draft);
  const error = parsed.ok
    ? null
    : parsed.reason === "count"
      ? S.params.badCount
      : S.params.badNumber;
  return (
    <OptionRow
      text={{ label: S.params.label, note: S.params.note, info: S.params.info }}
      error={error}
    >
      <TextArea
        value={draft}
        rows={3}
        spellCheck={false}
        invalid={!parsed.ok}
        className="w-72 font-mono text-ui"
        onValueChange={setDraft}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
          if (parsed.ok && typed) {
            onCommit(parsed.params);
            setDraft(formatParams(parsed.params));
          }
        }}
      />
    </OptionRow>
  );
}

interface Optimised {
  response: ComputeParamsResponse;
  before: FsrsEvaluation | null;
  after: FsrsEvaluation | null;
}

/**
 * Plain verdict for the fit comparison; lower log loss is better, tiny differences count as the
 * same. A missing value is no verdict, not a perfect fit.
 */
function fitVerdict({ before, after }: Optimised): "better" | "same" | "worse" | "noComparison" {
  const [old, tuned] = [before?.logLoss ?? null, after?.logLoss ?? null];
  if (old === null || tuned === null) return "noComparison";
  const delta = tuned - old;
  return Math.abs(delta) < 0.001 ? "same" : delta < 0 ? "better" : "worse";
}

function ResultTable({
  before,
  after,
}: {
  before: FsrsEvaluation | null;
  after?: FsrsEvaluation | null | undefined;
}) {
  const r = S.result;
  const rows: [string, number | null | undefined, number | null | undefined][] = [
    [r.logLoss, before?.logLoss, after?.logLoss],
    [r.rmse, before?.rmseBins, after?.rmseBins],
  ];
  return (
    <table className="w-full text-ui text-label tabular-nums">
      <thead>
        <tr className="border-b border-separator text-label-2">
          <th scope="col" className="py-1 text-start font-semibold">
            {r.metric}
          </th>
          <th scope="col" className="py-1 text-end font-semibold">
            {r.current}
          </th>
          {after !== undefined && (
            <th scope="col" className="py-1 text-end font-semibold">
              {r.optimised}
            </th>
          )}
        </tr>
      </thead>
      <tbody className="divide-y divide-separator">
        {rows.map(([name, a, b]) => (
          <tr key={name}>
            <th scope="row" className="py-1 text-start font-normal">
              {name}
            </th>
            <td className="py-1 text-end">
              {a === undefined || a === null ? r.unavailable : S.num(a)}
            </td>
            {after !== undefined && (
              <td className="py-1 text-end">
                {b === undefined || b === null ? r.unavailable : S.num(b)}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function FsrsOptions({
  api,
  c,
  inner,
  edit,
}: {
  api: OptionsApi;
  c: DeckOptionsController;
  inner: DeckConfigInner;
  edit: (patch: Partial<DeckConfigInner>) => void;
}) {
  const enabled = c.loaded?.fsrs ?? null;
  /** What the switch is being set to, while its command runs. */
  const [turning, setTurning] = useState<boolean | null>(null);
  const { recompute } = c;
  const [updateFailed, setUpdateFailed] = useState(false);
  const optimise = useJob(api);
  const [optimised, setOptimised] = useState<Optimised | null>(null);
  const [evaluation, setEvaluation] = useState<FsrsEvaluation | null>(null);
  /** Tune or Check, whichever ran last: its result's buttons give the focus back to it. */
  const startedBy = useRef<HTMLButtonElement>(null);
  const [toggleError, setToggleError] = useState(false);
  const presetId = c.preset?.id ?? 1;
  const normal = c.deck ? normalOf(c.deck) : null;
  const retention = normal?.desiredRetention ?? inner.desiredRetention ?? DEFAULT_RETENTION;
  // Core finds a preset's cards by the saved decks, so a newly picked preset has to be saved first
  // (the reference's FsrsOptions.svelte:205-208, :288-291).
  const saveFirst =
    c.removing || (c.loaded !== null && normalOf(c.loaded.deck)?.configId !== normal?.configId);
  const saveFirstId = useId();

  // What is on screen counts, saved or not. An empty date means every review.
  const history: FsrsTrainingRequest = {
    presetId,
    search: inner.paramSearch.trim(),
    ignoreBefore: inner.ignoreRevlogsBeforeDate,
    relearnSteps: inner.relearnSteps,
  };
  const dateOk = isValidDate(inner.ignoreRevlogsBeforeDate);

  const toggle = async (on: boolean) => {
    setToggleError(false);
    setUpdateFailed(false);
    setTurning(on);
    // The command also updates every card before it answers: `recompute` shows how far it is.
    const r = await recompute.during(() => api.configSetBool("fsrs", on)).catch(() => null);
    let written = r?.status === "ok";
    if (!written) {
      // The switch is written before the cards are updated, so an error can come after it.
      // Not asked when it was refused for another collection, whose own value may be the wanted one.
      const other = r?.status === "error" && isForAnotherCollection(r.error);
      const now = other ? null : await api.configGetBool("fsrs").catch(() => null);
      written = now?.status === "ok" && now.data === on;
      if (written) setUpdateFailed(true);
      else setToggleError(true);
    }
    if (written) c.setFsrs(on);
    setTurning(null);
  };

  const optimize = async (e: MouseEvent<HTMLButtonElement>) => {
    startedBy.current = e.currentTarget;
    setOptimised(null);
    setEvaluation(null);
    const response = await optimise.run((id) => api.schedulerFsrsComputeParams(history, id));
    if (!response) return;
    if (response.notEnoughData) {
      setOptimised({ response, before: null, after: null });
      return;
    }
    // Current settings that can't be used (a damaged import) leave nothing to compare with, but the
    // tuned ones still count, as in the reference (fsrs/params.rs:152).
    const current = await optimise.run<{ fit: FsrsEvaluation | null }>(async (id) => {
      const r = await api.schedulerFsrsEvaluate(history, inner.fsrsParams6, id);
      if (r.status === "ok") return { status: "ok", data: { fit: r.data } };
      return r.error.kind === "Interrupted" ? r : { status: "ok", data: { fit: null } };
    });
    if (current === null) return;
    const after = await optimise.run((id) =>
      api.schedulerFsrsEvaluate(history, response.params, id),
    );
    if (after === null) return;
    setOptimised({ response, before: current.fit, after });
  };

  const evaluate = async (e: MouseEvent<HTMLButtonElement>) => {
    startedBy.current = e.currentTarget;
    setOptimised(null);
    const r = await optimise.run((id) => api.schedulerFsrsEvaluate(history, inner.fsrsParams6, id));
    setEvaluation(r);
  };

  /** Closes the result, and with it the button that was pressed. */
  const closeResult = () => {
    flushSync(() => {
      setOptimised(null);
      setEvaluation(null);
    });
    if (focusIsLost()) startedBy.current?.focus();
  };

  const apply = () => {
    if (optimised) edit({ fsrsParams6: optimised.response.params });
    closeResult();
  };

  /**
   * Says that a run is over and how it went; an error or a cancel is said by the job bar. Empty
   * while one runs, so the same words are said again after the next.
   */
  const finished = optimise.job.state === "ok";
  const resultSaid = !finished
    ? ""
    : optimised
      ? S.result[optimised.response.notEnoughData ? "notEnough" : fitVerdict(optimised)]
      : evaluation
        ? S.evaluation.ready
        : "";

  const header = (
    <ToggleOption
      text={S.enable}
      checked={turning ?? enabled ?? true}
      disabled={enabled === null || turning !== null || recompute.job.state === "running"}
      onChange={(v) => {
        void toggle(v);
      }}
    />
  );

  const toggleAlert = toggleError && (
    <p role="alert" className="px-3 py-2 text-ui text-danger-text">
      {S.toggleFailed}
    </p>
  );

  const cancelUpdate = () => void recompute.cancel();

  if (enabled === false) {
    return (
      <FormSection header={S.section}>
        {header}
        {toggleAlert}
        {turning !== true && <p className="px-3 py-2 text-ui text-label-2">{S.offNote}</p>}
        {/* How the update ended isn't said here: that says that smart scheduling is on. */}
        {recompute.job.state === "running" && (
          <JobBar job={recompute.job} onCancel={cancelUpdate} />
        )}
      </FormSection>
    );
  }

  return (
    <FormSection header={S.section}>
      {header}
      {toggleAlert}
      <JobBar job={recompute.job} onCancel={cancelUpdate} cancelled={S.recomputeCancelled} />
      {updateFailed && (
        <p role="alert" className="px-3 py-2 text-ui text-danger-text">
          {S.recomputeFailed}
        </p>
      )}

      <FormRow label={S.retention.label} description={S.retention.note}>
        <Slider
          aria-label={S.retention.label}
          value={inner.desiredRetention ?? DEFAULT_RETENTION}
          min={0.7}
          max={0.99}
          step={0.01}
          largeStep={0.05}
          formatValue={S.retentionValue}
          className="w-56"
          onValueCommitted={(v) => {
            edit({ desiredRetention: Math.round(v * 100) / 100 });
          }}
        />
      </FormRow>
      <ToggleOption
        text={S.deckRetention}
        checked={normal?.desiredRetention != null}
        onChange={(on) => {
          c.editDeck({
            desiredRetention: on ? (inner.desiredRetention ?? DEFAULT_RETENTION) : null,
          });
        }}
      />
      {normal?.desiredRetention != null && (
        <NumberOption
          text={S.deckRetentionValue}
          value={normal.desiredRetention}
          min={0.7}
          max={0.99}
          step={0.01}
          decimals={2}
          onChange={(v) => {
            c.editDeck({ desiredRetention: v });
          }}
        />
      )}
      <WorkloadChart api={api} c={c} retention={retention} params={inner.fsrsParams6} />

      <ParamsText
        params={inner.fsrsParams6}
        onCommit={(p) => {
          if (JSON.stringify(p) !== JSON.stringify(inner.fsrsParams6)) edit({ fsrsParams6: p });
        }}
      />
      <OptionRow
        text={{ label: S.ignoreBefore.label, note: S.ignoreBefore.note, info: S.ignoreBefore.info }}
        error={dateOk ? undefined : S.ignoreBefore.invalid}
      >
        <TextField
          aria-label={S.ignoreBefore.label}
          value={inner.ignoreRevlogsBeforeDate}
          placeholder={S.ignoreBefore.placeholder}
          invalid={!dateOk}
          inputMode="numeric"
          className="w-36"
          onValueChange={(v) => {
            edit({ ignoreRevlogsBeforeDate: westernDigits(v.trim()) });
          }}
        />
      </OptionRow>
      <OptionRow text={{ label: S.search.label, note: S.search.note, info: S.search.info }}>
        <TextField
          aria-label={S.search.label}
          value={inner.paramSearch}
          placeholder={S.search.placeholder}
          spellCheck={false}
          className="w-56"
          onValueChange={(v) => {
            edit({ paramSearch: v });
          }}
        />
      </OptionRow>
      <div className="relative flex gap-2 px-3 py-2">
        <Button
          variant="secondary"
          disabled={optimise.running || !dateOk || saveFirst}
          aria-describedby={saveFirst ? saveFirstId : undefined}
          onClick={(e) => {
            void optimize(e);
          }}
        >
          {S.optimize}
        </Button>
        <Button
          variant="secondary"
          disabled={optimise.running || !dateOk || saveFirst}
          aria-describedby={saveFirst ? saveFirstId : undefined}
          onClick={(e) => {
            void evaluate(e);
          }}
        >
          {S.evaluate}
        </Button>
        <p role="status" className="sr-only">
          {resultSaid}
        </p>
      </div>
      {saveFirst && (
        <p id={saveFirstId} className="px-3 pb-2 text-ui text-label-2">
          {S.saveFirst}
        </p>
      )}
      <JobBar job={optimise.job} onCancel={() => void optimise.cancel()} />

      {optimised && (
        <section aria-label={S.result.title} className="flex flex-col gap-2 px-3 py-2">
          <h2 className="text-reading font-semibold text-label">{S.result.title}</h2>
          {optimised.response.notEnoughData ? (
            <p className="text-ui text-label-2">{S.result.notEnough}</p>
          ) : (
            <>
              <p className="text-ui text-label">{S.result[fitVerdict(optimised)]}</p>
              <details>
                <summary className="cursor-default text-ui text-label-2">
                  {S.result.details}
                </summary>
                <ResultTable before={optimised.before} after={optimised.after} />
              </details>
              <p className="text-fine text-label-2 tabular-nums">
                {S.result.items(optimised.response.fsrsItems)} {S.result.lowerBetter}
              </p>
            </>
          )}
          <div className="flex gap-2">
            {!optimised.response.notEnoughData && (
              <Button variant="secondary" onClick={apply}>
                {S.result.apply}
              </Button>
            )}
            <Button variant="plain" onClick={closeResult}>
              {S.result.discard}
            </Button>
          </div>
        </section>
      )}
      {evaluation && (
        <section aria-label={S.evaluation.title} className="flex flex-col gap-2 px-3 py-2">
          <h2 className="text-reading font-semibold text-label">{S.evaluation.title}</h2>
          <ResultTable before={evaluation} after={undefined} />
          <p className="text-fine text-label-2">{S.result.lowerBetter}</p>
          <div>
            <Button variant="plain" onClick={closeResult}>
              {S.evaluation.dismiss}
            </Button>
          </div>
        </section>
      )}

      <ToggleOption
        text={S.reschedule}
        checked={c.rescheduleOnSave}
        onChange={c.setRescheduleOnSave}
      />
      {/* The controller runs the reschedule after Save and passes on its progress events. */}
      {c.busy === "rescheduling" && (
        <JobBar job={{ ...RUNNING, progress: c.rescheduleProgress }} labelKey={RESCHEDULING} />
      )}
    </FormSection>
  );
}
