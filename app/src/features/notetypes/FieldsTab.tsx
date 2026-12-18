/** Fields tab: reorder / rename / add / delete fields and edit the selected field's options. */
import { useState } from "react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { FormField, FormRow, FormSection } from "../../design/primitives/Field";
import { Stepper } from "../../design/primitives/Stepper";
import { TextField } from "../../design/primitives/TextField";
import { Toggle } from "../../design/primitives/Toggle";
import type { NoteFieldConfig, Notetype } from "../../ipc/bindings";
import { ItemList } from "./ItemList";
import { newField, removeField, reorderFields, uniqueName } from "./logic";
import { STRINGS } from "./strings";
import type { CheckName } from "./useDraftCheck";

const S = STRINGS.fields;

export function FieldsTab({
  draft,
  onChange,
  checkName,
}: {
  draft: Notetype;
  onChange: (next: Notetype) => void;
  checkName: CheckName;
}) {
  const [selected, setSelected] = useState(0);
  const sel = Math.min(selected, draft.fields.length - 1);
  const field = draft.fields[sel];
  const names = draft.fields.map((f) => f.name);

  const setConfig = (patch: Partial<NoteFieldConfig>) => {
    if (!field) return;
    onChange({
      ...draft,
      fields: draft.fields.map((f, i) =>
        i === sel ? { ...f, config: { ...f.config, ...patch } } : f,
      ),
    });
  };

  return (
    <div
      data-screen-scroller="fields"
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-5 @2xl:flex-row @2xl:overflow-visible"
    >
      <div className="flex min-h-0 w-full shrink-0 flex-col gap-2 @2xl:w-80">
        <ItemList
          label={S.list}
          names={names}
          selected={sel}
          onSelect={setSelected}
          onRename={(idx, name) => {
            onChange({
              ...draft,
              fields: draft.fields.map((f, i) => (i === idx ? { ...f, name } : f)),
            });
          }}
          onMove={(from, to) => {
            onChange(reorderFields(draft, from, to));
            if (from === sel) setSelected(to);
          }}
          onRemove={(idx) => {
            onChange(removeField(draft, idx));
          }}
          canRemove={draft.fields.length > 1}
          canReorder
          validate={(name, idx) => checkName("fields", idx, name)}
          renameLabel={S.rename}
          moveUpLabel={S.moveUp}
          moveDownLabel={S.moveDown}
          removeLabel={S.remove}
          badge={(idx) => (idx === draft.config.sortFieldIdx ? <Badge>{S.sortBadge}</Badge> : null)}
        />
        {draft.fields.length <= 1 && <p className="text-fine text-label-2">{S.lastField}</p>}
        <div>
          <Button
            onClick={() => {
              onChange({
                ...draft,
                fields: [...draft.fields, newField(uniqueName(S.newName, names), field)],
              });
              setSelected(draft.fields.length);
            }}
          >
            {S.add}
          </Button>
        </div>
      </div>
      {field && (
        <section
          aria-label={S.optionsFor(field.name)}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto"
        >
          <h3 className="text-reading font-semibold text-label">{S.optionsFor(field.name)}</h3>
          <FormField label={S.description} description={S.descriptionHint}>
            <TextField
              value={field.config.description}
              onValueChange={(description) => {
                setConfig({ description });
              }}
            />
          </FormField>
          <div className="flex flex-wrap gap-4">
            <FormField label={S.font} className="min-w-48 flex-1">
              <TextField
                value={field.config.fontName}
                onValueChange={(fontName) => {
                  setConfig({ fontName });
                }}
              />
            </FormField>
            <FormField label={S.fontSize}>
              <Stepper
                value={field.config.fontSize}
                min={6}
                max={72}
                decrementLabel={S.sizeDown}
                incrementLabel={S.sizeUp}
                onValueChange={(v) => {
                  if (v !== null) setConfig({ fontSize: v });
                }}
              />
            </FormField>
          </div>
          {/* A grouped form (§3): one row per switch, hairlines between them. */}
          <FormSection>
            <FormRow label={S.sortField} disabled={draft.config.sortFieldIdx === sel}>
              <Toggle
                checked={draft.config.sortFieldIdx === sel}
                disabled={draft.config.sortFieldIdx === sel}
                onCheckedChange={(on) => {
                  if (on) onChange({ ...draft, config: { ...draft.config, sortFieldIdx: sel } });
                }}
              />
            </FormRow>
            <FormRow label={S.sticky}>
              <Toggle
                checked={field.config.sticky}
                onCheckedChange={(sticky) => {
                  setConfig({ sticky });
                }}
              />
            </FormRow>
            <FormRow label={S.rtl}>
              <Toggle
                checked={field.config.rtl}
                onCheckedChange={(rtl) => {
                  setConfig({ rtl });
                }}
              />
            </FormRow>
            <FormRow label={S.plainText}>
              <Toggle
                checked={field.config.plainText}
                onCheckedChange={(plainText) => {
                  setConfig({ plainText });
                }}
              />
            </FormRow>
            <FormRow label={S.collapsed}>
              <Toggle
                checked={field.config.collapsed}
                onCheckedChange={(collapsed) => {
                  setConfig({ collapsed });
                }}
              />
            </FormRow>
            <FormRow label={S.excludeFromSearch}>
              <Toggle
                checked={field.config.excludeFromSearch}
                onCheckedChange={(excludeFromSearch) => {
                  setConfig({ excludeFromSearch });
                }}
              />
            </FormRow>
          </FormSection>
        </section>
      )}
    </div>
  );
}
