/**
 * Appearance tab (§5.9, §2.1–2.2, §7). Theme, accent, text size and accessibility toggles are
 * per-device and apply live through `useAppearance()`. Custom themes go through `ThemeAdapter`
 * (P14.03 integration point, see `themes.ts`).
 */
import { useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { ColorPicker } from "../../design/primitives/ColorPicker";
import { FormRow, FormSection } from "../../design/primitives/Field";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Select } from "../../design/primitives/Select";
import { TILE } from "../../design/primitives/Tile";
import {
  BUILT_IN_THEME_IDS,
  type ColorSchemePreference,
  type SystemToggle,
  TEXT_SIZES,
  type TextSize,
  useAppearance,
} from "../../design/theme";
import { commands } from "../../ipc/bindings";
import { type InsightsApi, InsightsSection } from "./InsightsSection";
import { GroupRow, PanelBody, about } from "./panels";
import { STRINGS } from "./strings";
import { type ContrastWarning, type ThemeAdapter, useThemeAdapter } from "./themes";

function SystemToggleRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SystemToggle;
  onChange: (v: SystemToggle) => void;
}) {
  const s = STRINGS.appearance;
  return (
    <FormRow label={label}>
      <Select<SystemToggle>
        options={[
          { value: "system", label: s.toggleSystem },
          { value: "on", label: s.toggleOn },
          { value: "off", label: s.toggleOff },
        ]}
        value={value}
        onValueChange={onChange}
      />
    </FormRow>
  );
}

type ImportState =
  | { kind: "idle" }
  | { kind: "error" }
  | { kind: "ok"; name: string; warnings: readonly ContrastWarning[] };

export function CustomThemes({ adapter }: { adapter: ThemeAdapter }) {
  const s = STRINGS.appearance;
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<ImportState>({ kind: "idle" });
  const themes = adapter.userThemes();

  const onFile = async (file: File) => {
    const r = await adapter.importTheme(await file.text());
    setResult(
      r.status === "ok"
        ? { kind: "ok", name: r.theme.name, warnings: r.warnings }
        : { kind: "error" },
    );
  };

  const exportOne = async (id: string, name: string) => {
    const json = await adapter.exportTheme(id);
    if (json === null) return;
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-labelledby="settings-custom-themes" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3">
        <h2 id="settings-custom-themes" className="text-tile-title text-label">
          {s.sectionCustom}
        </h2>
        <Button
          variant="secondary"
          disabled={!adapter.available}
          onClick={() => input.current?.click()}
        >
          {s.importTheme}
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          className="hidden"
          data-testid="theme-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void onFile(file);
          }}
        />
      </div>
      {!adapter.available ? (
        <p className="px-3 text-ui text-label-2">{s.customUnavailable}</p>
      ) : themes.length === 0 ? (
        <p className="px-3 text-ui text-label-2">{s.customEmpty}</p>
      ) : (
        <ul
          aria-label={s.sectionCustom}
          data-tile=""
          className={`${TILE} flex flex-col divide-y divide-separator px-3`}
        >
          {themes.map((t) => (
            <li key={t.id} className="flex min-h-11 items-center justify-between gap-4 px-3 py-2">
              <span className="min-w-0 truncate text-reading text-label">{t.name}</span>
              <Button
                variant="plain"
                size="sm"
                aria-label={`${s.exportTheme} ${t.name}`}
                onClick={() => {
                  void exportOne(t.id, t.name);
                }}
              >
                {s.exportTheme}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {result.kind === "error" && (
        <p role="alert" className="px-3 text-ui text-danger-text">
          {s.importFailed}
        </p>
      )}
      {result.kind === "ok" && (
        <div role="status" className="flex flex-col gap-1 px-3 text-ui">
          <p className="text-label-2">{s.imported(result.name)}</p>
          {result.warnings.length > 0 && (
            <div className="flex flex-col gap-1 rounded-md bg-fill-3 p-3">
              <p className="font-semibold text-warning-text">
                {s.contrastTitle(result.warnings.length)}
              </p>
              <p className="text-label-2">{s.contrastBody}</p>
              <ul className="list-disc ps-5 text-label-2">
                {result.warnings.map((w) => (
                  <li key={w.pair}>{s.contrastRow(w.pair, w.ratio, w.required)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function AppearancePanel({
  adapter,
  api = commands,
}: {
  adapter?: ThemeAdapter | undefined;
  api?: InsightsApi | undefined;
}) {
  const s = STRINGS.appearance;
  const { preferences, resolved, setPreferences, resetPreferences } = useAppearance();
  const fallback = useThemeAdapter();
  const withScheme = resolved.scheme === "dark" ? s.themeDark : s.themeLight;
  const userThemes = (adapter ?? fallback).userThemes();
  return (
    <PanelBody>
      <FormSection headerStyle="title" header={s.sectionTheme}>
        <FormRow label={s.theme}>
          <Select
            options={[
              ...BUILT_IN_THEME_IDS.map((value) => ({
                value,
                label: withScheme(s.themes[value]),
              })),
              // An imported theme keeps the name its author gave it.
              ...userThemes.map((t) => ({ value: t.id, label: t.name })),
            ]}
            // The theme in effect: a removed imported theme falls back to the default.
            value={resolved.theme}
            onValueChange={(theme) => {
              setPreferences({ theme });
            }}
          />
        </FormRow>
        <GroupRow label={s.scheme}>
          {(labelId) => (
            <SegmentedControl<ColorSchemePreference>
              aria-labelledby={labelId}
              options={[
                { value: "system", label: s.system },
                { value: "light", label: s.light },
                { value: "dark", label: s.dark },
              ]}
              value={preferences.colorScheme}
              onValueChange={(colorScheme) => {
                setPreferences({ colorScheme });
              }}
            />
          )}
        </GroupRow>
        <GroupRow label={s.accent}>
          {(labelId) => (
            <ColorPicker
              aria-labelledby={labelId}
              value={preferences.accent}
              colorLabel={(c) => s.accents[c]}
              onValueChange={(accent) => {
                setPreferences({ accent });
              }}
            />
          )}
        </GroupRow>
        <FormRow label={s.textSize}>
          <Select<TextSize>
            options={TEXT_SIZES.map((value) => ({ value, label: s.sizes[value] }))}
            value={preferences.textSize}
            onValueChange={(textSize) => {
              setPreferences({ textSize });
            }}
          />
        </FormRow>
      </FormSection>
      <FormSection
        headerStyle="title"
        header={s.sectionAccess}
        info={about(s.sectionAccess, s.accessNote)}
      >
        <SystemToggleRow
          label={s.reduceMotion}
          value={preferences.reduceMotion}
          onChange={(reduceMotion) => {
            setPreferences({ reduceMotion });
          }}
        />
        <SystemToggleRow
          label={s.reduceTransparency}
          value={preferences.reduceTransparency}
          onChange={(reduceTransparency) => {
            setPreferences({ reduceTransparency });
          }}
        />
        <SystemToggleRow
          label={s.increaseContrast}
          value={preferences.increaseContrast}
          onChange={(increaseContrast) => {
            setPreferences({ increaseContrast });
          }}
        />
      </FormSection>
      <InsightsSection api={api} />
      <CustomThemes adapter={adapter ?? fallback} />
      <div className="flex justify-end">
        <Button variant="secondary" onClick={resetPreferences}>
          {s.reset}
        </Button>
      </div>
    </PanelBody>
  );
}
