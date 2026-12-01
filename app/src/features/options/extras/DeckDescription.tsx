/**
 * Deck description editor (P12.08): text plus an HTML / Markdown switch. Edits are a local draft
 * until Save. Rendering the Markdown is the overview's job (core); the editor shows source.
 */
import { useId, useState } from "react";
import { Button } from "../../../design/primitives/Button";
import { EmptyState } from "../../../design/primitives/EmptyState";
import { SegmentedControl } from "../../../design/primitives/SegmentedControl";
import { type AppError, commands, type Deck, type DeckId } from "../../../ipc/bindings";
import { type Result, useAsync } from "../../maintenance/api";
import { Loading } from "../../maintenance/shared";
import { normalOf } from "../logic";
import { descriptionOf, type DescriptionDraft, sameDescription, withDescription } from "./logic";
import { EXTRAS } from "./strings";

export type DescriptionApi = Pick<typeof commands, "decksGet" | "decksUpdate">;

async function load(api: DescriptionApi, id: DeckId): Promise<Result<Deck>> {
  const r = await api.decksGet(id);
  if (r.status === "error") return r;
  if (r.data === null || normalOf(r.data) === null) {
    return { status: "error", error: { kind: "NotFound", message: `deck ${String(id)}` } };
  }
  return { status: "ok", data: r.data };
}

export function DeckDescription({
  deckId,
  api = commands,
}: {
  deckId: DeckId;
  api?: DescriptionApi;
}) {
  const s = EXTRAS.description;
  const [state, reload, , refresh] = useAsync(() => load(api, deckId), true);
  const [draft, setDraft] = useState<DescriptionDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [saved, setSaved] = useState(false);
  const labelId = useId();

  if (state.state === "error") {
    return (
      <EmptyState
        title={s.errorTitle}
        action={
          <Button
            onClick={() => {
              void reload();
            }}
          >
            {s.retry}
          </Button>
        }
      />
    );
  }
  if (state.state !== "ok") return <Loading label={s.loading} />;

  const server = descriptionOf(state.data);
  if (!server) return null;
  const value = draft ?? server;
  const dirty = !sameDescription(value, server);

  const save = async () => {
    setBusy(true);
    setError(null);
    const r: Result<unknown> = await api
      .decksUpdate(withDescription(state.data, value))
      .catch((x: unknown): Result<never> => ({
        status: "error",
        error: { kind: "Internal", message: String(x) },
      }));
    if (r.status === "error") {
      setBusy(false);
      setError(r.error);
      return;
    }
    // Written. Keep the editor (and the draft) on screen until the saved deck has landed.
    const fresh = await refresh();
    setBusy(false);
    if (fresh.status === "ok") {
      setDraft(null);
      setSaved(true);
    } else if (fresh.status === "error") setError(fresh.error);
  };

  return (
    <section aria-labelledby={labelId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={labelId} className="text-headline text-label">
          {s.title}
        </h2>
        <SegmentedControl
          size="sm"
          aria-label={s.mode}
          value={value.markdown ? "markdown" : "html"}
          options={[
            { value: "html", label: s.html },
            { value: "markdown", label: s.markdown },
          ]}
          onValueChange={(v) => {
            setSaved(false);
            setDraft({ ...value, markdown: v === "markdown" });
          }}
        />
      </div>
      <textarea
        aria-label={s.label}
        aria-describedby={`${labelId}-hint`}
        rows={8}
        spellCheck
        value={value.text}
        onChange={(e) => {
          setSaved(false);
          setDraft({ ...value, text: e.target.value });
        }}
        className="focus-ring min-h-32 w-full resize-y rounded-sm bg-content p-2 font-mono text-callout text-label ring-1 ring-control-border ring-inset"
      />
      <p id={`${labelId}-hint`} className="text-footnote text-label-2">
        {s.hint} {value.markdown ? s.markdownNote : s.htmlNote} {s.charCount(value.text.length)}
      </p>
      {error && (
        <p role="alert" className="text-callout text-danger-text">
          {s.saveFailed}
        </p>
      )}
      {saved && !dirty && (
        <p role="status" className="text-footnote text-label-2">
          {s.saved}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          disabled={!dirty || busy}
          onClick={() => {
            setDraft(null);
          }}
        >
          {s.revert}
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={!dirty || busy}
          onClick={() => {
            void save();
          }}
        >
          {s.save}
        </Button>
      </div>
    </section>
  );
}
