/**
 * Menu and ContextMenu (DESIGN_SYSTEM §3): macOS-style menus with a checkmark column, icons and
 * right-aligned shortcuts. Built on Base UI's Menu / ContextMenu (roving focus, typeahead,
 * Escape, focus restore, submenus, collision-aware positioning, portal).
 *
 *   <Menu trigger={<Button>{t("sort")}</Button>}>
 *     <MenuItem icon={<Plus />} shortcut="Mod+N" onSelect={add}>{t("add")}</MenuItem>
 *     <MenuCheckboxItem checked={showSuspended} onCheckedChange={setShowSuspended}>…</MenuCheckboxItem>
 *     <MenuRadioGroup value={sort} onValueChange={setSort}>
 *       <MenuRadioItem value="due">{t("sort.due")}</MenuRadioItem>
 *     </MenuRadioGroup>
 *     <MenuSeparator />
 *     <Submenu label={t("move")}>…</Submenu>
 *     <MenuItem destructive onSelect={remove}>{t("delete")}</MenuItem>
 *   </Menu>
 *
 *   <ContextMenu content={<>…same items…</>}><DeckRow … /></ContextMenu>
 *
 * The items work in both. Shortcuts use the "Mod+Shift+K" grammar and only *display* the key: the
 * shortcut itself is bound by the command bus (app/src/platform). Labels are already translated.
 *
 * This module is the gate (SIZE-2, see lazy-popup.ts): the Base UI menus live in `MenuPopup.tsx`
 * and load after first paint. Until then a menu's trigger renders alone, as a button that says it
 * opens a menu; a click, ArrowDown/ArrowUp or right-click that comes first loads the code and then
 * opens the menu. The trigger (or context-menu target) may be rebuilt once when the code arrives.
 */
import {
  cloneElement,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { follow, lazyModule, pathWithin, useLazyModule, useLazyTrigger } from "./lazy-popup";

export type MenuSide = "top" | "bottom" | "left" | "right";
export type MenuAlign = "start" | "center" | "end";

/** Gap between a menu and its trigger, in CSS px (one step of the 4-pt grid). */
export const MENU_OFFSET = 4;

/** The menu surface: popover material, pops in, fades out (no movement under Reduce Motion). */
export const MENU_POPUP =
  // eslint-disable-next-line athena/no-bare-outline-none -- popup surface: the highlighted item is the focus indicator
  "material min-w-48 max-w-80 max-h-(--available-height) overflow-y-auto rounded-md bg-material-popover p-1 text-body text-label shadow-popover outline-none origin-(--transform-origin) transition-[opacity,scale] spring-snappy data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:opacity-0 data-instant:transition-none motion-reduce:scale-100";

/** One row: [check] [icon] label … shortcut [chevron]. Highlight = accent fill (macOS). */
export const MENU_ITEM =
  // eslint-disable-next-line athena/no-bare-outline-none -- roving highlight (data-highlighted) is the focus indicator
  "flex min-h-6 items-center gap-1.5 rounded-sm px-1.5 py-0.5 select-none cursor-default outline-none data-highlighted:bg-accent data-highlighted:text-accent-fg data-highlighted:[&_kbd]:text-accent-fg data-disabled:text-label-disabled data-disabled:[&_kbd]:text-label-disabled [&_svg]:size-4 [&_svg]:shrink-0";

export const MENU_ITEM_DESTRUCTIVE =
  "text-danger-text data-highlighted:bg-danger-fill data-highlighted:text-danger-fg";

export const MENU_SEPARATOR = "mx-1.5 my-1 h-px bg-separator";
export const MENU_GROUP_LABEL = "px-1.5 pt-1.5 pb-0.5 ps-7 text-footnote text-label-2 select-none";

interface MenuRootProps {
  /** The items. */
  children: ReactNode;
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
}

export interface MenuProps extends MenuRootProps {
  /** The element that opens the menu (one element that forwards ref and props, e.g. a Button). */
  trigger: ReactElement;
  /** Preferred side; flips on collision. Default `bottom`. */
  side?: MenuSide | undefined;
  /** Default `start`. */
  align?: MenuAlign | undefined;
  /** Accessible name of the menu, when the trigger's text doesn't describe it. */
  label?: string | undefined;
  /** Disable the trigger. */
  disabled?: boolean | undefined;
}

export interface ContextMenuProps extends MenuRootProps {
  /** The menu items (rendered when the menu opens). */
  content: ReactNode;
  /** The target area: one element that forwards ref and props. Right-click or long-press opens. */
  children: ReactElement;
  /** Accessible name of the menu. */
  label?: string | undefined;
  /** Disable the context menu (the native one is suppressed either way). */
  disabled?: boolean | undefined;
}

export type {
  MenuCheckboxItemProps,
  MenuGroupProps,
  MenuItemProps,
  MenuRadioGroupProps,
  MenuRadioItemProps,
  SubmenuProps,
} from "./MenuPopup";
import type {
  MenuCheckboxItemProps,
  MenuGroupProps,
  MenuItemProps,
  MenuRadioGroupProps,
  MenuRadioItemProps,
  SubmenuProps,
} from "./MenuPopup";

/** The menu code, in its own chunk. */
export const menuPopup = lazyModule(() => import("./MenuPopup"));

/** What the gate reads and adds on a trigger element. */
interface TriggerProps {
  disabled?: boolean | undefined;
  onClick?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  onKeyDown?: ((event: KeyboardEvent<HTMLElement>) => void) | undefined;
  onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  [attribute: `data-${string}` | `aria-${string}`]: unknown;
}

export function Menu(props: MenuProps) {
  const { impl, marker, force } = useLazyTrigger(menuPopup);
  // The stand-in trigger was used (click, ArrowDown/ArrowUp): open the menu when its code arrives.
  const [asked, setAsked] = useState(false);
  const { open, defaultOpen, onOpenChange } = props;
  const trigger = props.trigger as ReactElement<TriggerProps>;

  // Asked to be open before the code is here: fetch it now.
  const wantsOpen = open === true || defaultOpen === true;
  useEffect(() => {
    if (wantsOpen && impl === null) force();
    // `force` only starts the load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsOpen, impl]);
  // A controlled menu that the user opened before the code arrived: tell its owner.
  const controlled = open !== undefined;
  const loaded = impl !== null;
  useEffect(() => {
    if (loaded && asked && controlled) onOpenChange?.(true);
    // Once, when the code arrives after an early interaction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, asked]);

  if (impl !== null) {
    return (
      <impl.Menu
        {...props}
        trigger={cloneElement(trigger, marker)}
        defaultOpen={asked && !controlled ? true : defaultOpen}
      />
    );
  }
  // The stand-in: the trigger itself, announced as a (closed) menu button.
  return cloneElement(trigger, {
    ...marker,
    "aria-haspopup": "menu",
    "aria-expanded": false,
    disabled: props.disabled === true ? true : trigger.props.disabled,
    onClick: (event: MouseEvent<HTMLElement>) => {
      trigger.props.onClick?.(event);
      setAsked(true);
      force();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      trigger.props.onKeyDown?.(event);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setAsked(true);
        force();
      }
    },
  });
}

/**
 * Right-clicks (or the keyboard's menu key) that came before the menu code, by trigger: where
 * each happened (the point, and the element as a path under the trigger), so it can be replayed
 * there once the code is in.
 */
const earlyContextMenus = new Map<string, { x: number; y: number; path: number[] }>();

export function ContextMenu(props: ContextMenuProps) {
  const { impl, marker, element, force } = useLazyTrigger(menuPopup);
  const target = props.children as ReactElement<TriggerProps>;
  const key = marker["data-lazy-popup"];
  const loaded = impl !== null;
  useLayoutEffect(() => {
    const point = earlyContextMenus.get(key);
    if (!loaded || point === undefined) return;
    earlyContextMenus.delete(key);
    const root = element();
    if (!root) return;
    // Replay it on the same element (the target was rebuilt), so the menu opens for it, there.
    (follow(root, point.path) ?? root).dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: point.x,
        clientY: point.y,
      }),
    );
    // `element` only reads the DOM by id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, key]);
  useEffect(
    () => () => {
      earlyContextMenus.delete(key);
    },
    [key],
  );

  if (impl !== null) {
    return <impl.ContextMenu {...props}>{cloneElement(target, marker)}</impl.ContextMenu>;
  }
  return cloneElement(target, {
    ...marker,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      target.props.onContextMenu?.(event);
      // The native menu is suppressed either way.
      event.preventDefault();
      if (props.disabled === true) return;
      earlyContextMenus.set(key, {
        x: event.clientX,
        y: event.clientY,
        path:
          event.target instanceof Element
            ? (pathWithin(event.currentTarget, event.target) ?? [])
            : [],
      });
      force();
    },
  });
}

// The items render only inside an open menu, so the code has always loaded by then.

export function MenuItem(props: MenuItemProps) {
  const impl = useLazyModule(menuPopup);
  return impl && <impl.MenuItem {...props} />;
}

export function MenuCheckboxItem(props: MenuCheckboxItemProps) {
  const impl = useLazyModule(menuPopup);
  return impl && <impl.MenuCheckboxItem {...props} />;
}

export function MenuRadioGroup(props: MenuRadioGroupProps) {
  const impl = useLazyModule(menuPopup);
  return impl && <impl.MenuRadioGroup {...props} />;
}

export function MenuRadioItem(props: MenuRadioItemProps) {
  const impl = useLazyModule(menuPopup);
  return impl && <impl.MenuRadioItem {...props} />;
}

export function MenuSeparator() {
  const impl = useLazyModule(menuPopup);
  return impl && <impl.MenuSeparator />;
}

export function MenuGroup(props: MenuGroupProps) {
  const impl = useLazyModule(menuPopup);
  return impl && <impl.MenuGroup {...props} />;
}

export function Submenu(props: SubmenuProps) {
  const impl = useLazyModule(menuPopup);
  return impl && <impl.Submenu {...props} />;
}
