/**
 * The real menus, on Base UI's Menu / ContextMenu. Loaded after first paint by the gate in
 * `Menu.tsx` (SIZE-2); import `Menu`, `MenuItem`… from there, never this module.
 */
import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";
import { Kbd } from "./Kbd";
import {
  type ContextMenuProps,
  MENU_GROUP_LABEL,
  MENU_ITEM,
  MENU_ITEM_DESTRUCTIVE,
  MENU_OFFSET,
  MENU_POPUP,
  MENU_SEPARATOR,
  type MenuProps,
} from "./Menu";

/** The leading column every item reserves, so labels line up whether or not they're checked. */
const CHECK_COLUMN = "flex w-4 shrink-0 items-center justify-center";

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
  /** Id of the element that describes the item (why it's disabled, for example). */
  "aria-describedby"?: string | undefined;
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
  "aria-describedby": ariaDescribedBy,
}: MenuItemProps) {
  return (
    <BaseMenu.Item
      className={cx(MENU_ITEM, destructive && MENU_ITEM_DESTRUCTIVE)}
      disabled={disabled}
      aria-describedby={ariaDescribedBy}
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
