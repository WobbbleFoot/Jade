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
 */
import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { cx } from "./cx";
import { Kbd } from "./Kbd";

export type MenuSide = "top" | "bottom" | "left" | "right";
export type MenuAlign = "start" | "center" | "end";

/** Gap between a menu and its trigger, in CSS px (one step of the 4-pt grid). */
export const MENU_OFFSET = 4;

/** The menu surface: popover material, pops in, fades out (no movement under Reduce Motion). */
export const MENU_POPUP =
  "material min-w-48 max-w-80 max-h-(--available-height) overflow-y-auto rounded-md bg-material-popover p-1 text-body text-label shadow-popover outline-none origin-(--transform-origin) transition-[opacity,scale] spring-snappy data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:opacity-0 data-instant:transition-none motion-reduce:scale-100";

/** One row: [check] [icon] label … shortcut [chevron]. Highlight = accent fill (macOS). */
export const MENU_ITEM =
  "flex min-h-6 items-center gap-1.5 rounded-sm px-1.5 py-0.5 select-none cursor-default outline-none data-highlighted:bg-accent data-highlighted:text-accent-fg data-highlighted:[&_kbd]:text-accent-fg data-disabled:text-label-disabled data-disabled:[&_kbd]:text-label-disabled [&_svg]:size-4 [&_svg]:shrink-0";

export const MENU_ITEM_DESTRUCTIVE =
  "text-danger-text data-highlighted:bg-danger-fill data-highlighted:text-danger-fg";

/** The leading column every item reserves, so labels line up whether or not they're checked. */
const CHECK_COLUMN = "flex w-4 shrink-0 items-center justify-center";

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

function openHandler(onOpenChange: ((open: boolean) => void) | undefined) {
  return onOpenChange
    ? (next: boolean) => {
        onOpenChange(next);
      }
    : undefined;
}

export function Menu({
  trigger,
  children,
  side = "bottom",
  align = "start",
  label,
  disabled,
  open,
  defaultOpen,
  onOpenChange,
}: MenuProps) {
  return (
    <BaseMenu.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={openHandler(onOpenChange)}
      disabled={disabled}
    >
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner side={side} align={align} sideOffset={MENU_OFFSET} className="z-50">
          <BaseMenu.Popup className={MENU_POPUP} aria-label={label}>
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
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

export function ContextMenu({
  content,
  children,
  label,
  disabled,
  open,
  defaultOpen,
  onOpenChange,
}: ContextMenuProps) {
  return (
    <BaseContextMenu.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={openHandler(onOpenChange)}
      disabled={disabled}
    >
      <BaseContextMenu.Trigger render={children} />
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50">
          <BaseContextMenu.Popup className={MENU_POPUP} aria-label={label}>
            {content}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

interface ItemContentProps {
  check: ReactNode;
  icon: ReactNode;
  children: ReactNode;
  shortcut: string | undefined;
  trailing?: ReactNode;
}

function ItemContent({ check, icon, children, shortcut, trailing }: ItemContentProps) {
  return (
    <>
      <span className={CHECK_COLUMN}>{check}</span>
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <Kbd shortcut={shortcut} variant="subtle" className="ms-4" />}
      {trailing}
    </>
  );
}

interface ItemCommonProps {
  /** The label (already translated). */
  children: ReactNode;
  /** Leading icon (Lucide, 16 px). */
  icon?: ReactNode | undefined;
  /** Shortcut shown on the right ("Mod+N"); display only. */
  shortcut?: string | undefined;
  disabled?: boolean | undefined;
  /** Typeahead text when `children` isn't plain text. */
  textValue?: string | undefined;
  /** Close the menu when chosen. Default true for items, false for checkbox/radio items. */
  closeOnClick?: boolean | undefined;
}

export interface MenuItemProps extends ItemCommonProps {
  /** Called when the item is chosen (click, Enter or Space). */
  onSelect?: (() => void) | undefined;
  /** Danger styling for destructive commands (Delete…). */
  destructive?: boolean | undefined;
}

export function MenuItem({
  children,
  icon,
  shortcut,
  disabled,
  textValue,
  closeOnClick,
  onSelect,
  destructive,
}: MenuItemProps) {
  return (
    <BaseMenu.Item
      className={cx(MENU_ITEM, destructive && MENU_ITEM_DESTRUCTIVE)}
      disabled={disabled}
      label={textValue}
      closeOnClick={closeOnClick}
      onClick={() => onSelect?.()}
    >
      <ItemContent check={null} icon={icon} shortcut={shortcut}>
        {children}
      </ItemContent>
    </BaseMenu.Item>
  );
}

export interface MenuCheckboxItemProps extends ItemCommonProps {
  checked?: boolean | undefined;
  defaultChecked?: boolean | undefined;
  onCheckedChange?: ((checked: boolean) => void) | undefined;
}

export function MenuCheckboxItem({
  children,
  icon,
  shortcut,
  disabled,
  textValue,
  closeOnClick,
  checked,
  defaultChecked,
  onCheckedChange,
}: MenuCheckboxItemProps) {
  return (
    <BaseMenu.CheckboxItem
      className={MENU_ITEM}
      disabled={disabled}
      label={textValue}
      closeOnClick={closeOnClick}
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={
        onCheckedChange
          ? (next) => {
              onCheckedChange(next);
            }
          : undefined
      }
    >
      <ItemContent
        check={
          <BaseMenu.CheckboxItemIndicator>
            <Check aria-hidden="true" strokeWidth={2} />
          </BaseMenu.CheckboxItemIndicator>
        }
        icon={icon}
        shortcut={shortcut}
      >
        {children}
      </ItemContent>
    </BaseMenu.CheckboxItem>
  );
}

export interface MenuRadioGroupProps {
  value?: string | undefined;
  defaultValue?: string | undefined;
  onValueChange?: ((value: string) => void) | undefined;
  /** Optional group heading. */
  label?: string | undefined;
  children: ReactNode;
}

export function MenuRadioGroup({
  value,
  defaultValue,
  onValueChange,
  label,
  children,
}: MenuRadioGroupProps) {
  return (
    <BaseMenu.RadioGroup
      value={value}
      defaultValue={defaultValue}
      onValueChange={
        onValueChange
          ? (next: unknown) => {
              onValueChange(String(next));
            }
          : undefined
      }
    >
      {label && <BaseMenu.GroupLabel className={MENU_GROUP_LABEL}>{label}</BaseMenu.GroupLabel>}
      {children}
    </BaseMenu.RadioGroup>
  );
}

export interface MenuRadioItemProps extends ItemCommonProps {
  value: string;
}

export function MenuRadioItem({
  value,
  children,
  icon,
  shortcut,
  disabled,
  textValue,
  closeOnClick,
}: MenuRadioItemProps) {
  return (
    <BaseMenu.RadioItem
      className={MENU_ITEM}
      value={value}
      disabled={disabled}
      label={textValue}
      closeOnClick={closeOnClick}
    >
      <ItemContent
        check={
          <BaseMenu.RadioItemIndicator>
            <span aria-hidden="true" className="block size-1.5 rounded-full bg-current" />
          </BaseMenu.RadioItemIndicator>
        }
        icon={icon}
        shortcut={shortcut}
      >
        {children}
      </ItemContent>
    </BaseMenu.RadioItem>
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className={MENU_SEPARATOR} />;
}

export interface MenuGroupProps {
  /** Group heading (already translated). */
  label?: string | undefined;
  children: ReactNode;
}

export function MenuGroup({ label, children }: MenuGroupProps) {
  return (
    <BaseMenu.Group>
      {label && <BaseMenu.GroupLabel className={MENU_GROUP_LABEL}>{label}</BaseMenu.GroupLabel>}
      {children}
    </BaseMenu.Group>
  );
}

export interface SubmenuProps {
  /** The submenu's row label. */
  label: ReactNode;
  icon?: ReactNode | undefined;
  disabled?: boolean | undefined;
  children: ReactNode;
}

export function Submenu({ label, icon, disabled, children }: SubmenuProps) {
  return (
    <BaseMenu.SubmenuRoot disabled={disabled}>
      <BaseMenu.SubmenuTrigger className={MENU_ITEM} disabled={disabled}>
        <ItemContent
          check={null}
          icon={icon}
          shortcut={undefined}
          trailing={<ChevronRight aria-hidden="true" className="rtl:-scale-x-100" />}
        >
          {label}
        </ItemContent>
      </BaseMenu.SubmenuTrigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner alignOffset={-MENU_OFFSET} className="z-50">
          <BaseMenu.Popup className={MENU_POPUP}>{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}
