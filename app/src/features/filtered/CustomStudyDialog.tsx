/**
 * Custom Study (P12.02): increase today's limits, review forgotten / ahead, preview new cards,
 * or study by card state and tags. Which limit changes or filtered deck result is core's
 * (`scheduler_custom_study`); this builds the request from the form.
 */
import { useEffect, useMemo, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Checkbox } from "../../design/primitives/Checkbox";
import { cx } from "../../design/primitives/cx";
import { DialogClose, Sheet } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormField } from "../../design/primitives/Field";
import { Radio, RadioGroup } from "../../design/primitives/Radio";
import { Select } from "../../design/primitives/Select";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { Stepper } from "../../design/primitives/Stepper";
import { TextField } from "../../design/primitives/TextField";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import { toast } from "../../design/primitives/toast-store";
import type { AppError, CramKind, CustomStudyDefaults, DeckId } from "../../ipc/bindings";
import { defaultApi, type FilteredApi } from "./api";
import { FormBody } from "./FormBody";
import {
  amountRange,
  buildsDeck,
  isEmptyBuild,
  requestOf,
  type CustomForm,
  type StudyKind,
} from "./model";
import { errorSentence } from "../../i18n/errors";
import { ErrorDetails } from "../../i18n/ErrorDetails";
import { STRINGS } from "./strings";

const S = STRINGS.custom;
const KINDS: StudyKind[] = ["newLimit", "reviewLimit", "forgot", "ahead", "preview", "cram"];
const CRAM: CramKind[] = ["new", "due", "review", "all"];

export interface CustomStudyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deckId: DeckId;
  api?: FilteredApi | undefined;
  /** After core applied it; `builtDeck` is true when a filtered deck was made (go study it). */
  onApplied?: ((builtDeck: boolean) => void) | undefined;
}

type Load =
  | { state: "loading" }
  | { state: "error"; error: AppError }
  | { state: "ok"; defaults: CustomStudyDefaults };

export function CustomStudyDialog(props: CustomStudyDialogProps) {
  return props.open ? <Body {...props} /> : null;
}

/** Core refuses a filtered deck (as the reference does), such as the session Custom Study built. */
function needsNormalDeck({ details }: AppError): boolean {
  return (
    typeof details === "object" &&
    details !== null &&
    !Array.isArray(details) &&
    details["reason"] === "normalDeckRequired"
  );
}

const initialAmount = (kind: StudyKind, d: CustomStudyDefaults): number =>
  kind === "newLimit"
    ? d.extendNew || 10
    : kind === "reviewLimit"
      ? d.extendReview || 10
      : kind === "cram"
        ? 100
        : 1;

function Body({ onOpenChange, deckId, api = defaultApi, onApplied }: CustomStudyDialogProps) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [form, setForm] = useState<CustomForm | null>(null);
  const showSkeleton = useDelayedFlag(load.state === "loading");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void api
      .schedulerCustomStudyDefaults(deckId)
      .then((r) => {
        if (!live) return;
        if (r.status === "error") {
          setLoad({ state: "error", error: r.error });
          return;
        }
        setForm({
          kind: "newLimit",
          amount: initialAmount("newLimit", r.data),
          cramKind: "due",
          include: [],
          exclude: [],
        });
        setLoad({ state: "ok", defaults: r.data });
      })
      .catch((e: unknown) => {
        if (live) setLoad({ state: "error", error: { kind: "Internal", message: String(e) } });
      });
    return () => {
      live = false;
    };
  }, [api, deckId, attempt]);

  const range = amountRange(form?.kind ?? "newLimit");
  const valid =
    form !== null &&
    Number.isFinite(form.amount) &&
    form.amount >= range.min &&
    form.amount <= range.max &&
    (form.kind === "newLimit" || form.kind === "reviewLimit" ? form.amount !== 0 : true);

  const apply = async () => {
    if (!form || !valid || busy) return;
    setBusy(true);
    try {
      const r = await api.schedulerCustomStudy(deckId, requestOf(form));
      if (r.status === "error") {
        toast.show({
          title: S.failed,
          description: isEmptyBuild(r.error) ? S.emptyResult : errorSentence(r.error.kind),
          kind: "error",
        });
        return;
      }
      onOpenChange(false);
      const built = buildsDeck(form.kind);
      if (!built) toast.show({ title: S.done, kind: "success" });
      onApplied?.(built);
    } catch (e) {
      toast.show({ title: S.failed, description: String(e), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (load.state === "error" && needsNormalDeck(load.error)) {
    body = <EmptyState {...S.normalDeckRequired} />;
  } else if (load.state === "error") {
    body = (
      <EmptyState
        title={S.loadFailed}
        description={errorSentence(load.error.kind)}
        action={
          <div className="flex flex-col items-center gap-3">
            <Button
              variant="primary"
              onClick={() => {
                setLoad({ state: "loading" });
                setAttempt((n) => n + 1);
              }}
            >
              {STRINGS.common.retry}
            </Button>
            <ErrorDetails error={load.error} />
          </div>
        }
      />
    );
  } else if (load.state === "loading" || form === null) {
    body = showSkeleton ? (
      <div role="status" aria-label={STRINGS.common.loading} className="flex flex-col gap-3">
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-6 w-full" />
      </div>
    ) : null;
  } else {
    const { defaults } = load;
    const available = S.available(
      form.kind,
      form.kind === "newLimit" ? defaults.availableNew : defaults.availableReview,
    );
    body = (
      <FormBody first='[role="radio"][aria-checked="true"]'>
        <RadioGroup<StudyKind>
          value={form.kind}
          label={S.studyType}
          onValueChange={(kind) => {
            setForm((f) => (f ? { ...f, kind, amount: initialAmount(kind, defaults) } : f));
          }}
        >
          {KINDS.map((k) => (
            <Radio key={k} value={k} label={<span className="text-reading">{S.kinds[k]}</span>} />
          ))}
        </RadioGroup>
        <FormField label={S.amount[form.kind]} description={available || undefined}>
          <Stepper
            value={Number.isNaN(form.amount) ? null : form.amount}
            min={range.min}
            max={range.max}
            step={1}
            largeStep={10}
            unit={S.unit(form.kind, form.amount)}
            decrementLabel={S.decrement}
            incrementLabel={S.increment}
            aria-label={S.amount[form.kind]}
            onValueChange={(v) => {
              setForm((f) => (f ? { ...f, amount: v ?? Number.NaN } : f));
            }}
          />
        </FormField>
        {form.kind === "cram" && (
          <>
            <FormField label={S.cramKind}>
              <Select
                value={form.cramKind}
                aria-label={S.cramKind}
                options={CRAM.map((c) => ({ value: c, label: S.cramKinds[c] }))}
                onValueChange={(cramKind) => {
                  setForm((f) => (f ? { ...f, cramKind } : f));
                }}
              />
            </FormField>
            <TagPicker
              label={S.include}
              tags={defaults.tags}
              selected={form.include}
              onChange={(include) => {
                setForm((f) => (f ? { ...f, include } : f));
              }}
            />
            <TagPicker
              label={S.exclude}
              tags={defaults.tags}
              selected={form.exclude}
              onChange={(exclude) => {
                setForm((f) => (f ? { ...f, exclude } : f));
              }}
            />
          </>
        )}
      </FormBody>
    );
  }

  return (
    <Sheet
      open
      onOpenChange={onOpenChange}
      title={S.title}
      description={S.description}
      initialFocus="surface"
      footer={
        <>
          <DialogClose>
            <Button>{STRINGS.cancel}</Button>
          </DialogClose>
          {form !== null && load.state === "ok" && (
            <Button variant="primary" disabled={!valid || busy} onClick={() => void apply()}>
              {busy ? S.applying : buildsDeck(form.kind) ? S.applyBuild : S.applyLimit}
            </Button>
          )}
        </>
      }
    >
      {body}
    </Sheet>
  );
}

function TagPicker({
  label,
  tags,
  selected,
  onChange,
}: {
  label: string;
  tags: readonly string[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const [q, setQ] = useState("");
  const visible = useMemo(
    () => tags.filter((t) => t.toLowerCase().includes(q.trim().toLowerCase())),
    [tags, q],
  );
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-2 text-ui text-label-2">{label}</legend>
      {tags.length === 0 ? (
        <p className="text-ui text-label-2">{S.noTags}</p>
      ) : (
        <>
          <TextField
            size="sm"
            value={q}
            onValueChange={setQ}
            placeholder={S.tagFilter}
            aria-label={`${label}: ${S.tagFilter}`}
            clearLabel={S.tagFilterClear}
          />
          {visible.length === 0 ? (
            <p className="text-ui text-label-2">{S.noTagMatch}</p>
          ) : (
            // A grouped list (§3): a tile on the sheet with hairlines between rows, inset 12 px from its edges.
            <div
              data-tile=""
              className={cx(
                TILE_ON_SHEET,
                "flex max-h-[calc(var(--row-list)*3.5)] flex-col divide-y divide-separator overflow-y-auto px-3",
              )}
            >
              {visible.map((t) => (
                <Checkbox
                  key={t}
                  // One line per tag: every tag is drawn, and long names that wrap are slow to lay out.
                  className="min-h-(--row-list) px-3 py-2 [&>span:last-child]:min-w-0"
                  label={
                    <span title={t} className="block truncate text-reading">
                      {t}
                    </span>
                  }
                  checked={selected.includes(t)}
                  onCheckedChange={(on) => {
                    onChange(on ? [...selected, t] : selected.filter((x) => x !== t));
                  }}
                />
              ))}
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
