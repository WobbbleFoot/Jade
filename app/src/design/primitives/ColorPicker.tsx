/**
 * ColorPicker (DESIGN_SYSTEM §2.1, §3): the accent swatches of Settings › Appearance. A radio
 * group (Base UI): one tab stop, arrow keys move the choice, every swatch has a name (§7: never
 * colour alone). Each swatch paints itself with `data-accent` + `bg-accent`, so it shows exactly
 * the accent the app would use in the current theme and contrast mode.
 *
 *   <ColorPicker aria-label={t("settings.accent")} value={accent} onValueChange={setAccent}
 *     colorLabel={(c) => t(`accent.${c}`)} />
 */
import { Radio as BaseRadio } from "@base-ui/react/radio";
import { RadioGroup as BaseRadioGroup } from "@base-ui/react/radio-group";
import { ACCENT_COLORS, type AccentColor } from "../theme";
import { cx } from "./cx";
import { Tooltip } from "./Tooltip";

export interface ColorPickerProps {
  value?: AccentColor | undefined;
  defaultValue?: AccentColor | undefined;
  onValueChange?: ((value: AccentColor) => void) | undefined;
  /** The swatches, in order. Default: all accents (ACCENT_COLORS). */
  colors?: readonly AccentColor[] | undefined;
  /** Name of a colour (already translated): accessible name + tooltip. */
  colorLabel: (color: AccentColor) => string;
  disabled?: boolean | undefined;
  name?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  className?: string | undefined;
}

/** 20 px swatch, 28 px hit area (§7). The selected one gets a ring and a centre dot. */
export const COLOR_SWATCH =
  "group/swatch relative flex size-5 shrink-0 cursor-default items-center justify-center rounded-full bg-accent ring-1 ring-control-border ring-inset before:absolute before:-inset-1 before:content-[''] data-checked:ring-2 data-checked:ring-offset-2 data-checked:ring-offset-content data-checked:ring-accent data-disabled:opacity-50";
export const COLOR_SWATCH_DOT =
  "size-1.5 rounded-full bg-accent-fg opacity-0 transition-opacity spring-snappy group-data-checked/swatch:opacity-100";

export function ColorPicker({
  value,
  defaultValue,
  onValueChange,
  colors = ACCENT_COLORS,
  colorLabel,
  disabled,
  name,
  className,
  ...aria
}: ColorPickerProps) {
  return (
    <BaseRadioGroup<AccentColor>
      {...aria}
      value={value}
      defaultValue={defaultValue}
      onValueChange={
        onValueChange
          ? (next) => {
              onValueChange(next);
            }
          : undefined
      }
      disabled={disabled}
      name={name}
      className={cx("flex flex-wrap items-center gap-2 p-1", className)}
    >
      {colors.map((color) => (
        <Tooltip key={color} content={colorLabel(color)}>
          <BaseRadio.Root
            value={color}
            aria-label={colorLabel(color)}
            data-accent={color}
            className={COLOR_SWATCH}
          >
            <span aria-hidden="true" className={COLOR_SWATCH_DOT} />
          </BaseRadio.Root>
        </Tooltip>
      ))}
    </BaseRadioGroup>
  );
}
