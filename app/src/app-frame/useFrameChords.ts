/**
 * Browse and Find for a card frame outside Study (KEYS-FOLLOWUP): a focused frame keeps its keys, and
 * no native menu takes these two any more. Every other key it sends is ignored here; Study has its
 * own list (`frameActionForKey`).
 *
 *   <CardFrame onKey={useFrameChords()} … />
 */
import type { FrameKey } from "../card-frame/protocol";
import { useAppearance } from "../design/theme";
import { actionShortcut, matchesShortcut, modalOpen } from "../platform";
import { useCommandBus } from "./useActionHandlers";

/** `onFind` replaces the app's Find on a screen with a search box of its own (Browse). */
export function useFrameChords(onFind?: () => void): (key: FrameKey) => void {
  const bus = useCommandBus();
  const { platform } = useAppearance().resolved;
  return (key) => {
    const action = (["openBrowse", "find"] as const).find((a) => {
      const shortcut = actionShortcut(a, platform);
      return shortcut && matchesShortcut(shortcut, { ...key, code: key.code ?? "" }, platform);
    });
    if (action === "find" && onFind) {
      if (!modalOpen()) onFind();
    } else if (action) bus.dispatch(action, "keyboard");
  };
}
