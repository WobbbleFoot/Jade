/**
 * The Settings tabs (DESIGN_SYSTEM §5.9). Each panel edits the loaded settings through the
 * controller from `useSettings`; every control applies its change immediately.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { type ReactNode, useContext, useId, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { InfoBeside, type InfoProp } from "../../design/primitives/InfoHover";
import { FormRow, FormSection } from "../../design/primitives/Field";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Select } from "../../design/primitives/Select";
import { Stepper } from "../../design/primitives/Stepper";
import { Toggle } from "../../design/primitives/Toggle";
import { mailLinksAllowed, setMailLinksAllowed } from "../../card-frame/mail-link";
import type { BoolKey, commands } from "../../ipc/bindings";
import { applyChanges } from "../../ipc/queries";
import { useAsync } from "../maintenance/api";
import { Loading } from "../maintenance/shared";
import { FSRS_STRINGS } from "../options/fsrsStrings";
import { JobBar } from "../options/JobBar";
import type { RecomputeState } from "../options/useFsrsRecompute";
import { type PreferencesPatch, type SettingsData, useFollowStored } from "./api";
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
  /** The cards are being updated: a control that saves with `setPrefs` would wait for it, so it is off. */
  updating: boolean;
}

/** The page column every tab shares (its title sits in the same column, SettingsWindow). */
export const SETTINGS_COLUMN = "mx-auto w-full max-w-2xl px-5";

/**
 * Scrolling column of FormSections that fills its tab. `name` is the tab's: Back restores a scroll
 * position only into the tab it was left in (DESIGN_SYSTEM §2.5, Scroll).
 */
export function PanelBody({ name = "", children }: { name?: string; children: ReactNode }) {
  return (
    <div
      data-screen-scroller={name}
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className={`${SETTINGS_COLUMN} flex flex-col gap-8 pt-4 pb-6`}>{children}</div>
    </div>
  );
}

/**
 * A setting's or a group's explanation, behind a Jade ⓘ (AW-SETTINGS; owner: "Move into an info
 * hover and make the info hover Jade themed").
 */
export function about(name: string, text: string): InfoProp {
  return { text, label: STRINGS.common.about(name) };
}

/**
 * A row for radio-group controls (SegmentedControl). Not a Base UI Field: inside a Field every
 * radio would be labelled by the row label instead of its own text (reported to design-system).
 */
export function GroupRow({
  label,
  info,
  children,
}: {
  label: string;
  /** An explanation behind an ⓘ; `children` gets its id for `aria-describedby`. */
  info?: InfoProp | undefined;
  children: (labelId: string, describedById?: string) => ReactNode;
}) {
  const id = useId();
  const infoId = useId();
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2">
      <span className="flex min-w-0 flex-1 basis-40 items-center gap-1">
        <span id={id} className="text-reading text-label">
          {label}
        </span>
        {info !== undefined && <InfoBeside info={info} descriptionId={infoId} />}
      </span>
      {children(id, info === undefined ? undefined : infoId)}
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <FormRow
      label={label}
      info={description === undefined ? undefined : about(label, description)}
      disabled={disabled}
    >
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
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <FormRow
      label={label}
      info={description === undefined ? undefined : about(label, description)}
      disabled={disabled}
    >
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
    <PanelBody name="general">
      <FormSection headerStyle="title" header={s.sectionApp}>
        <FormRow label={s.language} info={about(s.language, s.languageNote)}>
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

export function StudyPanel({ data, setPrefs, setUi, updating }: PanelProps) {
  const s = STRINGS.study;
  return (
    <PanelBody name="study">
      <FormSection headerStyle="title" header={s.sectionDay}>
        <FormRow label={s.rollover} info={about(s.rollover, s.rolloverNote)} disabled={updating}>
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
          disabled={updating}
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
          disabled={updating}
          value={data.prefs.timeLimitMins}
          {...LIMITS.timeLimitMins}
          unit={STRINGS.common.minutes}
          onChange={(timeLimitMins) => {
            setPrefs({ timeLimitMins });
          }}
        />
      </FormSection>
      <FormSection headerStyle="title" header={s.sectionReview}>
        <ToggleRow
          label={s.focus}
          description={s.focusNote}
          checked={data.ui.studyFocus}
          onChange={(studyFocus) => {
            setUi({ studyFocus });
          }}
        />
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
        <MailLinksRow />
      </FormSection>
    </PanelBody>
  );
}

/** Takes back "Always Allow" for email links on cards (A-MAILTO-ASK). Only there once it was given. */
function MailLinksRow() {
  const [given] = useState(mailLinksAllowed);
  const [allowed, setAllowed] = useState(given);
  if (!given) return null;
  return (
    <ToggleRow
      label={STRINGS.study.mailLinks}
      checked={allowed}
      onChange={(next) => {
        setMailLinksAllowed(next);
        setAllowed(next);
      }}
    />
  );
}

export type ConfigBoolApi = Pick<typeof commands, "configGetBool" | "configSetBool">;

/**
 * One collection config bool, read and saved on its own (`configGetBool` / `configSetBool`). A
 * change shows at once; the op's changes go through `applyChanges`, so this window's config reads
 * refetch (other windows hear of it through `op_changes`). A failed save puts the value back and
 * sets `failed`, as the Insights controls do.
 */
export function useConfigBool(api: ConfigBoolApi, key: BoolKey) {
  const [state, reload, setState] = useAsync(() => api.configGetBool(key), true);
  const [failed, setFailed] = useState(false);
  // No client: a test or the gallery.
  const client = useContext(QueryClientContext);
  const follow = useFollowStored(
    () => api.configGetBool(key),
    (stored) => {
      setState({ state: "ok", data: stored });
    },
  );
  const seq = useRef(0);
  const set = (value: boolean) => {
    if (state.state !== "ok") return;
    const previous = state.data;
    const id = ++seq.current;
    setFailed(false);
    follow.saving();
    setState({ state: "ok", data: value });
    const restore = () => {
      if (seq.current !== id) return;
      setFailed(true);
      setState({ state: "ok", data: previous });
    };
    void api
      .configSetBool(key, value)
      .then((r) => {
        if (r.status !== "ok") restore();
        else if (client) void applyChanges(client, r.data.changes);
      }, restore)
      .finally(follow.saved);
  };
  return { state, reload, failed, set };
}

/** Editing › Browsing: how the Browser searches (the reference's Preferences › Editing group). */
function BrowsingSection({ api }: { api: ConfigBoolApi }) {
  const s = STRINGS.editing;
  const accents = useConfigBool(api, "ignoreAccentsInSearch");
  const { state } = accents;
  return (
    <FormSection
      headerStyle="title"
      header={s.sectionBrowsing}
      footer={
        accents.failed ? (
          <span role="alert" className="text-danger-text">
            {STRINGS.common.saveFailed}
          </span>
        ) : undefined
      }
    >
      {state.state === "error" ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <p className="min-w-0 flex-1 text-ui text-label-2">{STRINGS.common.errorBody}</p>
          <Button
            variant="secondary"
            onClick={() => {
              void accents.reload();
            }}
          >
            {STRINGS.common.retry}
          </Button>
        </div>
      ) : state.state === "ok" ? (
        <ToggleRow label={s.ignoreAccents} checked={state.data} onChange={accents.set} />
      ) : (
        <Loading label={STRINGS.common.loading} textClass="text-ui" />
      )}
    </FormSection>
  );
}

export function EditingPanel({
  data,
  setPrefs,
  setUi,
  updating,
  api,
}: PanelProps & { api: ConfigBoolApi }) {
  const s = STRINGS.editing;
  return (
    <PanelBody name="editing">
      <FormSection
        headerStyle="title"
        header={s.sectionPaste}
        info={about(s.sectionPaste, s.pasteNote)}
      >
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
      <FormSection headerStyle="title" header={s.sectionAdding}>
        <ToggleRow
          label={s.addToCurrent}
          description={s.addToCurrentNote}
          disabled={updating}
          checked={data.prefs.addToCurrentDeck}
          onChange={(addToCurrentDeck) => {
            setPrefs({ addToCurrentDeck });
          }}
        />
      </FormSection>
      <BrowsingSection api={api} />
    </PanelBody>
  );
}

export function SyncPanel({ data, setUi }: PanelProps) {
  const s = STRINGS.sync;
  return (
    <PanelBody name="sync">
      <EmptyState size="inline" title={s.title} description={s.body} />
      <FormSection headerStyle="title" header={s.sectionOptions}>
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

export function AdvancedPanel({
  data,
  setPrefs,
  updating,
  update,
}: PanelProps & { update: RecomputeState }) {
  const s = STRINGS.advanced;
  return (
    <PanelBody name="advanced">
      <FormSection headerStyle="title" header={s.sectionScheduler}>
        <ToggleRow
          label={s.fsrs}
          description={s.fsrsNote}
          disabled={updating}
          checked={data.prefs.fsrs}
          onChange={(fsrs) => {
            setPrefs({ fsrs });
          }}
        />
        {/* It says that smart scheduling is on. The bar itself is above the tabs' content. */}
        {update.state === "cancelled" && data.prefs.fsrs && (
          <JobBar job={update} cancelled={FSRS_STRINGS.recomputeCancelled} />
        )}
        <ToggleRow
          label={s.loadBalancer}
          description={s.loadBalancerNote}
          disabled={updating}
          checked={data.prefs.loadBalancer}
          onChange={(loadBalancer) => {
            setPrefs({ loadBalancer });
          }}
        />
      </FormSection>
      <FormSection headerStyle="title" header={s.sectionLimits}>
        <ToggleRow
          label={s.ignoreReviewLimit}
          disabled={updating}
          checked={data.prefs.newCardsIgnoreReviewLimit}
          onChange={(newCardsIgnoreReviewLimit) => {
            setPrefs({ newCardsIgnoreReviewLimit });
          }}
        />
        <ToggleRow
          label={s.parentLimits}
          description={s.parentLimitsNote}
          disabled={updating}
          checked={data.prefs.applyAllParentLimits}
          onChange={(applyAllParentLimits) => {
            setPrefs({ applyAllParentLimits });
          }}
        />
      </FormSection>
    </PanelBody>
  );
}

export { NumberRow, ToggleRow };
