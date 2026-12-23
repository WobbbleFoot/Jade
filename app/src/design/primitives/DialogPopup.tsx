/**
 * The real modal surfaces, on Base UI's Dialog / AlertDialog. Loaded after first paint, or when a
 * dialog is first asked to open, by the gate in `Dialog.tsx` (SIZE-2); import `Dialog`, `Sheet`,
 * `Alert` and `DialogClose` from there, never this module.
 */
import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type { KeyboardEvent, ReactElement } from "react";
import { useRef, useState } from "react";
import { matchesShortcut, parseShortcut } from "../../platform/shortcuts";
import { useOptionalAppearance } from "../theme/ThemeProvider";
import { detectPlatform } from "../theme/system";
import { Button } from "./Button";
import { cx } from "./cx";
import {
  ALERT_POPUP,
  type AlertProps,
  DESTRUCTIVE_SHORTCUT,
  type DialogProps,
  MODAL_BACKDROP,
  MODAL_DESCRIPTION,
  MODAL_FOOTER,
  MODAL_POPUP,
  MODAL_SIZES,
  MODAL_TITLE,
  MODAL_VIEWPORT_ATTACHED,
  MODAL_VIEWPORT_CENTERED,
  type ModalCommonProps,
  type SheetProps,
} from "./Dialog";
import { useOpenerMemory } from "./opener-memory";

function changeHandler(onOpenChange: ((open: boolean) => void) | undefined) {
  return onOpenChange
    ? (next: boolean) => {
        onOpenChange(next);
      }
    : undefined;
}

function ModalSurface({
  placement,
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  footer,
  size = "md",
  initialFocus,
  dismissible,
  className,
}: ModalCommonProps & { placement: "centered" | "attached"; dismissible: boolean }) {
  const opener = useOpenerMemory();
  const surface = useRef<HTMLDivElement>(null);
  return (
    <BaseDialog.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={changeHandler(onOpenChange)}
      disablePointerDismissal={!dismissible}
    >
      {trigger && <BaseDialog.Trigger render={trigger} />}
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={MODAL_BACKDROP} />
        <BaseDialog.Viewport
          className={placement === "attached" ? MODAL_VIEWPORT_ATTACHED : MODAL_VIEWPORT_CENTERED}
        >
          <BaseDialog.Popup
            ref={surface}
            className={cx(MODAL_POPUP[placement], MODAL_SIZES[size], className)}
            data-placement={placement}
            initialFocus={initialFocus === "surface" ? surface : initialFocus}
            finalFocus={opener.finalFocus}
          >
            {opener.memory}
            <div className="flex flex-col gap-2">
              <BaseDialog.Title className={MODAL_TITLE}>{title}</BaseDialog.Title>
              {description && (
                <BaseDialog.Description className={MODAL_DESCRIPTION}>
                  {description}
                </BaseDialog.Description>
              )}
            </div>
            {children}
            {footer && <div className={MODAL_FOOTER}>{footer}</div>}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** A centred modal. */
export function Dialog({ dismissible = true, ...props }: DialogProps) {
  return <ModalSurface {...props} placement="centered" dismissible={dismissible} />;
}

/** A modal task surface, attached to the window on macOS. */
export function Sheet({ placement = "auto", platform, dismissible = false, ...props }: SheetProps) {
  const appearance = useOptionalAppearance();
  const resolvedPlatform = platform ?? appearance?.resolved.platform ?? detectPlatform();
  const resolved =
    placement === "auto" ? (resolvedPlatform === "mac" ? "attached" : "centered") : placement;
  return <ModalSurface {...props} placement={resolved} dismissible={dismissible} />;
}

/** Wraps an element (e.g. a Cancel Button) so pressing it closes the surrounding Dialog/Sheet/Alert. */
export function DialogClose({ children }: { children: ReactElement }) {
  return <BaseDialog.Close render={children} />;
}

export function Alert({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  trigger,
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  destructive = false,
  platform,
}: AlertProps) {
  const appearance = useOptionalAppearance();
  const resolvedPlatform = platform ?? appearance?.resolved.platform ?? detectPlatform();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = openProp ?? uncontrolledOpen;
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const opener = useOpenerMemory();

  const setOpen = (next: boolean) => {
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const confirm = async () => {
    if (busy) return;
    const result = onConfirm();
    if (result instanceof Promise) {
      setBusy(true);
      try {
        await result;
      } catch {
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      destructive &&
      matchesShortcut(parseShortcut(DESTRUCTIVE_SHORTCUT), event.nativeEvent, resolvedPlatform)
    ) {
      event.preventDefault();
      void confirm();
    }
  };

  return (
    <BaseAlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (!next) onCancel?.();
        setOpen(next);
      }}
    >
      {trigger && <BaseAlertDialog.Trigger render={trigger} />}
      <BaseAlertDialog.Portal>
        <BaseAlertDialog.Backdrop className={MODAL_BACKDROP} />
        <BaseAlertDialog.Viewport className={MODAL_VIEWPORT_CENTERED}>
          <BaseAlertDialog.Popup
            className={ALERT_POPUP}
            data-destructive={destructive || undefined}
            onKeyDown={onKeyDown}
            initialFocus={destructive ? cancelRef : confirmRef}
            finalFocus={opener.finalFocus}
          >
            {opener.memory}
            <div className="flex flex-col gap-2">
              <BaseAlertDialog.Title className={MODAL_TITLE}>{title}</BaseAlertDialog.Title>
              {message && (
                <BaseAlertDialog.Description className={MODAL_DESCRIPTION}>
                  {message}
                </BaseAlertDialog.Description>
              )}
            </div>
            <div className={MODAL_FOOTER}>
              <BaseAlertDialog.Close render={<Button ref={cancelRef} disabled={busy} />}>
                {cancelLabel}
              </BaseAlertDialog.Close>
              <Button
                variant={destructive ? "destructive" : "primary"}
                loading={busy}
                ref={confirmRef}
                aria-keyshortcuts={
                  destructive
                    ? resolvedPlatform === "mac"
                      ? "Meta+Backspace"
                      : "Control+Backspace"
                    : undefined
                }
                onClick={() => void confirm()}
              >
                {confirmLabel}
              </Button>
            </div>
          </BaseAlertDialog.Popup>
        </BaseAlertDialog.Viewport>
      </BaseAlertDialog.Portal>
    </BaseAlertDialog.Root>
  );
}
