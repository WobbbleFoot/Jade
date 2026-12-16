/**
 * Forms (DESIGN_SYSTEM §3, §7): FormField (label + control + help + error), and the Settings-style
 * grouped form — Form › FormSection (header/footer) › FormRow (label left, control right).
 *
 *   <FormField label={t("deck.name")} description={t("deck.nameHelp")} error={nameError}>
 *     <TextField value={name} onValueChange={setName} />
 *   </FormField>
 *
 *   <Form onSubmit={save}>
 *     <FormSection header={t("settings.review")} footer={t("settings.reviewHelp")}>
 *       <FormRow label={t("settings.sounds")}><Toggle /></FormRow>
 *       <FormRow label={t("settings.limit")} description={t("…")}><Stepper … /></FormRow>
 *     </FormSection>
 *   </Form>
 *
 * Built on Base UI Field: the label targets the control, and the control's `aria-describedby`
 * lists the description and the error; `aria-invalid` is set while the field is invalid. Every
 * control in this folder (TextField, TextArea, SearchField, Select, Combobox, Stepper, Slider,
 * Toggle, Checkbox) picks the field up automatically. Labels and messages are already translated.
 *
 * Validation: pass `error` for errors decided elsewhere (core, server), or `validate` for inline
 * checks run on blur (default) / change / submit. Never colour alone: errors carry an icon + text.
 */
import { Field } from "@base-ui/react/field";
import { Form as BaseForm } from "@base-ui/react/form";
import { CircleAlert } from "lucide-react";
import { type ComponentProps, type ReactNode, type SyntheticEvent, useId } from "react";
import { cx } from "./cx";
import { InfoBeside, InfoHover, type InfoProp } from "./InfoHover";
import { TILE, TILE_ON_SHEET } from "./Tile";

export type ValidationMode = "onBlur" | "onChange" | "onSubmit";
export type FormFieldLayout = "stacked" | "row";

export interface FormFieldProps {
  /** Visible label (already translated). */
  label?: ReactNode | undefined;
  /** Help text under the control (or under the label in `row` layout). */
  description?: ReactNode | undefined;
  /**
   * An explanation behind a Jade ⓘ beside the label (AW-SETTINGS), instead of visible help text:
   * shown on hover, focus or click, and always the control's accessible description. `label` is
   * the ⓘ's own name, already translated ("About Learn-ahead limit").
   */
  info?: InfoProp | undefined;
  /** An error decided elsewhere: marks the field invalid and shows the message. */
  error?: ReactNode | undefined;
  /** Inline validation: return a message (or messages) when invalid, `null` when valid. */
  validate?: ((value: unknown) => string | string[] | null | undefined) | undefined;
  /** When `validate` runs. Default `onBlur`. */
  validationMode?: ValidationMode | undefined;
  disabled?: boolean | undefined;
  /** Form name (overrides the control's). */
  name?: string | undefined;
  /** `stacked` (default): label above. `row`: label left, control right (Settings). */
  layout?: FormFieldLayout | undefined;
  children: ReactNode;
  className?: string | undefined;
}

export const FIELD_LAYOUT: Readonly<Record<FormFieldLayout, string>> = {
  stacked: "flex flex-col gap-1",
  // 12 px here + 12 px on the group tile = 24 px, the header's inset. Rows that screens build by
  // hand carry the same `px-3`, so they line up without edits.
  row: "flex min-h-(--row-list) flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2",
};
/** Above a field the label is chrome (`ui`, secondary); in a row it is content (`reading`). */
export const FIELD_LABEL: Readonly<Record<FormFieldLayout, string>> = {
  stacked: "text-ui text-label-2 select-none cursor-default data-disabled:text-label-disabled",
  row: "text-reading text-label select-none cursor-default data-disabled:text-label-disabled",
};
export const FIELD_DESCRIPTION = "text-fine text-label-2";
export const FIELD_ERROR =
  "flex items-start gap-1 text-ui text-danger-text [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0";

/** `error` given: always shown. Otherwise Base UI shows the `validate` message when invalid. */
function FieldError({ error }: { error: ReactNode }) {
  const render = (props: ComponentProps<"div">) => {
    const { children, ...rest } = props;
    return (
      <div {...rest}>
        <CircleAlert aria-hidden="true" />
        <span>{children}</span>
      </div>
    );
  };
  // Passing `children={undefined}` would hide Base UI's own message, so only pass it when set.
  return error === undefined ? (
    <Field.Error className={FIELD_ERROR} render={render} />
  ) : (
    <Field.Error match className={FIELD_ERROR} render={render}>
      {error}
    </Field.Error>
  );
}

export function FormField({
  label,
  description,
  info,
  error,
  validate,
  validationMode = "onBlur",
  disabled,
  name,
  layout = "stacked",
  children,
  className,
}: FormFieldProps) {
  const labelText = label !== undefined && (
    <Field.Label className={FIELD_LABEL[layout]}>{label}</Field.Label>
  );
  // The ⓘ sits beside the label, outside it, so pressing it never moves focus to the control.
  const labelEl =
    info === undefined ? (
      labelText
    ) : (
      <div className="flex items-center gap-1">
        {labelText}
        <InfoHover label={info.label}>{info.text}</InfoHover>
      </div>
    );
  const descriptionEl = (description !== undefined || info !== undefined) && (
    <>
      {description !== undefined && (
        <Field.Description className={FIELD_DESCRIPTION}>{description}</Field.Description>
      )}
      {info !== undefined && <Field.Description className="sr-only">{info.text}</Field.Description>}
    </>
  );
  const hasError = error !== undefined && error !== null && error !== false;
  const errorEl = (hasError || validate !== undefined) && (
    <FieldError error={hasError ? error : undefined} />
  );
  return (
    <Field.Root
      name={name}
      disabled={disabled}
      invalid={hasError ? true : undefined}
      validate={validate ? (value) => validate(value) ?? null : undefined}
      validationMode={validationMode}
      className={cx(FIELD_LAYOUT[layout], className)}
    >
      {layout === "row" ? (
        <>
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
            {labelEl}
            {descriptionEl}
          </div>
          <div className="flex max-w-full flex-col items-end gap-1">
            {children}
            {errorEl}
          </div>
        </>
      ) : (
        <>
          {labelEl}
          {children}
          {descriptionEl}
          {errorEl}
        </>
      )}
    </Field.Root>
  );
}

export interface FormProps {
  /** Called on submit (Enter in a text field or a submit button) once every field is valid. */
  onSubmit?: ((values: Record<string, unknown>) => void) | undefined;
  /** Errors from the server/core keyed by field `name`; shown on the matching fields. */
  errors?: Record<string, string | string[]> | undefined;
  /** Default `onBlur` (fields can override). */
  validationMode?: ValidationMode | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  children: ReactNode;
  className?: string | undefined;
}

export const FORM = "flex flex-col gap-6";

export function Form({
  onSubmit,
  errors,
  validationMode = "onBlur",
  children,
  className,
  ...aria
}: FormProps) {
  return (
    <BaseForm
      {...aria}
      errors={errors}
      validationMode={validationMode}
      onFormSubmit={
        onSubmit
          ? (values) => {
              onSubmit(values);
            }
          : undefined
      }
      // Base UI only calls preventDefault when onFormSubmit is set; never navigate.
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
      }}
      className={cx(FORM, className)}
    >
      {children}
    </BaseForm>
  );
}

export interface FormSectionProps {
  /** Section title above the group (already translated). Also the group's accessible name. */
  header?: ReactNode | undefined;
  /**
   * `caption` (default): a small secondary label above the group. `title`: an `h2` in
   * `tile-title` (Settings, AW-SETTINGS: "Like Today's 'Decks'").
   */
  headerStyle?: "caption" | "title" | undefined;
  /** An explanation of the whole group behind a Jade ⓘ beside the header; also its description. */
  info?: InfoProp | undefined;
  /** Footnote under the group. */
  footer?: ReactNode | undefined;
  /**
   * What the group sits on. `window` (default): the content tile. `sheet`: inside a sheet or
   * dialog, where a tile takes the quiet fill `--fill-3` (§3 Tile, "On a sheet or dialog").
   */
  surface?: "window" | "sheet" | undefined;
  /** Accessible name when there's no header. */
  "aria-label"?: string | undefined;
  /** FormRows. */
  children: ReactNode;
  className?: string | undefined;
}

export const FORM_SECTION_HEADER = "px-6 pb-2 text-ui font-semibold text-label-2 select-none";
/** A group title (AW-SETTINGS): the size of a deck tile's name, in the label colour. */
export const FORM_SECTION_TITLE = "pb-3 text-tile-title text-label";
/**
 * The group is a tile (§3). Half the inset is the tile's, half the row's: text sits 24 px in,
 * level with the header and footer, and the hairlines between rows stop 12 px from the edges.
 */
export const FORM_SECTION_BODY = cx(TILE, "flex flex-col divide-y divide-separator px-3");
/**
 * The group on a sheet or dialog (§3 Tile, "On a sheet or dialog": a tile takes the quiet fill
 * `--fill-3`): the same body on `TILE_ON_SHEET`, so it stays visible on `--bg-elevated`.
 */
export const FORM_SECTION_BODY_SHEET = cx(
  TILE_ON_SHEET,
  "flex flex-col divide-y divide-separator px-3",
);
export const FORM_SECTION_FOOTER = "px-6 pt-2 text-fine text-label-2";

export function FormSection({
  header,
  headerStyle = "caption",
  info,
  footer,
  surface = "window",
  children,
  className,
  ...aria
}: FormSectionProps) {
  const headerId = useId();
  const footerId = useId();
  const infoId = useId();
  const describedBy = [footer === undefined ? null : footerId, info === undefined ? null : infoId]
    .filter((id) => id !== null)
    .join(" ");
  const headerEl =
    header === undefined ? null : headerStyle === "title" ? (
      <h2 id={headerId}>{header}</h2>
    ) : (
      <div id={headerId}>{header}</div>
    );
  return (
    <div
      role="group"
      aria-label={header === undefined ? aria["aria-label"] : undefined}
      aria-labelledby={header === undefined ? undefined : headerId}
      aria-describedby={describedBy === "" ? undefined : describedBy}
      className={cx("flex flex-col", className)}
    >
      {header !== undefined && headerStyle === "caption" && info === undefined ? (
        // Unchanged for every screen that doesn't opt in.
        <div id={headerId} className={FORM_SECTION_HEADER}>
          {header}
        </div>
      ) : (
        headerEl !== null && (
          <div
            className={cx(
              "flex items-center gap-1",
              headerStyle === "title" ? FORM_SECTION_TITLE : FORM_SECTION_HEADER,
            )}
          >
            {headerEl}
            {info !== undefined && <InfoBeside info={info} descriptionId={infoId} />}
          </div>
        )
      )}
      {info !== undefined && header === undefined && (
        // No visible header: the ⓘ still shows, at the header's place.
        <div className={cx("flex items-center gap-1", FORM_SECTION_HEADER)}>
          <InfoBeside info={info} descriptionId={infoId} />
        </div>
      )}
      <div
        data-tile=""
        className={surface === "sheet" ? FORM_SECTION_BODY_SHEET : FORM_SECTION_BODY}
      >
        {children}
      </div>
      {footer !== undefined && (
        <div id={footerId} className={FORM_SECTION_FOOTER}>
          {footer}
        </div>
      )}
    </div>
  );
}

export type FormRowProps = Omit<FormFieldProps, "layout">;

/** A Settings row: label (+ footnote) on the left, the control on the right. */
export function FormRow(props: FormRowProps) {
  return <FormField {...props} layout="row" />;
}
