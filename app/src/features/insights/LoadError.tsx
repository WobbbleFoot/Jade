import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ErrorDetails } from "../../i18n/ErrorDetails";
import { errorSentence } from "../../i18n/errors";
import type { AppError } from "../../ipc/bindings";
import { STRINGS } from "./strings";

/** A failed read: the plain sentence for the error kind, the raw message under Details, retry. */
export function LoadError({
  error,
  onRetry,
  headingLevel = 2,
}: {
  error: AppError;
  onRetry: () => void;
  headingLevel?: 2 | 3 | 4;
}) {
  return (
    <div role="alert">
      <EmptyState
        size="inline"
        headingLevel={headingLevel}
        title={errorSentence(error.kind)}
        action={<Button onClick={onRetry}>{STRINGS.retry}</Button>}
        // Not `description`: that is a <p>, and <details> cannot sit inside a paragraph.
        secondaryAction={<ErrorDetails error={error} />}
      />
    </div>
  );
}
