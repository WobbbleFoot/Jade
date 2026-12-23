/**
 * Deck description editor (P12.08): text plus an HTML / Markdown switch. Edits are a local draft
 * until Save. Rendering the Markdown is the overview's job (core); the editor shows source.
 */
import { useEffect, useId, useState } from "react";
import { Button } from "../../../design/primitives/Button";
import { cx } from "../../../design/primitives/cx";
import { EmptyState } from "../../../design/primitives/EmptyState";
import { SegmentedControl } from "../../../design/primitives/SegmentedControl";
import { commands, type Deck, type DeckId } from "../../../ipc/bindings";
import { type Result, useAsync } from "../../maintenance/api";
import { Loading } from "../../maintenance/shared";
import { useAction } from "../api";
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
  onDirtyChange,
  onSavingChange,
  titled = true,
}: {
  deckId: DeckId;
  api?: DescriptionApi;
  /** Told when the draft starts or stops differing from the saved text (a host's close guard). */
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
  /** Told when a save starts and ends. */
  onSavingChange?: ((saving: boolean) => void) | undefined;
  /**
   * Show the "Description" heading (default). A host that titles the editor itself (the deck
   * page's sheet) passes `false`: no heading, the section keeps its name through `aria-label`.
   */
  titled?: boolean | undefined;
}) {
  const s = EXTRAS.description;
  const [state, reload, setState, refresh] = useAsync(() => load(api, deckId), true);
  const [draft, setDraft] = useState<DescriptionDraft | null>(null);
  const { busy, error, run } = useAction<"saving" | "reloading">();
  const [saved, setSaved] = useState(false);
  /** Written, but the re-read after it failed: the editor shows what was written. */
  const [stale, setStale] = useState(false);
  const labelId = useId();
  const server0 = state.state === "ok" ? descriptionOf(state.data) : null;
  const dirtyNow = server0 !== null && draft !== null && !sameDescription(draft, server0);
  useEffect(() => {
    onDirtyChange?.(dirtyNow);
  }, [dirtyNow, onDirtyChange]);
  const saving = busy === "saving";
  useEffect(() => {
    onSavingChange?.(saving);
    return () => onSavingChange?.(false);
  }, [saving, onSavingChange]);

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

  const save = () => {
    const deck = state.data;
    // What this Save sends. Text typed while it runs is a new draft and survives it.
    const sent = draft;
    return run(
      "saving",
      async () => {
        const r = await api.decksUpdate(withDescription(deck, value), deck);
        return r.status === "error" ? r.error : null;
      },
      async () => {
        // The editor (and the draft) stay on screen until the saved deck has landed.
        await refresh((r) => {
          setDraft((d) => (d === sent ? null : d));
          if (r.status === "ok") {
            setStale(false);
            setSaved(true);
            return;
          }
          // Show what was written as saved, so Save has nothing to resend.
          setState((st) =>
            st.state === "ok" ? { state: "ok", data: withDescription(st.data, value) } : st,
          );
          setStale(true);
        });
      },
    );
  };

  const retryRefresh = () =>
    run("reloading", async () => {
      await refresh((r) => {
        if (r.status === "ok") setStale(false);
      });
      return null;
    });

  return (
    <section
      {...(titled ? { "aria-labelledby": labelId } : { "aria-label": s.title })}
      className="flex flex-col gap-3"
    >
      <div
        className={cx(
          "flex flex-wrap items-center gap-2",
          titled ? "justify-between" : "justify-end",
        )}
      >
        {titled && (
          <h2 id={labelId} className="text-tile-title text-label">
            {s.title}
          </h2>
        )}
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
        className="focus-ring min-h-32 w-full resize-y rounded-sm bg-content p-2 font-mono text-reading text-label ring-1 ring-control-border ring-inset"
      />
      <p
        id={`${labelId}-hint`}
        className="flex flex-wrap items-baseline justify-between gap-x-3 text-fine text-label-2"
      >
        <span>
          {s.hint} {value.markdown ? s.markdownNote : s.htmlNote}
        </span>{" "}
        <span className="ms-auto tabular-nums">{s.charCount(value.text.length)}</span>
      </p>
      {(error !== null || stale) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p role="alert" className="min-w-0 flex-1 text-ui text-danger-text">
            {error ? s.saveFailed : s.reloadFailed}
          </p>
          {stale && (
            <Button
              size="sm"
              variant="secondary"
              loading={busy === "reloading"}
              disabled={busy !== null}
              onClick={() => {
                void retryRefresh();
              }}
            >
              {s.reload}
            </Button>
          )}
        </div>
      )}
      {saved && !dirty && (
        <p role="status" className="text-fine text-label-2">
          {s.saved}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="secondary"
          disabled={!dirty || busy !== null}
          onClick={() => {
            setDraft(null);
          }}
        >
          {s.revert}
        </Button>
        <Button
          variant="primary"
          loading={busy === "saving"}
          disabled={!dirty || busy !== null}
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
