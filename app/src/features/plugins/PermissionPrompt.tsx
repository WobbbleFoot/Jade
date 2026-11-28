import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Dialog } from "../../design/primitives/Dialog";
import { HIGH_RISK, type Permission } from "../../plugins/capabilities";
import { PERMISSION_TEXT, STRINGS } from "./strings";

const S = STRINGS.prompt;

export interface PromptRequest {
  title: string;
  /** Everything the plugin asks for. */
  permissions: readonly Permission[];
  /** The subset the user has not allowed yet (an update that grew shows these first). */
  newPermissions: readonly Permission[];
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
}

function PermissionList({ items }: { items: readonly Permission[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {items.map((p) => (
        <li key={p} className="flex flex-wrap items-center gap-2 text-body text-label">
          <span>{PERMISSION_TEXT[p]}</span>
          {HIGH_RISK.has(p) && <Badge tone="danger">{STRINGS.highRisk}</Badge>}
          <details className="basis-full text-footnote text-label-2">
            <summary>{STRINGS.details}</summary>
            <code>{p}</code>
          </details>
        </li>
      ))}
    </ul>
  );
}

/**
 * The approval prompt: lists what the plugin asks for in plain language. Nothing is installed
 * or enabled until the user presses the confirm button; closing the dialog cancels.
 */
export function PermissionPrompt({
  request,
  onClose,
}: {
  request: PromptRequest | null;
  onClose: () => void;
}) {
  const open = request !== null;
  const asked = request?.permissions ?? [];
  const fresh = request?.newPermissions ?? [];
  const existing = asked.filter((p) => !fresh.includes(p));
  const anyHighRisk = asked.some((p) => HIGH_RISK.has(p));
  const split = fresh.length > 0 && existing.length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={request?.title ?? ""}
      description={asked.length > 0 ? S.intro : S.noPermissions}
      dismissible={false}
      footer={
        <>
          <Button onClick={onClose}>{STRINGS.cancel}</Button>
          <Button
            variant="primary"
            onClick={() => {
              void Promise.resolve(request?.onConfirm()).finally(onClose);
            }}
          >
            {request?.confirmLabel}
          </Button>
        </>
      }
    >
      {split ? (
        <>
          <h3 className="text-subheadline text-label">{S.newHeading}</h3>
          <PermissionList items={fresh} />
          <h3 className="text-subheadline text-label-2">{S.allowedHeading}</h3>
          <PermissionList items={existing} />
        </>
      ) : (
        <PermissionList items={asked} />
      )}
      {anyHighRisk && <p className="text-footnote text-danger-text">{S.highRiskNote}</p>}
    </Dialog>
  );
}
