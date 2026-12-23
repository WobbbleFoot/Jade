/**
 * Create / Edit Filtered Deck (DESIGN_SYSTEM §5.x sheets; P12.02). The search, ordering and
 * building are core's (`scheduler_filtered_get/save`, `search_cards`); this is the form. The
 * "N cards match" line counts with `search_cards` (debounced), so it always agrees with core.
 */
import { useEffect, useMemo, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { DialogClose, Sheet } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormField } from "../../design/primitives/Field";
import { Select } from "../../design/primitives/Select";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { Stepper } from "../../design/primitives/Stepper";
import { TextField } from "../../design/primitives/TextField";
import { toast } from "../../design/primitives/toast-store";
import { Toggle } from "../../design/primitives/Toggle";
import type { AppError, DeckId, FilteredDeck, FilteredSearchTerm } from "../../ipc/bindings";
import { defaultApi, type FilteredApi } from "./api";
import { FormBody } from "./FormBody";
import {
  isEmptyBuild,
  MAX_DELAY_MINUTES,
  MAX_LIMIT,
  minutesToSecs,
  ORDERS,
  secsToMinutes,
  suggest,
  validate,
  withSecondFilter,
} from "./model";
import { errorSentence } from "../../i18n/errors";
import { ErrorDetails } from "../../i18n/ErrorDetails";
import { ORDER_LABELS, STRINGS } from "./strings";

const DELAY_ROWS =
  "-mx-3 flex flex-col [&>*+*]:relative [&>*+*]:before:absolute [&>*+*]:before:inset-x-3 [&>*+*]:before:top-0 [&>*+*]:before:h-(--hairline) [&>*+*]:before:bg-separator";

export interface FilteredDeckSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 0 creates a new filtered deck. */
  deckId: DeckId;
  /** Search text to start from when creating (e.g. from the browser). */
  initialSearch?: string | undefined;
  api?: FilteredApi | undefined;
  /** Called with the saved deck's id after core built it. */
  onSaved?: ((deckId: DeckId) => void) | undefined;
}

type Load =
  { state: "loading" } | { state: "error"; error: AppError } | { state: "ok"; tags: string[] };

export function FilteredDeckSheet(props: FilteredDeckSheetProps) {
  // Mounted only while open so every opening starts from core's current values.
  return props.open ? <SheetBody {...props} /> : null;
}

interface Draft {
  name: string;
  config: FilteredDeck;
}

function SheetBody({
  onOpenChange,
  deckId,
  initialSearch,
  api = defaultApi,
  onSaved,
}: FilteredDeckSheetProps) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const showSkeleton = useDelayedFlag(load.state === "loading");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.all([api.schedulerFilteredGet(deckId), api.tagsAll().catch(() => null)])
      .then(([got, tags]) => {
        if (!live) return;
        if (got.status === "error") {
          setLoad({ state: "error", error: got.error });
          return;
        }
        const config = structuredClone(got.data.config);
        const first = config.searchTerms[0];
        if (deckId === 0 && initialSearch && first) first.search = initialSearch;
        setDraft({ name: got.data.name, config });
        setLoad({ state: "ok", tags: tags?.status === "ok" ? tags.data.map((t) => t.name) : [] });
      })
      .catch((e: unknown) => {
        if (live) setLoad({ state: "error", error: { kind: "Internal", message: String(e) } });
      });
    return () => {
      live = false;
    };
  }, [api, deckId, initialSearch, attempt]);

  const errors = useMemo(() => (draft ? validate(draft.name, draft.config) : []), [draft]);
  const shown = (e: string) => tried && errors.includes(e as never);

  const patch = (p: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...p } : d));
  };
  const setConfig = (fn: (c: FilteredDeck) => FilteredDeck) => {
    setDraft((d) => (d ? { ...d, config: fn(d.config) } : d));
  };
  const setTerm = (i: number, p: Partial<FilteredSearchTerm>) => {
    setConfig((c) => ({
      ...c,
      searchTerms: c.searchTerms.map((t, j) => (j === i ? { ...t, ...p } : t)),
    }));
  };

  const save = async () => {
    setTried(true);
    if (!draft || errors.length > 0 || busy) return;
    setBusy(true);
    try {
      const r = await api.schedulerFilteredSave({
        id: deckId,
        name: draft.name.trim(),
        config: draft.config,
      });
      if (r.status === "error") {
        toast.show({
          title: STRINGS.sheet.saveFailed,
          description: !isEmptyBuild(r.error)
            ? errorSentence(r.error.kind)
            : deckId === 0
              ? STRINGS.custom.emptyResult
              : STRINGS.sheet.emptyEdit,
          kind: "error",
        });
        return;
      }
      toast.show({ title: STRINGS.sheet.saved, kind: "success" });
      onOpenChange(false);
      onSaved?.(r.data.output);
    } catch (e) {
      toast.show({ title: STRINGS.sheet.saveFailed, description: String(e), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const title = deckId === 0 ? STRINGS.sheet.createTitle : STRINGS.sheet.editTitle;
  let body: React.ReactNode;
  if (load.state === "error") {
    body = (
      <EmptyState
        title={STRINGS.sheet.loadFailed}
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
  } else if (load.state === "loading" || draft === null) {
    body = showSkeleton ? (
      <div role="status" aria-label={STRINGS.common.loading} className="flex flex-col gap-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    ) : null;
  } else {
    const { name, config } = draft;
    const second = config.searchTerms.length > 1;
    const delay = (
      label: string,
      key: "previewAgainSecs" | "previewHardSecs" | "previewGoodSecs",
    ) => (
      <FormField label={label} layout="row">
        <Stepper
          value={secsToMinutes(config[key])}
          min={0}
          max={MAX_DELAY_MINUTES}
          step={1}
          unit={STRINGS.sheet.minutes}
          decrementLabel={STRINGS.sheet.decrement}
          incrementLabel={STRINGS.sheet.increment}
          aria-label={label}
          onValueChange={(v) => {
            if (v !== null) setConfig((c) => ({ ...c, [key]: minutesToSecs(v) }));
          }}
        />
      </FormField>
    );
    body = (
      <FormBody first="input">
        <FormField
          label={STRINGS.sheet.name}
          error={shown("name") ? STRINGS.sheet.errors.name : undefined}
        >
          <TextField
            value={name}
            onValueChange={(v) => {
              patch({ name: v });
            }}
            invalid={shown("name")}
          />
        </FormField>
        <TermFields
          index={0}
          term={config.searchTerms[0]}
          tags={load.tags}
          api={api}
          errors={{ search: shown("search"), limit: shown("limit") }}
          onChange={(p) => {
            setTerm(0, p);
          }}
        />
        <Toggle
          checked={second}
          label={<span className="text-reading">{STRINGS.sheet.second}</span>}
          onCheckedChange={(on) => {
            setConfig((c) => withSecondFilter(c, on));
          }}
        />
        {second && (
          <fieldset className="flex flex-col gap-4">
            <legend className="pb-2 text-ui text-label-2">{STRINGS.sheet.secondTitle}</legend>
            <TermFields
              index={1}
              term={config.searchTerms[1]}
              tags={load.tags}
              api={api}
              errors={{ search: shown("search2"), limit: shown("limit2") }}
              onChange={(p) => {
                setTerm(1, p);
              }}
            />
          </fieldset>
        )}
        <FormField description={STRINGS.sheet.rescheduleHint}>
          <Toggle
            checked={config.reschedule}
            label={<span className="text-reading">{STRINGS.sheet.reschedule}</span>}
            onCheckedChange={(reschedule) => {
              setConfig((c) => ({ ...c, reschedule }));
            }}
          />
        </FormField>
        {!config.reschedule && (
          // The hint describes each of the three fields: a field inside a FormField takes its help.
          <FormField description={STRINGS.sheet.previewDelaysHint}>
            <fieldset className="flex flex-col">
              <legend className="pb-2 text-ui text-label-2">{STRINGS.sheet.previewDelays}</legend>
              {/* Grouped rows on the sheet (§3): the rows' 12 px padding is pulled out so their text
                  sits flush with the other labels; the hairlines between them run from that text
                  edge (inset), not edge to edge. */}
              <div className={DELAY_ROWS}>
                {delay(STRINGS.sheet.again, "previewAgainSecs")}
                {delay(STRINGS.sheet.hard, "previewHardSecs")}
                {delay(STRINGS.sheet.good, "previewGoodSecs")}
              </div>
            </fieldset>
          </FormField>
        )}
      </FormBody>
    );
  }

  return (
    <Sheet
      open
      onOpenChange={onOpenChange}
      title={title}
      description={STRINGS.sheet.description}
      size="lg"
      initialFocus="surface"
      footer={
        <>
          <DialogClose>
            <Button>{STRINGS.cancel}</Button>
          </DialogClose>
          {draft !== null && load.state === "ok" && (
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy
                ? STRINGS.sheet.saving
                : deckId === 0
                  ? STRINGS.sheet.save
                  : STRINGS.sheet.saveEdit}
            </Button>
          )}
        </>
      }
    >
      {body}
    </Sheet>
  );
}

function TermFields({
  index,
  term,
  tags,
  api,
  errors,
  onChange,
}: {
  index: number;
  term: FilteredSearchTerm | undefined;
  tags: string[];
  api: FilteredApi;
  errors: { search: boolean; limit: boolean };
  onChange: (patch: Partial<FilteredSearchTerm>) => void;
}) {
  const t = term ?? { search: "", limit: 100, order: "random" as const };
  const suffix = index === 1 ? ` (${STRINGS.sheet.secondTitle})` : "";
  const suggestions = useMemo(() => suggest(t.search, tags), [t.search, tags]);
  return (
    <>
      <FormField
        label={STRINGS.sheet.search + suffix}
        description={STRINGS.sheet.searchHint}
        error={errors.search ? STRINGS.sheet.errors.search : undefined}
      >
        <TextField
          value={t.search}
          onValueChange={(search) => {
            onChange({ search });
          }}
          invalid={errors.search}
          spellCheck={false}
          autoComplete="off"
        />
      </FormField>
      {suggestions.length > 0 && (
        <ul aria-label={STRINGS.sheet.suggestions} className="-mt-2 flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <li key={s}>
              <Button
                size="sm"
                onClick={() => {
                  onChange({ search: s.endsWith(":") || s.endsWith(">") ? s : `${s} ` });
                }}
              >
                {s.split(/\s+/).pop()}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <MatchCount search={t.search} limit={t.limit} api={api} />
      <div className="grid grid-cols-2 gap-3">
        <FormField
          label={STRINGS.sheet.limit + suffix}
          error={errors.limit ? STRINGS.sheet.errors.limit : undefined}
        >
          <Stepper
            value={t.limit}
            min={1}
            max={MAX_LIMIT}
            step={1}
            largeStep={100}
            unit={STRINGS.sheet.cards}
            decrementLabel={STRINGS.sheet.decrement}
            incrementLabel={STRINGS.sheet.increment}
            aria-label={STRINGS.sheet.limit + suffix}
            onValueChange={(v) => {
              if (v !== null) onChange({ limit: v });
            }}
          />
        </FormField>
        <FormField label={STRINGS.sheet.order + suffix}>
          <Select
            value={t.order}
            aria-label={STRINGS.sheet.order + suffix}
            options={ORDERS.map((o) => ({ value: o, label: ORDER_LABELS[o] }))}
            onValueChange={(order) => {
              onChange({ order });
            }}
          />
        </FormField>
      </div>
    </>
  );
}

interface Count {
  search: string;
  n: number | null;
}

/** "N cards match": `search_cards` after a short pause; an invalid search shows core's reason. */
function MatchCount({ search, limit, api }: { search: string; limit: number; api: FilteredApi }) {
  const [res, setRes] = useState<Count | null>(null);
  useEffect(() => {
    if (search.trim() === "") return;
    let live = true;
    const timer = setTimeout(() => {
      void api
        .searchCards(search, "none")
        .then((r) => {
          if (live) setRes({ search, n: r.status === "ok" ? r.data.length : null });
        })
        .catch(() => {
          if (live) setRes({ search, n: null });
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, search]);

  let text = "";
  let tone = "text-label-2";
  if (search.trim() !== "") {
    if (res?.search !== search) text = STRINGS.sheet.counting;
    else if (res.n === null) {
      text = STRINGS.sheet.badSearch;
      tone = "text-danger-text";
    } else {
      text = `${STRINGS.sheet.matches(res.n)} ${STRINGS.sheet.noMatchLimit(limit, res.n)}`.trim();
    }
  }
  return (
    <p role="status" aria-live="polite" className={`-mt-2 min-h-5 text-ui ${tone}`}>
      {text}
    </p>
  );
}
