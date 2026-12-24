import { emit } from "@tauri-apps/api/event";
import type { ProfileSwitchedEvent } from "../bindings";

/** As the shell after a switch or a restore: every window hears of it before the command answers. */
export async function tellSwitched(profile: string): Promise<void> {
  const event: ProfileSwitchedEvent = { profile };
  // As in Rust, a failed broadcast never fails the command.
  await emit("profile_switched", event).catch(() => undefined);
}
