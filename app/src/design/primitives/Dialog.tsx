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
 *
 * This module is the gate (SIZE-2, see lazy-popup.ts): the Base UI surfaces live in
 * `DialogPopup.tsx` and load after first paint, or at once when a dialog is asked to open. A
 * closed dialog renders nothing until then; one with a `trigger` renders the trigger alone, and a
 * click that comes first loads the code and opens the dialog.
 */
import {
  cloneElement,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useState,
} from "react";
import type { Platform } from "../theme/system";
import { lazyModule, useLazyTrigger } from "./lazy-popup";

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
  // eslint-disable-next-line jade/no-bare-outline-none -- popup surface: focus moves to a control inside
  "flex w-full flex-col gap-4 bg-elevated p-6 text-reading text-label shadow-sheet outline-none transition-[opacity,scale,translate] data-starting-style:opacity-0 data-ending-style:opacity-0";

export const MODAL_POPUP: Readonly<Record<"centered" | "attached", string>> = {
  centered: `${POPUP_BASE} rounded-lg spring-smooth motion-safe:data-starting-style:scale-96 motion-safe:data-ending-style:scale-96`,
  attached: `${POPUP_BASE} max-h-[90dvh] overflow-y-auto rounded-b-lg spring-gentle motion-safe:data-starting-style:-translate-y-full motion-safe:data-ending-style:-translate-y-full`,
};

export const MODAL_SIZES: Readonly<Record<DialogSize, string>> = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
};

// A long name must wrap inside the dialog at this size, never widen or overflow it.
export const MODAL_TITLE = "text-section-title text-balance break-words text-label";
export const MODAL_DESCRIPTION = "text-reading text-label-2";
export const MODAL_FOOTER = "flex flex-wrap items-center justify-end gap-2 pt-2";

export interface ModalCommonProps {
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
  /**
   * Element focused on open (default: the first focusable element). `"surface"`: the dialog itself,
   * for content that loads after it opens and then focuses its own first field; otherwise Cancel,
   * the only control until then, would take the focus.
   */
  initialFocus?: RefObject<HTMLElement | null> | "surface" | undefined;
  /** Close on a click outside. Default false for sheets, true for dialogs. */
  dismissible?: boolean | undefined;
  className?: string | undefined;
}

export type DialogProps = ModalCommonProps;

export interface SheetProps extends ModalCommonProps {
  /** `auto` (default): attached to the window top on macOS, centred elsewhere (§6). */
  placement?: SheetPlacement | undefined;
  /** Platform override for `auto`. Default: the ThemeProvider's platform, else detected. */
  platform?: Platform | undefined;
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

export const ALERT_POPUP = `${POPUP_BASE} max-w-md rounded-lg spring-smooth motion-safe:data-starting-style:scale-96 motion-safe:data-ending-style:scale-96`;

/** The dialog code, in its own chunk. */
export const dialogPopup = lazyModule(() => import("./DialogPopup"));

interface GateProps {
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  trigger?: ReactElement | undefined;
}

interface TriggerProps {
  onClick?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  [attribute: `data-${string}` | `aria-${string}`]: unknown;
}

/**
 * What every surface shares before its code is in: nothing for a closed dialog, the trigger alone
 * (announced as opening a dialog) for one that has a trigger. Returns the props to render the real
 * surface with once `impl` is set.
 */
function useDialogGate<P extends GateProps>(props: P) {
  const { impl, marker, force } = useLazyTrigger(dialogPopup);
  // The stand-in trigger was clicked: open the dialog when its code arrives.
  const [clicked, setClicked] = useState(false);
  const { open, defaultOpen, onOpenChange } = props;
  const trigger = props.trigger as ReactElement<TriggerProps> | undefined;

  // Asked to be open before the code is here: fetch it now.
  const wantsOpen = open === true || defaultOpen === true;
  useEffect(() => {
    if (wantsOpen && impl === null) force();
    // `force` only starts the load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsOpen, impl]);
  // A controlled dialog whose trigger was clicked before the code arrived: tell its owner.
  const controlled = open !== undefined;
  const loaded = impl !== null;
  useEffect(() => {
    if (loaded && clicked && controlled) onOpenChange?.(true);
    // Once, when the code arrives after an early click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, clicked]);

  const standIn =
    trigger === undefined
      ? null
      : cloneElement(trigger, {
          ...marker,
          "aria-haspopup": "dialog",
          "aria-expanded": false,
          onClick: (event: MouseEvent<HTMLElement>) => {
            trigger.props.onClick?.(event);
            setClicked(true);
            force();
          },
        });
  const real: P = {
    ...props,
    trigger: trigger === undefined ? undefined : cloneElement(trigger, marker),
    defaultOpen: clicked && !controlled ? true : defaultOpen,
  };
  return { impl, standIn, real };
}

/** A centred modal. */
export function Dialog(props: DialogProps) {
  const { impl, standIn, real } = useDialogGate(props);
  return impl === null ? standIn : <impl.Dialog {...real} />;
}

/** A modal task surface, attached to the window on macOS. */
export function Sheet(props: SheetProps) {
  const { impl, standIn, real } = useDialogGate(props);
  return impl === null ? standIn : <impl.Sheet {...real} />;
}

export function Alert(props: AlertProps) {
  const { impl, standIn, real } = useDialogGate(props);
  return impl === null ? standIn : <impl.Alert {...real} />;
}

/** Wraps an element (e.g. a Cancel Button) so pressing it closes the surrounding Dialog/Sheet/Alert. */
export function DialogClose({ children }: { children: ReactElement }) {
  // Rendered inside an open surface, so the code is always in by then.
  const impl = dialogPopup.get();
  return impl === null ? children : <impl.DialogClose>{children}</impl.DialogClose>;
}
