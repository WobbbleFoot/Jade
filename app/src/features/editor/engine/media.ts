/**
 * Media insertion: stores a file through IPC (`media.add_file`, which may rename it to avoid a
 * clash) and returns the field HTML that references it (ANALYSIS §15).
 */
import { type AppError, commands } from "../../../ipc/bindings";
import { escapeAttr, escapeText } from "./html";

export type MediaApi = Pick<typeof commands, "mediaAddFile">;

export const defaultMediaApi: MediaApi = commands;

const IMAGE_EXT = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "avif",
  "ico",
  "tif",
  "tiff",
]);
const SOUND_EXT = new Set([
  "mp3",
  "ogg",
  "oga",
  "opus",
  "wav",
  "m4a",
  "aac",
  "flac",
  "webm",
  "mp4",
  "m4v",
  "mov",
  "mkv",
  "3gp",
  "spx",
]);

export type MediaKind = "image" | "sound";

/** Classifies a filename by extension; `null` for types fields cannot reference. */
export function mediaKind(filename: string): MediaKind | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (IMAGE_EXT.has(ext)) return "image";
  if (SOUND_EXT.has(ext)) return "sound";
  return null;
}

/** Field HTML referencing a stored media file: `<img src="…">` or `[sound:…]`. */
export function mediaReferenceHtml(filename: string): string {
  return mediaKind(filename) === "image"
    ? `<img src="${escapeAttr(filename)}">`
    : `[sound:${escapeText(filename)}]`;
}

export type AddMediaResult =
  { status: "ok"; filename: string; html: string } | { status: "error"; error: AppError };

/** Stores `data` as `desiredName` and returns the reference HTML for the stored name. */
export async function addMediaFile(
  desiredName: string,
  data: Uint8Array,
  api: MediaApi = defaultMediaApi,
): Promise<AddMediaResult> {
  if (mediaKind(desiredName) === null) {
    return {
      status: "error",
      error: { kind: "InvalidInput", message: `unsupported media type: ${desiredName}` },
    };
  }
  const result = await api.mediaAddFile(desiredName, Array.from(data));
  if (result.status === "error") return result;
  return { status: "ok", filename: result.data, html: mediaReferenceHtml(result.data) };
}
