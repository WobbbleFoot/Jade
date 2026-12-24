/**
 * Host glue for the occlusion editor (P12.03b): recognising the note type and storing the picked
 * image through the existing media command, so no new IPC is needed.
 */
import { MAX_MEDIA_FILE_BYTES, type Notetype } from "../../../ipc/bindings";
import { addMediaFile, mediaKind, type MediaApi } from "../engine/media";

/** True for the stock Image Occlusion note type (a cloze type whose stock kind says so). */
export function isOcclusionNotetype(nt: Pick<Notetype, "config">): boolean {
  return nt.config.originalStockKind === "imageOcclusion";
}

/** Why a picture can't be used. */
export type ImageProblem = "notImage" | "tooLarge" | "failed";
export type StoredImage =
  { status: "ok"; filename: string } | { status: "error"; problem: ImageProblem };

/** Stores a picked, pasted or dropped image as media. */
export async function storeOcclusionImage(file: File, api: MediaApi): Promise<StoredImage> {
  const refused = (problem: ImageProblem): StoredImage => ({ status: "error", problem });
  if (mediaKind(file.name) !== "image") return refused("notImage");
  if (file.size > MAX_MEDIA_FILE_BYTES) return refused("tooLarge");
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const r = await addMediaFile(file.name, data, api);
    return r.status === "ok" ? { status: "ok", filename: r.filename } : refused("failed");
  } catch {
    return refused("failed");
  }
}
