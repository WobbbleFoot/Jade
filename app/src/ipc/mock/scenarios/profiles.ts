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
 *
 * `?switchProblem=<reason>`: "User 1" is open, and "Work" can't be. `backups` and `restore` as above.
 */
import type { BackupCause, OpenFailure, OpenProblem } from "../../bindings";
import { fail } from "../base";
import { tellSwitched } from "../switched";
import type { Scenario } from "./types";

const REASONS: readonly OpenFailure[] = ["missing", "damaged", "inUse", "newer", "unreadable"];
const CAUSES: readonly BackupCause[] = ["data", "disk"];
/** 2026-11-18, the newest backup. */
const NEWEST = 1_795_000_000;

/** The profile `key` asks to be broken, if any. */
function parse(search: string, key: string, profile: string): OpenProblem | null {
  const params = new URLSearchParams(search);
  const reason = REASONS.find((r) => r === params.get(key));
  if (!reason) return null;
  return {
    profile,
    reason,
    folder: `/profiles/${profile}/collection.db`,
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
  const atLaunch = parse(search, "openProblem", "User 1");
  let problem = atLaunch ?? parse(search, "switchProblem", "Work");
  if (problem === null) {
    const cause = CAUSES.find((c) => c === new URLSearchParams(search).get("backupTrouble"));
    if (!cause) return {};
    const backupTrouble = { profile: "User 1", cause };
    return {
      profilesHealth: () => ({ openProblem: null, switchProblem: null, backupTrouble }),
    };
  }
  let current = atLaunch ? null : "User 1";
  /** Whether the broken one was tried since another one was opened. */
  let tried = atLaunch !== null;
  const outcome = new URLSearchParams(search).get("restore") ?? "ok";
  return {
    profilesHealth: () => ({
      openProblem: current === null ? problem : null,
      switchProblem: current !== null && tried ? problem : null,
      backupTrouble: null,
    }),
    profilesCurrent: () => current,
    profilesList: () => [
      { name: "User 1", lastOpened: NEWEST },
      { name: "Work", lastOpened: NEWEST - 86_400 },
    ],
    profilesOpen: ({ name }) => {
      if (name === problem?.profile) {
        tried = true;
        fail("Db", "still closed", { reason: problem.reason });
      }
      current = name;
      tried = false;
      return null;
    },
    importColpkg: async ({ profile }) => {
      if (outcome === "slow") await new Promise(() => undefined);
      if (outcome === "noCopy") fail("Io", "disk full", { reason: "noCopy", cause: "diskFull" });
      if (outcome === "fail") fail("ImportFailed", "damaged package");
      if (profile === problem?.profile) problem = null;
      current = profile;
      await tellSwitched(profile);
      return { mediaFiles: 0, rawCopyPath: null, fixedValues: 0, droppedOther: 0 };
    },
  };
};
