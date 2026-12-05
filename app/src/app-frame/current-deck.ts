import { commands } from "../ipc/bindings";

/**
 * Core's current deck (`curDeck`, the key the settings read too), read fresh: the deck a
 * current-deck study session studies. Null when it can't be read.
 */
export async function readCurrentDeck(
  api: Pick<typeof commands, "configGetJson"> = commands,
): Promise<number | null> {
  try {
    const result = await api.configGetJson("curDeck");
    return result.status === "ok" && typeof result.data === "number" ? result.data : null;
  } catch {
    return null;
  }
}
