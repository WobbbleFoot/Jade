/** The question before a card's `mailto:` link opens the user's email app (see `mail-link.ts`). */
import { type KeyboardEvent, useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../design/primitives/Button";
import { Dialog } from "../design/primitives/Dialog";
import { t } from "../i18n/ns/study";
import {
  askedMailLink,
  dismissMailLink,
  onAskedMailLink,
  openMailLink,
  setMailLinksAllowed,
} from "./mail-link";

/** How long the dialog is there before it takes a permission. */
const READING_MS = 500;

export function MailLinkDialog() {
  const link = useSyncExternalStore(onAskedMailLink, askedMailLink);
  // The link stays readable while the dialog fades out.
  const [shown, setShown] = useState(link);
  if (link !== null && link !== shown) setShown(link);
  const cancel = useRef<HTMLButtonElement>(null);
  // The card's author chose where the link sits: the second click of a double-click can fall on a
  // button nobody has read yet.
  const appeared = useRef(0);
  const pressed = useRef<number | null>(null);
  const appears = useCallback((el: HTMLElement | null) => {
    if (el === null) return;
    appeared.current = performance.now();
    pressed.current = null;
  }, []);
  const press = () => {
    pressed.current = performance.now();
  };
  const keyBegan = useRef(0);
  const key = (e: KeyboardEvent) => {
    if (!e.repeat) keyBegan.current = performance.now();
    pressed.current = keyBegan.current; // a held key presses again and again
  };
  /** A permission counts only when its press began after the dialog had been there for a while. */
  const allow = (always: boolean) => () => {
    const began = pressed.current ?? performance.now(); // null: a press from a screen reader
    pressed.current = null;
    if (link === null || began - appeared.current < READING_MS) return;
    if (always) setMailLinksAllowed(true);
    dismissMailLink();
    void openMailLink(link);
  };
  return (
    <Dialog
      open={link !== null}
      onOpenChange={(next) => {
        if (!next) dismissMailLink();
      }}
      title={t("study.mailLink.title")}
      description={t("study.mailLink.body")}
      initialFocus={cancel}
      footer={
        <>
          {/* The biggest permission stands apart, so it isn't pressed for the other two. */}
          <Button
            variant="plain"
            className="me-auto"
            onPointerDown={press}
            onKeyDown={key}
            onClick={allow(true)}
          >
            {t("study.mailLink.always")}
          </Button>
          <Button ref={cancel} onClick={dismissMailLink}>
            {t("study.mailLink.cancel")}
          </Button>
          <Button variant="primary" onPointerDown={press} onKeyDown={key} onClick={allow(false)}>
            {t("study.mailLink.once")}
          </Button>
        </>
      }
    >
      {/* Whole, whatever its length: this is exactly what the email app gets. */}
      <p key={shown} ref={appears} dir="ltr" className="text-reading break-all text-label">
        {shown}
      </p>
    </Dialog>
  );
}
