/**
 * Opens a link the user clicked on a card in the system browser (STUDY-WIRE B). Host side only.
 * Web pages open at once; `mailto:` asks first (A-MAILTO-ASK); nothing else opens. The capability of
 * each window that opens links (`capabilities/default.json` for main) holds the same limit.
 */
import { currentWindowKind } from "../platform/windows";
import { toast } from "../design/primitives/toast-store";
import { t } from "../i18n/ns/study";
import { requestMailLink } from "./mail-link";
import { MAX_LINK } from "./protocol";

export function openCardLink(url: string): Promise<void> {
  return open(url, requestMailLink);
}

/**
 * Web pages only, for the windows that may open nothing else (Add, Browse and Note Types in windows
 * of their own, `capabilities/commands-*.json`): nobody would see the question about a mail link.
 */
export function openWebCardLink(url: string): Promise<void> {
  return open(url, null);
}

async function open(url: string, mail: ((target: URL) => Promise<void>) | null): Promise<void> {
  if (url.length > MAX_LINK) return;
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return;
  }
  if (target.protocol === "mailto:") return mail?.(target);
  if (target.protocol !== "http:" && target.protocol !== "https:") return;
  if (target.href.length > MAX_LINK) return; // `é` becomes `%C3%A9`
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(target.href);
  } catch {
    toast.show({ id: "card-link", title: t("study.actions.linkFailed"), kind: "error" });
  }
}

/** A link in a card preview: as in Study in the main window, web pages only in any other (G16). */
export function openPreviewLink(url: string): void {
  void (currentWindowKind() === "main" ? openCardLink(url) : openWebCardLink(url));
}
