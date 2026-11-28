import { t } from "./ns/error";
import type { AppError } from "../ipc/bindings";

/** The developer message of an error, tucked under a copyable "Details" disclosure (CCR-32). */
export function ErrorDetails({ error }: { error: AppError }) {
  return (
    <details>
      <summary>{t("error.details")}</summary>
      <code className="select-text break-words">{error.message}</code>{" "}
      <button type="button" onClick={() => void navigator.clipboard.writeText(error.message)}>
        {t("error.copy")}
      </button>
    </details>
  );
}
