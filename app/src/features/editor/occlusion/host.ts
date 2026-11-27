/**
 * Host glue for the occlusion editor (P12.03b): recognising the note type and storing the picked
 * image through the existing media command, so no new IPC is needed.
 */
import type { Notetype } from "../../../ipc/bindings";
import { addMediaFile, type MediaApi } from "../engine/media";

/** True for the stock Image Occlusion note type (a cloze type whose stock kind says so). */
export function isOcclusionNotetype(nt: Pick<Notetype, "config">): boolean {
  return nt.config.originalStockKind === "imageOcclusion";
}

/** Stores a picked, pasted or dropped image as media; returns the stored filename or null. */
export async function storeOcclusionImage(file: File, api: MediaApi): Promise<string | null> {
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const r = await addMediaFile(file.name, data, api);
    return r.status === "ok" ? r.filename : null;
  } catch {
    return null;
  }
}
