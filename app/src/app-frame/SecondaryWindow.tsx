/**
 * What every secondary window (Add, Browse, Settings…) wraps its screen in: a `main` landmark
 * that fills the window, the window's title as its page heading (the screens carry their own
 * headings below it), and the toast viewport so actions run in it can report back.
 * `data-window` is the window label, a stable hook for tests that load the real entry point.
 */
import type { ReactNode } from "react";
import { PageTint } from "../design/primitives/PageTint";
import { ToastViewport } from "../design/primitives/Toast";
import type { WindowKind } from "../ipc/bindings";
import { windowLabel, windowTitle } from "../platform";
import { STRINGS } from "./strings";
import { useCollectionUndoFallback } from "./undo-fallback";

export function SecondaryWindow({ kind, children }: { kind: WindowKind; children: ReactNode }) {
  // Edit › Undo / Redo undo the last collection change from Browse and Add too, as from the main
  // window; the other windows can't undo (no cmds-undo), so nothing registers there.
  useCollectionUndoFallback(kind);
  return (
    <main
      data-window={windowLabel(kind)}
      className="relative isolate flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-window text-label"
    >
      <PageTint />
      <h1 className="sr-only">{windowTitle(kind)}</h1>
      {children}
      <ToastViewport label={STRINGS.toast.region} closeLabel={STRINGS.toast.close} />
    </main>
  );
}
