/**
 * Files opened from the file manager, files dropped on a window, and `jade://study` links
 * (DEEPLINK-WIRE), on the frame's own routes: the Import sheet and Study. Nothing on show is ever
 * replaced: while a dialog is open the link waits, says what to close, and opens after it.
 * A file dropped where no field takes it, and that Import can't open, goes the same way: the
 * Import sheet says so.
 */
import { useEffect, useRef } from "react";
import { toast } from "../design/primitives/toast-store";
import { STRINGS as DECK } from "../features/deck/strings";
import { useStudyDeck } from "../features/home/deck-actions";
import { useUntakenDrop } from "../features/editor/dropped";
import { STRINGS as HOME } from "../features/home/strings";
import { baseName } from "../features/import/logic";
import { commands } from "../ipc/bindings";
import { type DeepLink, installDeepLinks, openLink, openWaitingLinks } from "../platform/deeplinks";
import type { DeepLinkRoutes } from "./FrameMounts";
import { STRINGS } from "./strings";

const WAITING_TOAST = "deep-link-waiting";

/** Deck names are unique whatever their case and Unicode form. */
const sameName = (name: string) => name.normalize("NFC").toLowerCase();

export function DeepLinkMount({ inTheWay, onImport, onStudy }: DeepLinkRoutes) {
  const { deck: studyDeck } = useStudyDeck(commands, onStudy);
  /** The waiting link the user was told about, so each one says it once. */
  const told = useRef<DeepLink | null>(null);
  const naming = useRef(false);

  /** The deck a study link names. It throws when the decks can't be read. */
  const linkedDeck = async (name: string | null) => {
    const decks = await commands.decksGetAll();
    if (decks.status === "error") throw new Error(decks.error.message);
    return decks.data.find((d) => name !== null && sameName(d.name) === sameName(name));
  };

  const study = async (name: string | null) => {
    try {
      const deck = await linkedDeck(name);
      if (deck) await studyDeck(deck.id);
      else toast.show({ title: DECK.error.title, description: DECK.error.notFound, kind: "error" });
    } catch {
      toast.show({ title: HOME.toast.studyFailed, kind: "error" });
    }
  };

  const closeFirst = (title: string) => {
    toast.show({ id: WAITING_TOAST, title: STRINGS.toast.closeFirst(inTheWay() ?? "", title) });
  };
  /**
   * Says that the study link in `told` waits. Its name is a web page's own words, so only a deck of
   * this collection is named. One look at the decks at a time, for whichever link waits by then.
   */
  const tellStudy = async () => {
    if (naming.current) return;
    naming.current = true;
    let link: DeepLink | null;
    let title: string | undefined;
    do {
      link = told.current;
      title = undefined;
      if (link?.kind === "study") {
        title = await linkedDeck(link.deck).then(
          (deck) => deck?.name,
          () => undefined,
        );
      }
    } while (link !== told.current);
    naming.current = false;
    if (link?.kind === "study") closeFirst(title ?? STRINGS.toast.linkedDeck);
  };

  const open = (link: DeepLink): false | Promise<void> => {
    if (link.kind === "study" ? inTheWay() !== null : !onImport(link)) {
      // Told once, and never to close a dialog whose job is running: its result would be lost.
      if (told.current === link || document.querySelector("[data-job-running]")) return false;
      told.current = link;
      if (link.kind === "study") void tellStudy();
      else closeFirst(link.kind === "import" ? baseName(link.file) : link.name);
      return false;
    }
    // Whatever was told: a newer study link takes the place of the one that waited.
    if (told.current) toast.dismiss(WAITING_TOAST);
    told.current = null;
    return link.kind === "study" ? study(link.deck) : Promise.resolve();
  };

  // The shell passes on names only, and offers a page just the files Import can't open. However
  // many were dropped, the sheet says it once.
  useUntakenDrop(({ names }) => {
    if (names[0]) openLink({ kind: "refused", name: names[0] });
  });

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
