/**
 * `mailto:` links on cards (A-MAILTO-ASK). A deck's author writes them, so the user is asked first
 * and shown the whole link, as in the reference app (qt/aqt/url_schemes.py): Allow Once, Always
 * Allow or Cancel. `MailLinkDialog` (mounted once, in the main window) asks.
 */
import { toast } from "../design/primitives/toast-store";
import { t } from "../i18n/ns/study";
import { MAX_LINK } from "./protocol";

/** The parts of a letter a link may fill in (RFC 6068). No other header: some programs attach files. */
const HEADERS: ReadonlySet<string> = new Set(["to", "cc", "bcc", "subject", "body"]);

/** Written as `%XX`: whatever could end an argument on the mail program's command line. */
const UNSAFE = /[^A-Za-z0-9@.,;:+=_~%&?/*!-]/gu;
const LINE_BREAK = /%0[ad]/i;
/** & = / ? and quotes, as they are or as `%XX`: some programs take them for the start of a field. */
const NOT_IN_ADDRESS = /[&=/?'"]|%(?:2[267F]|3[DF])/i;
const LETTER = /^(?:subject|body)=/i;

/**
 * The link as it is shown and opened, or null when it is not one to open: only the address and the
 * known headers, plain characters only, line breaks only in the letter's text. An address holds
 * nothing that could be read as another field, and a comma only separates addresses.
 */
export function cleanMailLink(target: URL): string | null {
  const headers = target.search
    .slice(1)
    .split("&")
    .filter((h) => HEADERS.has((h.split("=")[0] ?? "").toLowerCase()))
    .map((h) => (LETTER.test(h) ? h.replaceAll(",", "%2C") : h));
  const notText = headers.filter((h) => !/^body=/i.test(h));
  if ([target.pathname, ...notText].some((part) => LINE_BREAK.test(part))) return null;
  // `to`, `cc` and `bcc` are addresses as well.
  const addresses = headers.filter((h) => !LETTER.test(h)).map((h) => h.slice(h.indexOf("=") + 1));
  if ([target.pathname, ...addresses].some((a) => NOT_IN_ADDRESS.test(a))) return null;
  const written = `mailto:${target.pathname}${headers.length > 0 ? "?" : ""}${headers.join("&")}`;
  const link = written.replace(UNSAFE, (c) =>
    [...new TextEncoder().encode(c)]
      .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
      .join(""),
  );
  return link.length > MAX_LINK ? null : link;
}

/**
 * "Always Allow", for this computer. Not in the collection: that can come from someone else's
 * backup, which must not answer for the user.
 */
const ALLOWED_KEY = "jade.mailLinks.allowed";

export function mailLinksAllowed(): boolean {
  try {
    return localStorage.getItem(ALLOWED_KEY) === "true";
  } catch {
    return false; // blocked storage: ask
  }
}

export function setMailLinksAllowed(allowed: boolean): void {
  try {
    if (allowed) localStorage.setItem(ALLOWED_KEY, "true");
    else localStorage.removeItem(ALLOWED_KEY);
  } catch {
    // Blocked storage: the question comes back.
  }
}

/** The link the user is asked about; null for none. */
let asked: string | null = null;
const listeners = new Set<() => void>();
const ask = (link: string | null) => {
  asked = link;
  for (const listener of [...listeners]) listener();
};

export const askedMailLink = (): string | null => asked;
export function onAskedMailLink(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function dismissMailLink(): void {
  ask(null);
}

/** Opens `link`, which `cleanMailLink` returned, in the user's email app. */
export async function openMailLink(link: string): Promise<void> {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(link);
  } catch {
    toast.show({ id: "card-link", title: t("study.mailLink.failed"), kind: "error" });
  }
}

/** A click on a card's mail link. One question at a time: a link that comes meanwhile is dropped. */
export async function requestMailLink(target: URL): Promise<void> {
  if (asked !== null) return;
  const link = cleanMailLink(target);
  if (link === null) return;
  if (mailLinksAllowed()) await openMailLink(link);
  else ask(link);
}
