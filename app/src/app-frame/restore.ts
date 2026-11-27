/**
 * A restore replaced the collection: tell every window to drop its caches, exactly as a profile
 * switch does (`profile_switched`, CCR-15). The restore command itself is the core's (P08.05).
 */
import { events } from "../ipc/bindings";
import type { ProfilesApi } from "../features/profiles/api";

export async function announceRestore(api: Pick<ProfilesApi, "profilesCurrent">): Promise<void> {
  const current = await api.profilesCurrent();
  if (current.status === "ok" && current.data) {
    await events.profileSwitched.emit({ profile: current.data });
  }
}
