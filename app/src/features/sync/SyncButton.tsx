/**
 * Toolbar cloud button (DESIGN_SYSTEM §5.11): idle, syncing (animated; still under Reduce
 * Motion), error and needs-full-sync. State is announced by its label, never by colour alone.
 */
import { Cloud, CloudAlert, CloudOff, RefreshCw } from "lucide-react";
import { IconButton } from "../../design/primitives/IconButton";
import type { SyncStatus } from "../../ipc/bindings";
import { STRINGS } from "./strings";

export type SyncButtonState = SyncStatus | "signedOut";

const ICONS: Record<SyncButtonState, React.ReactNode> = {
  idle: <Cloud aria-hidden />,
  syncing: <RefreshCw aria-hidden className="motion-safe:animate-spin" />,
  error: <CloudAlert aria-hidden className="text-danger-text" />,
  needsFullSync: <CloudAlert aria-hidden className="text-warning-text" />,
  signedOut: <CloudOff aria-hidden />,
};

export function SyncButton({
  state,
  onClick,
  shortcut = "Mod+Shift+Y",
}: {
  state: SyncButtonState;
  onClick: () => void;
  shortcut?: string;
}) {
  return (
    <IconButton
      label={STRINGS.button[state]}
      shortcut={shortcut}
      data-sync-state={state}
      aria-busy={state === "syncing"}
      onClick={onClick}
    >
      {ICONS[state]}
    </IconButton>
  );
}
