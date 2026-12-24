/** The question before a card's `mailto:` link opens the user's email app (see `mail-link.ts`). */
import { useRef, useState, useSyncExternalStore } from "react";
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

export function MailLinkDialog() {
  const link = useSyncExternalStore(onAskedMailLink, askedMailLink);
  // The link stays readable while the dialog fades out.
  const [shown, setShown] = useState(link);
  if (link !== null && link !== shown) setShown(link);
  const cancel = useRef<HTMLButtonElement>(null);
  const open = () => {
    if (link === null) return;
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
            onClick={() => {
              setMailLinksAllowed(true);
              open();
            }}
          >
            {t("study.mailLink.always")}
          </Button>
          <Button ref={cancel} onClick={dismissMailLink}>
            {t("study.mailLink.cancel")}
          </Button>
          <Button variant="primary" onClick={open}>
            {t("study.mailLink.once")}
          </Button>
        </>
      }
    >
      {/* Whole, whatever its length: this is exactly what the email app gets. */}
      <p dir="ltr" className="text-reading break-all text-label">
        {shown}
      </p>
    </Dialog>
  );
}
