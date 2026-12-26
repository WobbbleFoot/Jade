import { Button } from "../design/primitives/Button";
import { t } from "./ns/error";
import type { AppError } from "../ipc/bindings";

/** The developer message of an error, tucked under a copyable "Details" disclosure (CCR-32). */
export function ErrorDetails({ error }: { error: AppError }) {
  return (
    <details className="text-ui text-label-2">
      <summary className="mx-auto w-fit cursor-default rounded-sm px-1">
        {t("error.details")}
      </summary>
      <div className="mt-3 flex flex-col items-center gap-2">
        <code className="max-w-full font-mono text-fine wrap-anywhere select-text">
          {error.message}
        </code>
        <Button size="sm" onClick={() => void navigator.clipboard.writeText(error.message)}>
          {t("error.copy")}
        </Button>
      </div>
    </details>
  );
}
