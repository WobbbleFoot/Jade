/**
 * Where the editor shows a collection media file (MEDIA-URL-WIRE). Stored field HTML keeps the
 * bare filename (`<img src="x.png">`); only the shown `src` goes through the media protocol, the
 * same base the card frame uses (`platform/protocols.ts`). Resolving against `document.baseURI`
 * turns the dev base `/media/` into an absolute URL. Module-level, so it is a stable reference.
 */
import { mediaUrl } from "../../card-frame/media-url";
import { mediaBase } from "../../platform/protocols";

export function editorMediaUrl(filename: string): string {
  return mediaUrl(filename, new URL(mediaBase(), document.baseURI).href);
}
