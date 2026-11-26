/** The option sections (DESIGN_SYSTEM §5.6, ANALYSIS §3.6), bound to the selected preset draft. */
import { useState } from "react";
import { FormRow, FormSection, SegmentedControl, Toggle } from "../../design/primitives";
import type { DayLimit, DeckConfigInner, NormalDeck } from "../../ipc/bindings";
import type { DeckOptionsController } from "./api";
import { normalOf, stepExceedsGraduating } from "./logic";
import {
  GroupRow,
  NumberOption,
  SelectOptionRow,
  SliderRow,
  StepsOption,
  ToggleOption,
} from "./rows";
import { STRINGS } from "./strings";

type Edit = (patch: Partial<DeckConfigInner>) => void;

const opts = <V extends string>(labels: Readonly<Record<V, string>>) =>
  (Object.keys(labels) as V[]).map((value) => ({ value, label: labels[value] }));

type Scope = "preset" | "deck" | "today";

const LIMIT_MAX = 99_999;

function LimitSteppers({
  newValue,
  reviewValue,
  onNew,
  onReview,
  disabled,
}: {
  newValue: number;
  reviewValue: number;
  onNew: (n: number) => void;
  onReview: (n: number) => void;
  disabled?: boolean;
}) {
  const s = STRINGS.limits;
  return (
    <>
      <NumberOption
        text={s.newPerDay}
        value={newValue}
        min={0}
        max={LIMIT_MAX}
        onChange={onNew}
        disabled={disabled}
      />
      <NumberOption
        text={s.reviewsPerDay}
        value={reviewValue}
        min={0}
        max={LIMIT_MAX}
        onChange={onReview}
        disabled={disabled}
      />
    </>
  );
}

export function DailyLimits({ c }: { c: DeckOptionsController }) {
  const s = STRINGS.limits;
  const [scope, setScope] = useState<Scope>("preset");
  const preset = c.preset;
  const normal = c.deck ? normalOf(c.deck) : null;
  const today = c.loaded?.today ?? null;
  if (!preset || !normal) return null;
  const inner = preset.inner;

  const active = (l: DayLimit | null): l is DayLimit =>
    l !== null && today !== null && l.today === today;
  const deckOn = normal.newLimit !== null || normal.reviewLimit !== null;
  const todayOn = active(normal.newLimitToday) || active(normal.reviewLimitToday);

  const setDeck = (patch: Partial<NormalDeck>) => {
    c.editDeck(patch);
  };
  const day = (limit: number): DayLimit => ({ limit, today: today ?? 0 });

  return (
    <FormSection header={STRINGS.sections.limits} footer={s.scopeNote[scope]}>
      <GroupRow label={s.scopes}>
        {(id) => (
          <SegmentedControl<Scope>
            aria-labelledby={id}
            options={[
              { value: "preset", label: s.preset },
              { value: "deck", label: s.deck },
              { value: "today", label: s.today, disabled: today === null },
            ]}
            value={scope}
            onValueChange={setScope}
          />
        )}
      </GroupRow>
      {scope === "preset" && (
        <LimitSteppers
          newValue={inner.newPerDay}
          reviewValue={inner.reviewsPerDay}
          onNew={(newPerDay) => {
            c.editInner({ newPerDay });
          }}
          onReview={(reviewsPerDay) => {
            c.editInner({ reviewsPerDay });
          }}
        />
      )}
      {scope === "deck" && (
        <>
          <FormRow label={`${s.useOverride}: ${s.deck}`}>
            <Toggle
              checked={deckOn}
              onCheckedChange={(on) => {
                setDeck(
                  on
                    ? { newLimit: inner.newPerDay, reviewLimit: inner.reviewsPerDay }
                    : { newLimit: null, reviewLimit: null },
                );
              }}
            />
          </FormRow>
          <LimitSteppers
            disabled={!deckOn}
            newValue={normal.newLimit ?? inner.newPerDay}
            reviewValue={normal.reviewLimit ?? inner.reviewsPerDay}
            onNew={(newLimit) => {
              setDeck({ newLimit });
            }}
            onReview={(reviewLimit) => {
              setDeck({ reviewLimit });
            }}
          />
        </>
      )}
      {scope === "today" &&
        (today === null ? (
          <p className="px-3 py-2 text-callout text-label-2">{s.todayUnavailable}</p>
        ) : (
          <>
            <FormRow label={`${s.useOverride}: ${s.today}`}>
              <Toggle
                checked={todayOn}
                onCheckedChange={(on) => {
                  const base = {
                    n: normal.newLimit ?? inner.newPerDay,
                    r: normal.reviewLimit ?? inner.reviewsPerDay,
                  };
                  setDeck(
                    on
                      ? { newLimitToday: day(base.n), reviewLimitToday: day(base.r) }
                      : { newLimitToday: null, reviewLimitToday: null },
                  );
                }}
              />
            </FormRow>
            <LimitSteppers
              disabled={!todayOn}
              newValue={
                active(normal.newLimitToday)
                  ? normal.newLimitToday.limit
                  : (normal.newLimit ?? inner.newPerDay)
              }
              reviewValue={
                active(normal.reviewLimitToday)
                  ? normal.reviewLimitToday.limit
                  : (normal.reviewLimit ?? inner.reviewsPerDay)
              }
              onNew={(n) => {
                setDeck({ newLimitToday: day(n) });
              }}
              onReview={(n) => {
                setDeck({ reviewLimitToday: day(n) });
              }}
            />
          </>
        ))}
    </FormSection>
  );
}

export function NewCards({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.newCards;
  const steps = inner.learnSteps.filter((x): x is number => x !== null);
  return (
    <FormSection header={STRINGS.sections.newCards}>
      <StepsOption
        text={s.learnSteps}
        steps={inner.learnSteps}
        onChange={(learnSteps) => {
          edit({ learnSteps });
        }}
        preview={(f) => STRINGS.steps.preview(f, inner.graduatingIntervalGood)}
        warning={
          stepExceedsGraduating(steps, inner.graduatingIntervalGood) ? STRINGS.steps.tooLong : null
        }
      />
      <NumberOption
        text={s.graduatingInterval}
        value={inner.graduatingIntervalGood}
        min={1}
        max={36_500}
        unit={STRINGS.units.days}
        onChange={(graduatingIntervalGood) => {
          edit({ graduatingIntervalGood });
        }}
      />
      <NumberOption
        text={s.easyInterval}
        value={inner.graduatingIntervalEasy}
        min={1}
        max={36_500}
        unit={STRINGS.units.days}
        onChange={(graduatingIntervalEasy) => {
          edit({ graduatingIntervalEasy });
        }}
      />
      <SelectOptionRow
        text={s.insertOrder}
        value={inner.newCardInsertOrder}
        options={opts(s.insertOrders)}
        onChange={(newCardInsertOrder) => {
          edit({ newCardInsertOrder });
        }}
      />
    </FormSection>
  );
}

export function Lapses({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.lapses;
  return (
    <FormSection header={STRINGS.sections.lapses}>
      <StepsOption
        text={s.relearnSteps}
        steps={inner.relearnSteps}
        onChange={(relearnSteps) => {
          edit({ relearnSteps });
        }}
        preview={STRINGS.steps.relearnPreview}
      />
      <NumberOption
        text={s.minimumInterval}
        value={inner.minimumLapseInterval}
        min={1}
        max={36_500}
        unit={STRINGS.units.days}
        onChange={(minimumLapseInterval) => {
          edit({ minimumLapseInterval });
        }}
      />
      <NumberOption
        text={s.leechThreshold}
        value={inner.leechThreshold}
        min={1}
        max={99}
        onChange={(leechThreshold) => {
          edit({ leechThreshold });
        }}
      />
      <SelectOptionRow
        text={s.leechAction}
        value={inner.leechAction}
        options={opts(s.leechActions)}
        onChange={(leechAction) => {
          edit({ leechAction });
        }}
      />
    </FormSection>
  );
}

export function DisplayOrder({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.order;
  return (
    <FormSection header={STRINGS.sections.order}>
      <SelectOptionRow
        text={s.gather}
        value={inner.newCardGatherPriority}
        options={opts(s.gathers)}
        onChange={(newCardGatherPriority) => {
          edit({ newCardGatherPriority });
        }}
      />
      <SelectOptionRow
        text={s.sort}
        value={inner.newCardSortOrder}
        options={opts(s.sorts)}
        onChange={(newCardSortOrder) => {
          edit({ newCardSortOrder });
        }}
      />
      <SelectOptionRow
        text={s.newMix}
        value={inner.newMix}
        options={opts(s.mixes)}
        onChange={(newMix) => {
          edit({ newMix });
        }}
      />
      <SelectOptionRow
        text={s.interdayMix}
        value={inner.interdayLearningMix}
        options={opts(s.mixes)}
        onChange={(interdayLearningMix) => {
          edit({ interdayLearningMix });
        }}
      />
      <SelectOptionRow
        text={s.review}
        value={inner.reviewOrder}
        options={opts(s.reviews as Readonly<Record<DeckConfigInner["reviewOrder"], string>>)}
        onChange={(reviewOrder) => {
          edit({ reviewOrder });
        }}
      />
    </FormSection>
  );
}

export function Fsrs({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  return (
    <FormSection header={STRINGS.sections.fsrs}>
      <NumberOption
        text={STRINGS.fsrs.retention}
        value={inner.desiredRetention ?? 0.9}
        min={0.7}
        max={0.99}
        step={0.01}
        decimals={2}
        onChange={(desiredRetention) => {
          edit({ desiredRetention });
        }}
      />
    </FormSection>
  );
}

export function Burying({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.burying;
  return (
    <FormSection header={STRINGS.sections.burying}>
      <ToggleOption
        text={s.buryNew}
        checked={inner.buryNew}
        onChange={(buryNew) => {
          edit({ buryNew });
        }}
      />
      <ToggleOption
        text={s.buryReviews}
        checked={inner.buryReviews}
        onChange={(buryReviews) => {
          edit({ buryReviews });
        }}
      />
      <ToggleOption
        text={s.buryInterday}
        checked={inner.buryInterdayLearning}
        onChange={(buryInterdayLearning) => {
          edit({ buryInterdayLearning });
        }}
      />
    </FormSection>
  );
}

export function Audio({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.audio;
  return (
    <FormSection header={STRINGS.sections.audio}>
      <ToggleOption
        text={s.disableAutoplay}
        checked={inner.disableAutoplay}
        onChange={(disableAutoplay) => {
          edit({ disableAutoplay });
        }}
      />
      <ToggleOption
        text={s.skipQuestion}
        checked={inner.skipQuestionWhenReplayingAnswer}
        onChange={(skipQuestionWhenReplayingAnswer) => {
          edit({ skipQuestionWhenReplayingAnswer });
        }}
      />
    </FormSection>
  );
}

export function Timers({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.timers;
  return (
    <FormSection header={STRINGS.sections.timers}>
      <NumberOption
        text={s.cap}
        value={inner.capAnswerTimeToSecs}
        min={1}
        max={7200}
        unit={STRINGS.units.seconds}
        onChange={(capAnswerTimeToSecs) => {
          edit({ capAnswerTimeToSecs });
        }}
      />
      <ToggleOption
        text={s.show}
        checked={inner.showTimer}
        onChange={(showTimer) => {
          edit({ showTimer });
        }}
      />
      <ToggleOption
        text={s.stop}
        checked={inner.stopTimerOnAnswer}
        onChange={(stopTimerOnAnswer) => {
          edit({ stopTimerOnAnswer });
        }}
      />
    </FormSection>
  );
}

export function AutoAdvance({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.autoAdvance;
  return (
    <FormSection header={STRINGS.sections.autoAdvance}>
      <NumberOption
        text={s.question}
        value={inner.secondsToShowQuestion ?? 0}
        min={0}
        max={600}
        step={0.5}
        decimals={1}
        unit={STRINGS.units.seconds}
        onChange={(secondsToShowQuestion) => {
          edit({ secondsToShowQuestion });
        }}
      />
      <NumberOption
        text={s.answer}
        value={inner.secondsToShowAnswer ?? 0}
        min={0}
        max={600}
        step={0.5}
        decimals={1}
        unit={STRINGS.units.seconds}
        onChange={(secondsToShowAnswer) => {
          edit({ secondsToShowAnswer });
        }}
      />
      <SelectOptionRow
        text={s.questionAction}
        value={inner.questionAction}
        options={opts(s.questionActions)}
        onChange={(questionAction) => {
          edit({ questionAction });
        }}
      />
      <SelectOptionRow
        text={s.answerAction}
        value={inner.answerAction}
        options={opts(s.answerActions)}
        onChange={(answerAction) => {
          edit({ answerAction });
        }}
      />
      <ToggleOption
        text={STRINGS.audio.waitForAudio}
        checked={inner.waitForAudio}
        onChange={(waitForAudio) => {
          edit({ waitForAudio });
        }}
      />
    </FormSection>
  );
}

export function EasyDays({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.easyDays;
  const values = s.days.map((_, i) => inner.easyDaysPercentages[i] ?? 1);
  return (
    <FormSection header={STRINGS.sections.easyDays} footer={s.intro}>
      {s.days.map((day, i) => (
        <SliderRow
          key={day}
          label={day}
          value={values[i] ?? 1}
          format={s.level}
          onChange={(v) => {
            edit({ easyDaysPercentages: values.map((x, j) => (j === i ? v : x)) });
          }}
        />
      ))}
    </FormSection>
  );
}

export function Advanced({ inner, edit }: { inner: DeckConfigInner; edit: Edit }) {
  const s = STRINGS.advanced;
  const factor = (
    text: (typeof s)[keyof typeof s],
    value: number | null,
    key: keyof DeckConfigInner,
    min: number,
    max: number,
  ) => (
    <NumberOption
      text={text}
      value={value ?? 0}
      min={min}
      max={max}
      step={0.01}
      decimals={2}
      onChange={(v) => {
        edit({ [key]: v });
      }}
    />
  );
  return (
    <FormSection header={STRINGS.sections.advanced}>
      <NumberOption
        text={s.maxInterval}
        value={inner.maximumReviewInterval}
        min={1}
        max={36_500}
        unit={STRINGS.units.days}
        onChange={(maximumReviewInterval) => {
          edit({ maximumReviewInterval });
        }}
      />
      {factor(s.initialEase, inner.initialEase, "initialEase", 1.31, 5)}
      {factor(s.easyBonus, inner.easyMultiplier, "easyMultiplier", 1, 5)}
      {factor(s.intervalModifier, inner.intervalMultiplier, "intervalMultiplier", 0.5, 2)}
      {factor(s.hardInterval, inner.hardMultiplier, "hardMultiplier", 0.5, 1.3)}
      {factor(s.newInterval, inner.lapseMultiplier, "lapseMultiplier", 0, 1)}
    </FormSection>
  );
}
