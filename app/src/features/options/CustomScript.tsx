/**
 * "Custom scheduling": the collection-wide script that can adjust a card's next intervals just
 * before it is answered. This section only loads and saves the text (two commands, via the
 * deck options controller); it never compiles or runs it, and shows it as the value of one
 * textarea and every message as a React text node. Nothing here renders script content as HTML.
 */
import { CircleAlert, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Button } from "../../design/primitives/Button";
import {
  FIELD_DESCRIPTION,
  FIELD_ERROR,
  FormField,
  FormSection,
} from "../../design/primitives/Field";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { TextArea } from "../../design/primitives/TextField";
import type { DeckOptionsController } from "./api";
import { scriptKb, scriptUsage } from "./logic";
import { STRINGS } from "./strings";

const s = STRINGS.script;

export function CustomScript({
  script,
  saving,
}: {
  script: DeckOptionsController["script"];
  saving: boolean;
}) {
  const noteId = useId();
  const explainId = useId();
  const counterId = useId();
  const changedId = useId();
  const errorId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const errorBlockRef = useRef<HTMLDivElement>(null);
  /** Set by Try Again: where focus goes once the retry has an answer. */
  const retried = useRef(false);
  const loadState = script.load.state;
  // The button that was pressed is gone by the time the retry answers: put focus where the user
  // can carry on, on the field if it loaded, on the new Try Again button if it failed again.
  // Only if focus is still nowhere (the pressed button took it with it): a user who has moved on
  // to another control keeps it there.
  useEffect(() => {
    if (!retried.current) return;
    if (loadState === "loading") return;
    retried.current = false;
    const at = document.activeElement;
    if (at !== null && at !== document.body) return;
    if (loadState === "ok") fieldRef.current?.focus();
    else errorBlockRef.current?.querySelector("button")?.focus();
  }, [loadState]);
  const loading = loadState === "loading";
  const showSkeleton = useDelayedFlag(loading);
  const usage = scriptUsage(script.text);
  const error = script.over ? s.tooLong : script.rejected ? s.saveTooLong : undefined;
  // The field is described by the warning, the explanation, the counter and the error, in that
  // order. The FormField gets no description or error of its own, so this order is the order.
  const describedBy = [
    noteId,
    explainId,
    usage.show ? counterId : null,
    script.changedElsewhere ? changedId : null,
    error ? errorId : null,
  ]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <FormSection header={STRINGS.sections.script} footer={s.footer}>
      <div className="flex items-start gap-2 px-3 py-2.5" role="note" id={noteId}>
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-text" />
        <p className="text-ui text-label">{s.warning}</p>
      </div>
      <div className="flex flex-col gap-2 px-3 py-2.5" aria-busy={loading}>
        {loadState === "error" ? (
          <div
            ref={errorBlockRef}
            role="alert"
            className="flex flex-wrap items-center gap-x-3 gap-y-2"
          >
            <p className="min-w-0 flex-1 basis-48 text-ui text-danger-text">{s.loadFailed}</p>
            <Button
              variant="secondary"
              onClick={() => {
                retried.current = true;
                void script.retry();
              }}
            >
              {s.retry}
            </Button>
          </div>
        ) : (
          <>
            <FormField label={s.label}>
              <TextArea
                textAreaRef={fieldRef}
                value={script.text}
                onValueChange={script.edit}
                rows={8}
                autoGrow
                // Code, not prose: no autocorrect or capitalisation, and long lines scroll.
                text="ui"
                wrap="off"
                autoCapitalize="off"
                autoCorrect="off"
                disabled={loading}
                readOnly={saving}
                placeholder={loading ? s.loading : s.placeholder}
                spellCheck={false}
                invalid={error !== undefined}
                aria-describedby={describedBy}
                className="max-h-96 overflow-auto font-mono whitespace-pre"
              />
              <p id={explainId} className={FIELD_DESCRIPTION}>
                {s.explain}
              </p>
              {script.changedElsewhere && (
                // Appears while the user types, so a polite status, not an alert.
                <div id={changedId} role="status" className={FIELD_DESCRIPTION}>
                  {s.changedElsewhere}
                </div>
              )}
              {error !== undefined && (
                // What typing caused is announced when it appears. A refusal by core is a save
                // result: the save bar announces it, so here it only describes the field.
                <div id={errorId} role={script.over ? "alert" : undefined} className={FIELD_ERROR}>
                  <CircleAlert aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
            </FormField>
            {showSkeleton && <Skeleton shape="text" lines={2} />}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <Button
                variant="secondary"
                disabled={loading || saving || script.text === ""}
                onClick={() => {
                  script.edit("");
                  fieldRef.current?.focus();
                }}
              >
                {s.clear}
              </Button>
              {/* Read with the field (it is in its description), not announced as it changes. */}
              {usage.show && (
                <span id={counterId} className="text-ui text-label-2">
                  {s.counter(scriptKb(usage.bytes))}
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </FormSection>
  );
}
