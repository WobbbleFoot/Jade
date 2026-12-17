/** Options tab: sort field and LaTeX header/footer (ANALYSIS §11.3). */
import { FormField } from "../../design/primitives/Field";
import { Select } from "../../design/primitives/Select";
import { TextArea } from "../../design/primitives/TextField";
import { Toggle } from "../../design/primitives/Toggle";
import type { Notetype, NotetypeConfig } from "../../ipc/bindings";
import { STRINGS } from "./strings";

const S = STRINGS.options;

export function OptionsTab({
  draft,
  onChange,
}: {
  draft: Notetype;
  onChange: (next: Notetype) => void;
}) {
  const set = (patch: Partial<NotetypeConfig>) => {
    onChange({ ...draft, config: { ...draft.config, ...patch } });
  };
  return (
    <div
      data-screen-scroller="options"
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-5"
    >
      <FormField label={S.sortField} description={S.sortHint}>
        <Select
          options={draft.fields.map((f, i) => ({ value: String(i), label: f.name }))}
          value={String(draft.config.sortFieldIdx)}
          onValueChange={(v) => {
            set({ sortFieldIdx: Number(v) });
          }}
        />
      </FormField>
      <h3 className="text-reading font-semibold text-label">{S.latex}</h3>
      <FormField label={S.latexPre}>
        <TextArea
          rows={6}
          spellCheck={false}
          className="font-mono"
          value={draft.config.latexPre}
          onValueChange={(latexPre) => {
            set({ latexPre });
          }}
        />
      </FormField>
      <FormField label={S.latexPost}>
        <TextArea
          rows={3}
          spellCheck={false}
          className="font-mono"
          value={draft.config.latexPost}
          onValueChange={(latexPost) => {
            set({ latexPost });
          }}
        />
      </FormField>
      <Toggle
        label={S.latexSvg}
        checked={draft.config.latexSvg}
        onCheckedChange={(latexSvg) => {
          set({ latexSvg });
        }}
      />
    </div>
  );
}
