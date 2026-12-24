/** Whether a collection is open and its automatic backups work (CCR-COLLECTION-HEALTH). */
import { type CollectionHealth, commands, events } from "../ipc/bindings";

/** Calls `settle` with the health now and after every change. Returns the way to stop. */
export function followHealth(settle: (health: CollectionHealth) => void): () => void {
  let live = true;
  /** The event is newer than an answer that is still on its way. */
  let told = false;
  void commands.profilesHealth().then(
    (r) => {
      if (live && !told && r.status === "ok") settle(r.data);
    },
    () => undefined,
  );
  const listening = events.collectionHealth.listen(({ payload }) => {
    told = true;
    if (live) settle(payload);
  });
  // Rejects outside Tauri (a plain browser): nothing changes there.
  listening.catch(() => undefined);
  return () => {
    live = false;
    // `stop` is async inside, so its result is awaited here for the catch.
    void listening.then((stop: () => unknown) => stop()).catch(() => undefined);
  };
}
