/**
 * A secondary window (Add, Browse, Settings…, DESIGN_SYSTEM §4) before its owner builds it. It
 * still mounts the toast viewport so actions run in it can report back.
 */
import { AppWindow } from "lucide-react";
import { EmptyState } from "../design/primitives/EmptyState";
import { ToastViewport } from "../design/primitives/Toast";
import type { WindowKind } from "../ipc/bindings";
import { windowTitle } from "../platform";
import { STRINGS } from "./strings";

export function WindowPlaceholder({ kind }: { kind: WindowKind }) {
  return (
    <main className="h-dvh w-full overflow-auto bg-window text-label">
      <h1 className="sr-only">{windowTitle(kind)}</h1>
      <EmptyState
        icon={<AppWindow aria-hidden="true" />}
        title={windowTitle(kind)}
        description={STRINGS.window.placeholder}
      />
      <ToastViewport label={STRINGS.toast.region} closeLabel={STRINGS.toast.close} />
    </main>
  );
}
