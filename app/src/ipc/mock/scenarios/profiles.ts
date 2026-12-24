/**
 * Mock overrides for the `profiles` feature. Owner: ui-authoring.
 * Typical commands: profiles*, exportListBackups, exportBackupNow. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * `?openProblem=missing|damaged|inUse|newer|unreadable`: the profile can't be opened (the recovery
 * screen). With `backups=<n>|unreadable` (default 3) and `restore=ok|fail|noCopy|slow`; `slow` never ends.
 * Another profile, "Work", opens.
 *
 * `?backupTrouble=data|disk`: automatic backups fail (the notice).
 */
import type { BackupCause, OpenFailure, OpenProblem } from "../../bindings";
import { fail } from "../base";
import type { Scenario } from "./types";

const REASONS: readonly OpenFailure[] = ["missing", "damaged", "inUse", "newer", "unreadable"];
const CAUSES: readonly BackupCause[] = ["data", "disk"];
/** 2026-11-18, the newest backup. */
const NEWEST = 1_795_000_000;

function parse(search: string): OpenProblem | null {
  const params = new URLSearchParams(search);
  const reason = REASONS.find((r) => r === params.get("openProblem"));
  if (!reason) return null;
  return {
    profile: "User 1",
    reason,
    folder: "/profiles/User 1/collection.db",
    backups:
      params.get("backups") === "unreadable"
        ? null
        : Array.from({ length: Number(params.get("backups") ?? "3") }, (_, i) => ({
            path: `/backups/backup-${String(i)}.colpkg`,
            created: NEWEST - i * 86_400,
            sizeBytes: 1_482_112 - i * 9_000,
          })),
  };
}

export const profilesScenario: Scenario = () => {
  const search = typeof window === "undefined" ? "" : window.location.search;
  let problem = parse(search);
  if (problem === null) {
    const cause = CAUSES.find((c) => c === new URLSearchParams(search).get("backupTrouble"));
    if (!cause) return {};
    const backupTrouble = { profile: "User 1", cause };
    return { profilesHealth: () => ({ openProblem: null, backupTrouble }) };
  }
  const outcome = new URLSearchParams(search).get("restore") ?? "ok";
  return {
    profilesHealth: () => ({ openProblem: problem, backupTrouble: null }),
    profilesCurrent: () => (problem === null ? "User 1" : null),
    profilesList: () => [
      { name: "User 1", lastOpened: NEWEST },
      { name: "Work", lastOpened: NEWEST - 86_400 },
    ],
    profilesOpen: ({ name }) => {
      if (name === "User 1") fail("Db", "still closed", { reason: problem?.reason ?? "damaged" });
      problem = null;
      return null;
    },
    importColpkg: async () => {
      if (outcome === "slow") await new Promise(() => undefined);
      if (outcome === "noCopy") fail("Io", "disk full", { reason: "noCopy", cause: "diskFull" });
      if (outcome === "fail") fail("ImportFailed", "damaged package");
      problem = null;
      return { mediaFiles: 0, rawCopyPath: null };
    },
  };
};
