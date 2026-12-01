/**
 * Select / pop-up button (DESIGN_SYSTEM §3): pick one of a short list. Base UI Select: the menu
 * opens over the trigger with the selected item aligned to it (macOS pop-up button), typeahead,
 * ↑/↓, Home/End, Enter/Space, Escape, focus restore, hidden input for forms. Works inside a
 * FormField. For long or searchable lists use Combobox.
 *
 *   <FormRow label={t("settings.theme")}>
 *     <Select options={[{ value: "system", label: t("theme.system") }, …]} value={theme}
 *       onValueChange={setTheme} />
 *   </FormRow>
 *   <Select variant="plain" size="sm" aria-label={t("browse.sort")} … />   // toolbar
 */
import { Select as BaseSelect } from "@base-ui/react/select";
import { Check, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";
import { MENU_ITEM, MENU_OFFSET, MENU_POPUP } from "./Menu";
import { useControllableState } from "./useControllableState";

export interface SelectOption<V extends string = string> {
  value: V;
  /** Visible label (already translated); also the typeahead text when a string. */
  label: ReactNode;
  icon?: ReactNode | undefined;
  disabled?: boolean | undefined;
  /** Language and direction of this option's own text (a language picker lists each in its own). */
  lang?: string | undefined;
  dir?: "ltr" | "rtl" | undefined;
}

export type SelectSize = "sm" | "md";
/** `bordered`: a filled pop-up button (forms) · `plain`: no fill (toolbars, table headers). */
export type SelectVariant = "bordered" | "plain";

export interface SelectProps<V extends string = string> {
  options: readonly SelectOption<V>[];
  value?: V | null | undefined;
  defaultValue?: V | null | undefined;
  onValueChange?: ((value: V) => void) | undefined;
  /** Shown while nothing is selected. */
  placeholder?: ReactNode | undefined;
  size?: SelectSize | undefined;
  variant?: SelectVariant | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  name?: string | undefined;
  id?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  className?: string | undefined;
}

export const SELECT_TRIGGER =
  "press inline-flex min-w-0 cursor-default items-center justify-between gap-1.5 rounded-sm text-label select-none data-disabled:text-label-disabled [&_svg]:shrink-0 aria-invalid:ring-2 aria-invalid:ring-danger-text";
export const SELECT_VARIANTS: Readonly<Record<SelectVariant, string>> = {
  bordered: "bg-fill-3",
  plain: "bg-transparent",
};
/** Both sizes are `ui`, like the rows of the list: the selected row opens over the trigger. */
export const SELECT_SIZES: Readonly<Record<SelectSize, string>> = {
  sm: "min-h-(--control-sm) ps-2 pe-1 text-ui [&_svg]:size-4",
  md: "min-h-(--control-md) ps-2.5 pe-1.5 text-ui [&_svg]:size-4",
};
export const SELECT_ICON = "flex text-label-2";
/** Menu surface, at least as wide as the trigger. */
export const SELECT_POPUP = MENU_POPUP.replace("min-w-48", "min-w-(--anchor-width)");
/** Checkmark column like menus; the selected row shows a check. */
export const SELECT_ITEM = cx(MENU_ITEM, "ps-1");

export function Select<V extends string = string>({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  size = "md",
  variant = "bordered",
  disabled,
  required,
  name,
  id,
  className,
  ...aria
}: SelectProps<V>) {
  const [current, setCurrent] = useControllableState<V | null>(
    value,
    defaultValue ?? null,
    onValueChange as ((next: V | null) => void) | undefined,
  );
  const items = options.map((o) => ({ value: o.value, label: o.label }));
  return (
    <BaseSelect.Root<V>
      items={items}
      value={current}
      onValueChange={(next) => {
        if (next !== null) setCurrent(next);
      }}
      disabled={disabled}
      required={required}
      name={name}
      id={id}
    >
      <BaseSelect.Trigger
        {...aria}
        className={cx(SELECT_TRIGGER, SELECT_VARIANTS[variant], SELECT_SIZES[size], className)}
      >
        <BaseSelect.Value
          placeholder={placeholder}
          className="truncate data-placeholder:text-label-3"
        >
          {(selected: V | null) => {
            const option = options.find((o) => o.value === selected);
            if (option === undefined) return placeholder;
            // In the option's own language and direction, as in the open list (SELECT-TRIGGER-LANG).
            return option.lang === undefined && option.dir === undefined ? (
              option.label
            ) : (
              <span lang={option.lang} dir={option.dir}>
                {option.label}
              </span>
            );
          }}
        </BaseSelect.Value>
        <BaseSelect.Icon className={SELECT_ICON}>
          <ChevronsUpDown aria-hidden="true" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        {/* eslint-disable-next-line athena/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside */}
        <BaseSelect.Positioner sideOffset={MENU_OFFSET} className="z-50 outline-none">
          <BaseSelect.Popup className={SELECT_POPUP}>
            {/* eslint-disable-next-line athena/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside */}
            <BaseSelect.List className="outline-none">
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  lang={option.lang}
                  dir={option.dir}
                  className={SELECT_ITEM}
                >
                  <span className="flex w-4 shrink-0 items-center justify-center">
                    <BaseSelect.ItemIndicator>
                      <Check aria-hidden="true" />
                    </BaseSelect.ItemIndicator>
                  </span>
                  {option.icon}
                  <BaseSelect.ItemText className="min-w-0 flex-1 truncate">
                    {option.label}
                  </BaseSelect.ItemText>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
