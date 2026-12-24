/**
 * The page's one way to the shell: `bindings.ts` (generated) and whoever names a command by hand send
 * it through here.
 *
 * The shell refuses a command that waited while another collection was opened (`anotherCollection`,
 * `docs/contracts/ipc.md`). That answer is here before the news of it (`profile_switched`), and the
 * new collection accepts whatever comes next: the retry, the next step, the click that waited for
 * this answer. So from such a refusal on, every command that needs the collection gets the same one
 * here and isn't sent, until the window is on the new collection (`collectionEpoch`).
 */
import { invoke as send, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import type { AppError } from "./bindings";
import { collectionEpoch } from "./collection-epoch";

/** Commands that don't touch the open collection, or name the profile they are for. */
export const FREE: ReadonlySet<string> = new Set([
  "app_info",
  "app_legal",
  "app_take_deep_links",
  "menu_set_undo_labels",
  "profiles_list",
  "profiles_current",
  "profiles_health",
  "profiles_open",
  "profiles_create",
  "profiles_rename",
  "profiles_remove",
  "jobs_new_id",
  "jobs_cancel",
  // The way out of a collection that doesn't open. The shell checks the profile it names.
  "import_colpkg",
  "windows_open",
  "windows_target",
  "windows_cancel_quit",
  "windows_close_sync_background",
  "windows_user_gesture",
]);

/**
 * The shell sends the news right after the switch, in the same command, to every window. A window
 * can only miss it while it loads, before it listens: then it goes on after this long. (The recovery
 * screen has nobody listening either, and `RecoveryGate` counts the new collection itself.)
 */
export const HOLD_MS = 10_000;

/** The refusal, and the collection its command was sent for. */
let closed: { error: unknown; epoch: number } | null = null;

export function invoke<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  const epoch = collectionEpoch();
  if (closed?.epoch === epoch && !FREE.has(command))
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the shell's own
    return Promise.reject(closed.error);
  const answer = send<T>(command, args, options);
  // Registered first, so it runs before whoever waits for the answer. Its own promise never rejects.
  answer.catch((error: unknown) => {
    if (isForAnotherCollection(error) && epoch === collectionEpoch()) hold(error, epoch);
  });
  return answer;
}

function hold(error: unknown, epoch: number): void {
  const mine = { error, epoch };
  closed = mine;
  setTimeout(() => {
    if (closed === mine) closed = null;
  }, HOLD_MS);
}

/** Whether `error` is a `Conflict` with `details.reason = reason`. */
export function refusedFor(error: unknown, reason: string): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { kind, details } = error as Partial<AppError>;
  return (
    kind === "Conflict" &&
    typeof details === "object" &&
    details !== null &&
    (details as { reason?: unknown }).reason === reason
  );
}

/**
 * The shell refused the command: another collection was opened while it waited. The screen is about
 * to start again, and what core has under the same id now isn't what it shows: nothing is retried,
 * and no further step is worth sending.
 */
export function isForAnotherCollection(error: unknown): boolean {
  return refusedFor(error, "anotherCollection");
}
