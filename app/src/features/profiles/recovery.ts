/**
 * What a profile's collection that can't be opened means for the user, by reason: for the recovery
 * screen (nothing is open) and for the profiles list (a switch that failed).
 */
import type { OpenProblem } from "../../ipc/bindings";
import { STRINGS } from "./strings";

const s = STRINGS.recovery;

export type Way = "restore" | "tryAgain" | "openAnother" | "showFolder";
const WAYS: readonly Way[] = ["restore", "tryAgain", "openAnother", "showFolder"];

/** The one primary button when there is nothing to restore, by reason. */
const PRIMARY = {
  damaged: "openAnother",
  missing: "tryAgain",
  inUse: "tryAgain",
  newer: "openAnother",
  unreadable: "tryAgain",
} as const satisfies Record<OpenProblem["reason"], Way>;

/** What to say about it, and the ways on. */
export function describe({ profile, reason, backups }: OpenProblem) {
  const helps = reason === "damaged" || reason === "missing";
  const canRestore = helps && backups !== null && backups.length > 0;
  // Trying again reads the backups folder again too.
  const unreadable = helps && backups === null;
  const primary: Way = canRestore ? "restore" : unreadable ? "tryAgain" : PRIMARY[reason];
  return {
    title:
      reason === "inUse"
        ? s.inUseTitle(profile)
        : reason === "newer"
          ? s.newerTitle(profile)
          : s.title(profile),
    body:
      !helps || canRestore
        ? s.body[reason]
        : (unreadable ? s.bodyBackupsUnreadable : s.bodyNoBackups)[reason],
    canRestore,
    primary,
    others: WAYS.filter(
      (way) =>
        way !== primary &&
        (way !== "restore" || canRestore) &&
        // A newer app's file doesn't become older.
        (way !== "tryAgain" || reason !== "newer"),
    ),
  };
}
