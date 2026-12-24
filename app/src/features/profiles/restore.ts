/**
 * What `import_colpkg` answered (`docs/contracts/ipc.md`), for every screen that restores. No texts
 * in here: the import sheet uses it without loading those of Profiles.
 */
import type { AppError, OpenFailure, RestoreResult } from "../../ipc/bindings";
import type { Result } from "../maintenance/api";

function details(error: AppError): Readonly<Record<string, unknown>> {
  const d = error.details;
  return typeof d === "object" && d !== null && !Array.isArray(d) ? d : {};
}

/** No copy of the collection could be made first, so nothing was replaced. */
export function isNoCopy(error: AppError): boolean {
  return details(error)["reason"] === "noCopy";
}

/** Not the profile the user agreed to replace is open now, so nothing was replaced. */
export function isOtherProfile(error: AppError): boolean {
  return details(error)["reason"] === "otherProfile";
}

/** Another program holds the collection, so nothing was replaced. */
export function isInUse(error: AppError): boolean {
  return details(error)["reason"] === "inUse";
}

const OPEN_FAILURES: ReadonlySet<unknown> = new Set<OpenFailure>([
  "missing",
  "damaged",
  "inUse",
  "newer",
  "unreadable",
]);

/**
 * The profile couldn't be opened: not the fault of a backup that was being restored. Also when the
 * old rows are not back in place (`notPutBack`): only opening the profile again puts them there.
 */
export function isOpenFailure(error: AppError): boolean {
  const { reason } = details(error);
  return OPEN_FAILURES.has(reason) || reason === "notPutBack";
}

/** Another program changed the collection file while the backup was being restored: it was left. */
export function changedMeanwhile(error: AppError): boolean {
  return details(error)["reason"] === "changedMeanwhile";
}

/** The profile that couldn't be opened is open now, with its own collection: nothing was replaced. */
export function opensAgain(error: AppError): boolean {
  return details(error)["reason"] === "opensAgain";
}

/** What was changed in the data of the file: as in the log of an import (A-P08.02, A-P08.04). */
export interface Repairs {
  /** Values corrected while it was read. */
  fixedValues: number;
  /** Items whose add-on data was too large and is gone. */
  droppedOther: number;
}

export interface Replaced extends Repairs {
  /** Whether the profile opened again. */
  opened: boolean;
  /** The copy of the old collection file, when no normal backup of it could be made. */
  rawCopyPath: string | null;
}

/** Ok once the new collection is in place, also when it doesn't open; an error: nothing changed. */
export function restoreOutcome(answer: Result<RestoreResult>): Result<Replaced> {
  if (answer.status === "ok") {
    const { rawCopyPath, fixedValues, droppedOther } = answer.data;
    return { status: "ok", data: { opened: true, rawCopyPath, fixedValues, droppedOther } };
  }
  const { reason, rawCopyPath, fixedValues, droppedOther } = details(answer.error);
  if (reason !== "replacedNotOpened") return answer;
  return {
    status: "ok",
    data: {
      opened: false,
      rawCopyPath: typeof rawCopyPath === "string" ? rawCopyPath : null,
      fixedValues: Number(fixedValues ?? 0),
      droppedOther: Number(droppedOther ?? 0),
    },
  };
}
