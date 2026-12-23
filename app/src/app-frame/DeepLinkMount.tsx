/**
 * Files opened from the file manager, files dropped on a window, and `jade://study` links
 * (DEEPLINK-WIRE), on the frame's own routes: the Import sheet and Study. Nothing on show is ever
 * replaced: while a dialog is open the link waits, says what to close, and opens after it.
 */
import { useEffect, useRef } from "react";
import { toast } from "../design/primitives/toast-store";
import { STRINGS as DECK } from "../features/deck/strings";
import { useStudyDeck } from "../features/home/deck-actions";
import { STRINGS as HOME } from "../features/home/strings";
import { baseName } from "../features/import/logic";
import { commands } from "../ipc/bindings";
import { type DeepLink, installDeepLinks, openWaitingLinks } from "../platform/deeplinks";
import type { DeepLinkRoutes } from "./FrameMounts";
import { STRINGS } from "./strings";

const WAITING_TOAST = "deep-link-waiting";

/** Deck names are unique whatever their case and Unicode form. */
const sameName = (name: string) => name.normalize("NFC").toLowerCase();

export function DeepLinkMount({ inTheWay, onImportFile, onStudy }: DeepLinkRoutes) {
  const { deck: studyDeck } = useStudyDeck(commands, onStudy);
  /** The waiting link the user was told about, so each one says it once. */
  const told = useRef<DeepLink | null>(null);

  const study = async (name: string | null) => {
    try {
      const decks = await commands.decksGetAll();
      if (decks.status === "error") throw new Error(decks.error.message);
      const deck = decks.data.find((d) => name !== null && sameName(d.name) === sameName(name));
      if (deck) await studyDeck(deck.id);
      else toast.show({ title: DECK.error.title, description: DECK.error.notFound, kind: "error" });
    } catch {
      toast.show({ title: HOME.toast.studyFailed, kind: "error" });
    }
  };

  const open = (link: DeepLink): false | Promise<void> => {
    if (link.kind === "import" ? !onImportFile(link.file) : inTheWay() !== null) {
      // Told once, and never to close a dialog whose job is running: its result would be lost.
      if (told.current === link || document.querySelector("[data-job-running]")) return false;
      told.current = link;
      const title = link.kind === "import" ? baseName(link.file) : (link.deck ?? DECK.error.title);
      toast.show({
        id: WAITING_TOAST,
        title: STRINGS.toast.closeFirst(inTheWay() ?? "", title),
      });
      return false;
    }
    if (told.current === link) toast.dismiss(WAITING_TOAST);
    return link.kind === "study" ? study(link.deck) : Promise.resolve();
  };

  const latest = useRef(open);
  useEffect(() => {
    latest.current = open;
  });
  useEffect(() => {
    const uninstall = installDeepLinks((link) => latest.current(link));
    // A dialog that closes leaves the page: whatever waited for it opens.
    const closed = new MutationObserver(openWaitingLinks);
    closed.observe(document.body, { childList: true, subtree: true });
    return () => {
      closed.disconnect();
      uninstall();
    };
  }, []);
  return null;
}
