/** Says that an action has nothing to act on here: a frame control or a native menu item (#24). */
import { toast } from "../design/primitives/toast-store";
import type { MenuAction } from "../ipc/bindings";
import { actionTitle } from "../platform/catalogue";
import { STRINGS } from "./strings";

/** A menu title in a sentence: without the trailing "…" (or "...") that says a sheet opens. */
export const sentenceName = (title: string) => title.replace(/\s*(…|\.\.\.)$/u, "");

export function announceUnavailable(action: MenuAction): void {
  toast.show({
    id: `unavailable-${action}`,
    title: STRINGS.toast.unavailable(sentenceName(actionTitle(action))),
  });
}
