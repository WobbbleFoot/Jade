/**
 * Modal surfaces (DESIGN_SYSTEM §3, §6, §7, §8): Dialog, Sheet and Alert, built on Base UI's
 * Dialog / AlertDialog (focus trapped inside, Escape closes, focus restored to the trigger,
 * `role="dialog"`/`"alertdialog"` with the title and description wired up, background inert).
 *
 *   Sheet   a task (a form, a picker). macOS: slides down from the top of the window, attached
 *           to it; elsewhere: a centred modal. `placement` overrides.
 *   Dialog  a centred modal for content that isn't tied to the window's top edge.
 *   Alert   a short question before something consequential. Cancel on the left, the action on
 *           the right; a destructive action is never the default (focus starts on Cancel) and
 *           also answers to ⌘⌫ / Ctrl+Backspace (§3). Copy (§8): the title asks the question,
 *           the message explains the consequence, the button names the action ("Delete deck").
 *           Prefer Undo (a toast) over an Alert when the action can be undone.
 *
 *   <Sheet open={open} onOpenChange={setOpen} title={t("deck.rename")}
 *          footer={<><DialogClose><Button>{t("cancel")}</Button></DialogClose>
 *                    <Button variant="primary" onClick={save}>{t("save")}</Button></>}>
 *     <TextField … />
 *   </Sheet>
 *
 *   <Alert open={confirming} onOpenChange={setConfirming} destructive
 *          title={t("deck.delete.title", { name })} message={t("deck.delete.body", { count })}
 *          confirmLabel={t("deck.delete")} cancelLabel={t("cancel")} onConfirm={remove} />
 *
 * Every surface fades; movement (slide, scale) is dropped under Reduce Motion.
 */
import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type { KeyboardEvent, ReactElement, ReactNode, RefObject } from "react";
import { useRef, useState } from "react";
import { matchesShortcut, parseShortcut } from "../../platform/shortcuts";
import { useOptionalAppearance } from "../theme/ThemeProvider";
import { detectPlatform, type Platform } from "../theme/system";
import { Button } from "./Button";
import { cx } from "./cx";

export type DialogSize = "sm" | "md" | "lg";
export type SheetPlacement = "auto" | "attached" | "centered";

/** The shortcut that confirms a destructive Alert (§3). */
export const DESTRUCTIVE_SHORTCUT = "Mod+Backspace";

export const MODAL_BACKDROP =
  "fixed inset-0 z-40 bg-scrim transition-opacity crossfade data-starting-style:opacity-0 data-ending-style:opacity-0";

/** Centring layer (scrolls if the dialog is taller than the window). */
export const MODAL_VIEWPORT_CENTERED =
  "fixed inset-0 z-50 grid place-items-center overflow-y-auto p-6";
/** Top-of-window layer for attached sheets. */
export const MODAL_VIEWPORT_ATTACHED = "fixed inset-x-0 top-0 z-50 flex justify-center px-6";

const POPUP_BASE =
  "flex w-full flex-col gap-4 bg-elevated p-5 text-body text-label shadow-sheet outline-none transition-[opacity,scale,translate] data-starting-style:opacity-0 data-ending-style:opacity-0";

export const MODAL_POPUP: Readonly<Record<"centered" | "attached", string>> = {
  centered: `${POPUP_BASE} rounded-xl spring-smooth motion-safe:data-starting-style:scale-96 motion-safe:data-ending-style:scale-96`,
  attached: `${POPUP_BASE} max-h-[90dvh] overflow-y-auto rounded-b-xl spring-gentle motion-safe:data-starting-style:-translate-y-full motion-safe:data-ending-style:-translate-y-full`,
};

export const MODAL_SIZES: Readonly<Record<DialogSize, string>> = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
};

export const MODAL_TITLE = "text-headline text-label";
export const MODAL_DESCRIPTION = "text-body text-label-2";
export const MODAL_FOOTER = "flex flex-wrap items-center justify-end gap-2 pt-1";

interface ModalCommonProps {
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** Element that opens it (optional: usually `open` is controlled). */
  trigger?: ReactElement | undefined;
  /** Heading (names the dialog). */
  title: ReactNode;
  /** One or two sentences under the title (describes the dialog). */
  description?: ReactNode | undefined;
  /** Body content. */
  children?: ReactNode | undefined;
  /** Buttons, right-aligned; the primary action last. Wrap Cancel in <DialogClose>. */
  footer?: ReactNode | undefined;
  /** Width class. Default `md`. */
  size?: DialogSize | undefined;
  /** Element focused on open (default: the first focusable element). */
  initialFocus?: RefObject<HTMLElement | null> | undefined;
  /** Close on a click outside. Default false for sheets, true for dialogs. */
  dismissible?: boolean | undefined;
  className?: string | undefined;
}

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
            className={cx(MODAL_POPUP[placement], MODAL_SIZES[size], className)}
            data-placement={placement}
            initialFocus={initialFocus}
          >
            <div className="flex flex-col gap-1">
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

export type DialogProps = ModalCommonProps;

/** A centred modal. */
export function Dialog({ dismissible = true, ...props }: DialogProps) {
  return <ModalSurface {...props} placement="centered" dismissible={dismissible} />;
}

export interface SheetProps extends ModalCommonProps {
  /** `auto` (default): attached to the window top on macOS, centred elsewhere (§6). */
  placement?: SheetPlacement | undefined;
  /** Platform override for `auto`. Default: the ThemeProvider's platform, else detected. */
  platform?: Platform | undefined;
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

export interface AlertProps {
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  trigger?: ReactElement | undefined;
  /** The question ("Delete 'Spanish'?"). */
  title: ReactNode;
  /** The consequence ("Its 1,204 cards will be deleted too."). */
  message?: ReactNode | undefined;
  /** Names the action ("Delete deck"). */
  confirmLabel: string;
  cancelLabel: string;
  /**
   * Runs the action. While a returned promise is pending the button shows a spinner; the alert
   * closes when it resolves and stays open if it rejects (report the error yourself).
   */
  onConfirm: () => void | Promise<void>;
  /** Called when the alert is dismissed without confirming. */
  onCancel?: (() => void) | undefined;
  /** Danger styling, Cancel as the default, ⌘⌫ to confirm. */
  destructive?: boolean | undefined;
  /** Platform override for the ⌘⌫ shortcut. */
  platform?: Platform | undefined;
}

export const ALERT_POPUP = `${POPUP_BASE} max-w-sm rounded-xl spring-smooth motion-safe:data-starting-style:scale-96 motion-safe:data-ending-style:scale-96`;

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
          >
            <div className="flex flex-col gap-1">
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
