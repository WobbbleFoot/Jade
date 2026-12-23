/**
 * Opens a link the user clicked on a card in the system browser (STUDY-WIRE B). Host side only.
 * Web pages only: `mailto:` waits for its own question (A-MAILTO-ASK). The capability of the main
 * window (`capabilities/default.json`) holds the same limit.
 */
import { toast } from "../design/primitives/toast-store";
import { t } from "../i18n/ns/study";
import { MAX_LINK } from "./protocol";

export async function openCardLink(url: string): Promise<void> {
  if (url.length > MAX_LINK) return;
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return;
  if (target.href.length > MAX_LINK) return; // `é` becomes `%C3%A9`
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(target.href);
  } catch {
    toast.show({ id: "card-link", title: t("study.actions.linkFailed"), kind: "error" });
  }
}
