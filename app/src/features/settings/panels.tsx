/**
 * The Settings tabs (DESIGN_SYSTEM §5.9). Each panel edits the loaded settings through the
 * controller from `useSettings`; every control applies its change immediately.
 */
import { type ReactNode, useId } from "react";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormRow, FormSection } from "../../design/primitives/Field";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Select } from "../../design/primitives/Select";
import { Stepper } from "../../design/primitives/Stepper";
import { Toggle } from "../../design/primitives/Toggle";
import type { PreferencesPatch, SettingsData } from "./api";
import {
  type CardWidth,
  LANGUAGES,
  LIMITS,
  type PasteBehavior,
  type StartupView,
  type UiPrefs,
} from "./model";
import { STRINGS } from "./strings";

export interface PanelProps {
  data: SettingsData;
  setPrefs: (patch: PreferencesPatch) => void;
  setUi: (patch: Partial<UiPrefs>) => void;
}

/** Scrolling column of FormSections that fills its tab. */
export function PanelBody({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-5">{children}</div>
    </div>
  );
}

/**
 * A row for radio-group controls (SegmentedControl). Not a Base UI Field: inside a Field every
 * radio would be labelled by the row label instead of its own text (reported to design-system).
 */
export function GroupRow({
  label,
  children,
}: {
  label: string;
  children: (labelId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2">
      <span id={id} className="min-w-0 flex-1 basis-40 text-body text-label">
        {label}
      </span>
      {children(id)}
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <FormRow label={label} description={description}>
      <Toggle checked={checked} onCheckedChange={onChange} />
    </FormRow>
  );
}

function NumberRow({
  label,
  description,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <FormRow label={label} description={description}>
      <Stepper
        value={value}
        min={min}
        max={max}
        unit={unit}
        decrementLabel={STRINGS.common.decrement(label)}
        incrementLabel={STRINGS.common.increment(label)}
        onValueCommitted={(v) => {
          if (v !== null && v !== value) onChange(v);
        }}
      />
    </FormRow>
  );
}

export function GeneralPanel({ data, setUi }: PanelProps) {
  const s = STRINGS.general;
  return (
    <PanelBody>
      <FormSection header={s.sectionApp}>
        <FormRow label={s.language} description={s.languageNote}>
          <Select
            options={LANGUAGES.map((value) => ({ value, label: s.languages[value] ?? value }))}
            value={data.ui.language}
            onValueChange={(language) => {
              setUi({ language });
            }}
          />
        </FormRow>
        <FormRow label={s.startup}>
          <Select<StartupView>
            options={[
              { value: "home", label: s.startupHome },
              { value: "lastDeck", label: s.startupLastDeck },
            ]}
            value={data.ui.startupView}
            onValueChange={(startupView) => {
              setUi({ startupView });
            }}
          />
        </FormRow>
        <ToggleRow
          label={s.sidebar}
          checked={data.ui.showSidebar}
          onChange={(showSidebar) => {
            setUi({ showSidebar });
          }}
        />
      </FormSection>
    </PanelBody>
  );
}

export function StudyPanel({ data, setPrefs, setUi }: PanelProps) {
  const s = STRINGS.study;
  return (
    <PanelBody>
      <FormSection header={s.sectionDay}>
        <FormRow label={s.rollover} description={s.rolloverNote}>
          <Select
            options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: s.hour(h) }))}
            value={String(data.prefs.rollover)}
            onValueChange={(v) => {
              setPrefs({ rollover: Number(v) });
            }}
          />
        </FormRow>
        <NumberRow
          label={s.learnAhead}
          description={s.learnAheadNote}
          value={data.prefs.learnAheadMins}
          {...LIMITS.learnAheadMins}
          unit={STRINGS.common.minutes}
          onChange={(learnAheadMins) => {
            setPrefs({ learnAheadMins });
          }}
        />
        <NumberRow
          label={s.timeLimit}
          description={s.timeLimitNote}
          value={data.prefs.timeLimitMins}
          {...LIMITS.timeLimitMins}
          unit={STRINGS.common.minutes}
          onChange={(timeLimitMins) => {
            setPrefs({ timeLimitMins });
          }}
        />
      </FormSection>
      <FormSection header={s.sectionReview}>
        <ToggleRow
          label={s.remaining}
          checked={data.ui.showRemainingCounts}
          onChange={(showRemainingCounts) => {
            setUi({ showRemainingCounts });
          }}
        />
        <ToggleRow
          label={s.intervals}
          checked={data.ui.showIntervalLabels}
          onChange={(showIntervalLabels) => {
            setUi({ showIntervalLabels });
          }}
        />
        <ToggleRow
          label={s.twoButton}
          checked={data.ui.twoButtonMode}
          onChange={(twoButtonMode) => {
            setUi({ twoButtonMode });
          }}
        />
        <ToggleRow
          label={s.timer}
          checked={data.ui.showTimer}
          onChange={(showTimer) => {
            setUi({ showTimer });
          }}
        />
        <GroupRow label={s.cardWidth}>
          {(labelId) => (
            <SegmentedControl<CardWidth>
              aria-labelledby={labelId}
              options={[
                { value: "narrow", label: s.widthNarrow },
                { value: "default", label: s.widthDefault },
                { value: "wide", label: s.widthWide },
              ]}
              value={data.ui.cardWidth}
              onValueChange={(cardWidth) => {
                setUi({ cardWidth });
              }}
            />
          )}
        </GroupRow>
      </FormSection>
    </PanelBody>
  );
}

export function EditingPanel({ data, setPrefs, setUi }: PanelProps) {
  const s = STRINGS.editing;
  return (
    <PanelBody>
      <FormSection header={s.sectionPaste} footer={s.pasteNote}>
        <FormRow label={s.paste}>
          <Select<PasteBehavior>
            options={[
              { value: "keepFormatting", label: s.pasteKeep },
              { value: "plainText", label: s.pastePlain },
            ]}
            value={data.ui.pasteBehavior}
            onValueChange={(pasteBehavior) => {
              setUi({ pasteBehavior });
            }}
          />
        </FormRow>
      </FormSection>
      <FormSection header={s.sectionAdding}>
        <ToggleRow
          label={s.addToCurrent}
          description={s.addToCurrentNote}
          checked={data.prefs.addToCurrentDeck}
          onChange={(addToCurrentDeck) => {
            setPrefs({ addToCurrentDeck });
          }}
        />
      </FormSection>
    </PanelBody>
  );
}

export function SyncPanel({ data, setUi }: PanelProps) {
  const s = STRINGS.sync;
  return (
    <PanelBody>
      <EmptyState size="inline" title={s.title} description={s.body} />
      <FormSection header={s.sectionOptions}>
        <ToggleRow
          label={s.auto}
          checked={data.ui.autoSyncOnOpenClose}
          onChange={(autoSyncOnOpenClose) => {
            setUi({ autoSyncOnOpenClose });
          }}
        />
        <ToggleRow
          label={s.media}
          checked={data.ui.syncMedia}
          onChange={(syncMedia) => {
            setUi({ syncMedia });
          }}
        />
      </FormSection>
    </PanelBody>
  );
}

export function AdvancedPanel({ data, setPrefs, setUi }: PanelProps) {
  const s = STRINGS.advanced;
  return (
    <PanelBody>
      <FormSection header={s.sectionScheduler}>
        <ToggleRow
          label={s.fsrs}
          description={s.fsrsNote}
          checked={data.prefs.fsrs}
          onChange={(fsrs) => {
            setPrefs({ fsrs });
          }}
        />
        <ToggleRow
          label={s.loadBalancer}
          description={s.loadBalancerNote}
          checked={data.prefs.loadBalancer}
          onChange={(loadBalancer) => {
            setPrefs({ loadBalancer });
          }}
        />
      </FormSection>
      <FormSection header={s.sectionLimits}>
        <ToggleRow
          label={s.ignoreReviewLimit}
          checked={data.prefs.newCardsIgnoreReviewLimit}
          onChange={(newCardsIgnoreReviewLimit) => {
            setPrefs({ newCardsIgnoreReviewLimit });
          }}
        />
        <ToggleRow
          label={s.parentLimits}
          description={s.parentLimitsNote}
          checked={data.prefs.applyAllParentLimits}
          onChange={(applyAllParentLimits) => {
            setPrefs({ applyAllParentLimits });
          }}
        />
      </FormSection>
      <FormSection header={s.sectionDev}>
        <ToggleRow
          label={s.devTools}
          checked={data.ui.developerTools}
          onChange={(developerTools) => {
            setUi({ developerTools });
          }}
        />
      </FormSection>
    </PanelBody>
  );
}

export { NumberRow, ToggleRow };
