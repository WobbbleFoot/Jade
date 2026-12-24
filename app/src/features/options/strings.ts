/**
 * Every label the deck options screen shows (P11.11). Text lives in `i18n/locales/en/<feature>.json`
 * (P15.05a); keep the keys stable. Each option has a label, a one-line footnote and a fuller
 * `info` text for its ⓘ popover (DESIGN_SYSTEM §5.6).
 */
import { t } from "../../i18n/ns/options";
import { SCRIPT_LIMIT_KB } from "./logic";

export interface OptionText {
  label: string;
  note: string;
  info: string;
}

export const STRINGS = {
  window: {
    title: (deck: string) => t("options.window.title", { deck }),
    loading: t("options.window.loading"),
    errorTitle: t("options.window.errorTitle"),
    errorBody: t("options.window.errorBody"),
    retry: t("options.window.retry"),
    /** Shown in place of the options for a filtered deck, which has its own sheet. */
    filteredTitle: (deck: string) => t("options.window.filteredTitle", { deck }),
    filteredBody: t("options.window.filteredBody"),
    showMain: t("options.window.showMain"),
    saveFailed: t("options.window.saveFailed"),
    reloadFailed: t("options.window.reloadFailed"),
    reload: t("options.window.reload"),
    /** What the save bar says when only part of a save went through, and which part. */
    notes: {
      partial: t("options.window.savePartial"),
      tooLong: t("options.window.saveScriptTooLong", { limit: SCRIPT_LIMIT_KB }),
      skipped: t("options.window.saveScriptSkipped", { limit: SCRIPT_LIMIT_KB }),
      failed: t("options.window.saveScriptFailed"),
      changed: t("options.window.saveScriptChanged"),
      unreadable: t("options.window.saveUnreadable"),
      gone: t("options.window.savePresetGone"),
    },
    /** The options were saved; only the reschedule after it failed. */
    rescheduleFailed: t("options.window.rescheduleFailed"),
    /** Added after a note above when the reschedule failed too. */
    rescheduleAlso: t("options.window.rescheduleAlso"),
    sections: t("options.window.sections"),
  },
  preset: {
    label: t("options.preset.label"),
    usedBy: (n: number) => t("options.preset.usedBy", { n }),
    save: t("options.preset.save"),
    actions: t("options.preset.actions"),
    add: t("options.preset.add"),
    clone: t("options.preset.clone"),
    rename: t("options.preset.rename"),
    remove: t("options.preset.remove"),
    saveSubdecks: t("options.preset.saveSubdecks"),
    nameLabel: t("options.preset.nameLabel"),
    nameEmpty: t("options.preset.nameEmpty"),
    addTitle: t("options.preset.addTitle"),
    cloneTitle: t("options.preset.cloneTitle"),
    renameTitle: t("options.preset.renameTitle"),
    copyOf: (name: string) => t("options.preset.copyOf", { name }),
    newName: t("options.preset.newName"),
    confirm: {
      add: t("options.preset.confirm.add"),
      clone: t("options.preset.confirm.clone"),
      rename: t("options.preset.confirm.rename"),
    },
    cancel: t("options.preset.cancel"),
    removeTitle: (name: string) => t("options.preset.removeTitle", { name }),
    removeBody: (n: number) =>
      n > 1
        ? t("options.preset.removeBody", { others: n - 1 })
        : t("options.preset.removeBodyAlone"),
    removeConfirm: t("options.preset.removeConfirm"),
    defaultLocked: t("options.preset.defaultLocked"),
  },
  guard: {
    title: t("options.guard.title"),
    body: t("options.guard.body"),
    save: t("options.guard.save"),
    discard: t("options.guard.discard"),
    cancel: t("options.guard.cancel"),
    unsaved: t("options.guard.unsaved"),
  },
  info: (label: string) => t("options.info", { label }),
  sections: {
    limits: t("options.sections.limits"),
    newCards: t("options.sections.newCards"),
    lapses: t("options.sections.lapses"),
    order: t("options.sections.order"),
    fsrs: t("options.sections.fsrs"),
    burying: t("options.sections.burying"),
    audio: t("options.sections.audio"),
    timers: t("options.sections.timers"),
    autoAdvance: t("options.sections.autoAdvance"),
    easyDays: t("options.sections.easyDays"),
    advanced: t("options.sections.advanced"),
    script: t("options.sections.script"),
  },
  script: {
    label: t("options.script.label"),
    explain: t("options.script.explain"),
    warning: t("options.script.warning"),
    placeholder: t("options.script.placeholder"),
    footer: t("options.script.footer"),
    /** `used` is a pre-formatted string so the digits stay Western in every language. */
    counter: (used: string) => t("options.script.counter", { used, limit: SCRIPT_LIMIT_KB }),
    tooLong: t("options.script.tooLong", { limit: SCRIPT_LIMIT_KB }),
    saveTooLong: t("options.script.saveTooLong", { limit: SCRIPT_LIMIT_KB }),
    loading: t("options.script.loading"),
    loadFailed: t("options.script.loadFailed"),
    retry: t("options.script.retry"),
    clear: t("options.script.clear"),
    changedElsewhere: t("options.script.changedElsewhere"),
  },
  limits: {
    scopes: t("options.limits.scopes"),
    preset: t("options.limits.preset"),
    deck: t("options.limits.deck"),
    today: t("options.limits.today"),
    scopeNote: {
      preset: t("options.limits.scopeNote.preset"),
      deck: t("options.limits.scopeNote.deck"),
      today: t("options.limits.scopeNote.today"),
    },
    todayUnavailable: t("options.limits.todayUnavailable"),
    useOverride: t("options.limits.useOverride"),
    newPerDay: {
      label: t("options.limits.newPerDay.label"),
      note: t("options.limits.newPerDay.note"),
      info: t("options.limits.newPerDay.info"),
    },
    reviewsPerDay: {
      label: t("options.limits.reviewsPerDay.label"),
      note: t("options.limits.reviewsPerDay.note"),
      info: t("options.limits.reviewsPerDay.info"),
    },
  },
  newCards: {
    learnSteps: {
      label: t("options.newCards.learnSteps.label"),
      note: t("options.newCards.learnSteps.note"),
      info: t("options.newCards.learnSteps.info"),
    },
    graduatingInterval: {
      label: t("options.newCards.graduatingInterval.label"),
      note: t("options.newCards.graduatingInterval.note"),
      info: t("options.newCards.graduatingInterval.info"),
    },
    easyInterval: {
      label: t("options.newCards.easyInterval.label"),
      note: t("options.newCards.easyInterval.note"),
      info: t("options.newCards.easyInterval.info"),
    },
    insertOrder: {
      label: t("options.newCards.insertOrder.label"),
      note: t("options.newCards.insertOrder.note"),
      info: t("options.newCards.insertOrder.info"),
    },
    insertOrders: {
      due: t("options.newCards.insertOrders.due"),
      random: t("options.newCards.insertOrders.random"),
    },
  },
  steps: {
    invalid: (token: string) => t("options.steps.invalid", { token }),
    preview: (steps: string, days: number) =>
      steps === ""
        ? t("options.steps.previewNone", { days })
        : t("options.steps.previewSome", { steps, days }),
    relearnPreview: (steps: string) =>
      steps === "" ? t("options.steps.relearnNone") : t("options.steps.relearnSome", { steps }),
    tooLong: t("options.steps.tooLong"),
  },
  lapses: {
    relearnSteps: {
      label: t("options.lapses.relearnSteps.label"),
      note: t("options.lapses.relearnSteps.note"),
      info: t("options.lapses.relearnSteps.info"),
    },
    minimumInterval: {
      label: t("options.lapses.minimumInterval.label"),
      note: t("options.lapses.minimumInterval.note"),
      info: t("options.lapses.minimumInterval.info"),
    },
    leechThreshold: {
      label: t("options.lapses.leechThreshold.label"),
      note: t("options.lapses.leechThreshold.note"),
      info: t("options.lapses.leechThreshold.info"),
    },
    leechAction: {
      label: t("options.lapses.leechAction.label"),
      note: t("options.lapses.leechAction.note"),
      info: t("options.lapses.leechAction.info"),
    },
    leechActions: {
      suspend: t("options.lapses.leechActions.suspend"),
      tagOnly: t("options.lapses.leechActions.tagOnly"),
    },
  },
  order: {
    gather: {
      label: t("options.order.gather.label"),
      note: t("options.order.gather.note"),
      info: t("options.order.gather.info"),
    },
    gathers: {
      deck: t("options.order.gathers.deck"),
      deckThenRandomNotes: t("options.order.gathers.deckThenRandomNotes"),
      lowestPosition: t("options.order.gathers.lowestPosition"),
      highestPosition: t("options.order.gathers.highestPosition"),
      randomNotes: t("options.order.gathers.randomNotes"),
      randomCards: t("options.order.gathers.randomCards"),
    },
    sort: {
      label: t("options.order.sort.label"),
      note: t("options.order.sort.note"),
      info: t("options.order.sort.info"),
    },
    sorts: {
      template: t("options.order.sorts.template"),
      noSort: t("options.order.sorts.noSort"),
      templateThenRandom: t("options.order.sorts.templateThenRandom"),
      randomNoteThenTemplate: t("options.order.sorts.randomNoteThenTemplate"),
      randomCard: t("options.order.sorts.randomCard"),
    },
    newMix: {
      label: t("options.order.newMix.label"),
      note: t("options.order.newMix.note"),
      info: t("options.order.newMix.info"),
    },
    interdayMix: {
      label: t("options.order.interdayMix.label"),
      note: t("options.order.interdayMix.note"),
      info: t("options.order.interdayMix.info"),
    },
    mixes: {
      mixWithReviews: t("options.order.mixes.mixWithReviews"),
      afterReviews: t("options.order.mixes.afterReviews"),
      beforeReviews: t("options.order.mixes.beforeReviews"),
    },
    review: {
      label: t("options.order.review.label"),
      note: t("options.order.review.note"),
      info: t("options.order.review.info"),
    },
    reviews: {
      day: t("options.order.reviews.day"),
      dayThenDeck: t("options.order.reviews.dayThenDeck"),
      deckThenDay: t("options.order.reviews.deckThenDay"),
      intervalsAscending: t("options.order.reviews.intervalsAscending"),
      intervalsDescending: t("options.order.reviews.intervalsDescending"),
      easeAscending: t("options.order.reviews.easeAscending"),
      easeDescending: t("options.order.reviews.easeDescending"),
      relativeOverdueness: t("options.order.reviews.relativeOverdueness"),
      random: t("options.order.reviews.random"),
      added: t("options.order.reviews.added"),
      reverseAdded: t("options.order.reviews.reverseAdded"),
      retrievabilityAscending: t("options.order.reviews.retrievabilityAscending"),
      retrievabilityDescending: t("options.order.reviews.retrievabilityDescending"),
    },
  },
  burying: {
    buryNew: {
      label: t("options.burying.buryNew.label"),
      note: t("options.burying.buryNew.note"),
      info: t("options.burying.buryNew.info"),
    },
    buryReviews: {
      label: t("options.burying.buryReviews.label"),
      note: t("options.burying.buryReviews.note"),
      info: t("options.burying.buryReviews.info"),
    },
    buryInterday: {
      label: t("options.burying.buryInterday.label"),
      note: t("options.burying.buryInterday.note"),
      info: t("options.burying.buryInterday.info"),
    },
  },
  audio: {
    disableAutoplay: {
      label: t("options.audio.disableAutoplay.label"),
      note: t("options.audio.disableAutoplay.note"),
      info: t("options.audio.disableAutoplay.info"),
    },
    skipQuestion: {
      label: t("options.audio.skipQuestion.label"),
      note: t("options.audio.skipQuestion.note"),
      info: t("options.audio.skipQuestion.info"),
    },
    waitForAudio: {
      label: t("options.audio.waitForAudio.label"),
      note: t("options.audio.waitForAudio.note"),
      info: t("options.audio.waitForAudio.info"),
    },
  },
  timers: {
    cap: {
      label: t("options.timers.cap.label"),
      note: t("options.timers.cap.note"),
      info: t("options.timers.cap.info"),
    },
    show: {
      label: t("options.timers.show.label"),
      note: t("options.timers.show.note"),
      info: t("options.timers.show.info"),
    },
    stop: {
      label: t("options.timers.stop.label"),
      note: t("options.timers.stop.note"),
      info: t("options.timers.stop.info"),
    },
  },
  autoAdvance: {
    question: {
      label: t("options.autoAdvance.question.label"),
      note: t("options.autoAdvance.question.note"),
      info: t("options.autoAdvance.question.info"),
    },
    answer: {
      label: t("options.autoAdvance.answer.label"),
      note: t("options.autoAdvance.answer.note"),
      info: t("options.autoAdvance.answer.info"),
    },
    questionAction: {
      label: t("options.autoAdvance.questionAction.label"),
      note: t("options.autoAdvance.questionAction.note"),
      info: t("options.autoAdvance.questionAction.info"),
    },
    questionActions: {
      showAnswer: t("options.autoAdvance.questionActions.showAnswer"),
      showReminder: t("options.autoAdvance.questionActions.showReminder"),
    },
    answerAction: {
      label: t("options.autoAdvance.answerAction.label"),
      note: t("options.autoAdvance.answerAction.note"),
      info: t("options.autoAdvance.answerAction.info"),
    },
    answerActions: {
      buryCard: t("options.autoAdvance.answerActions.buryCard"),
      answerAgain: t("options.autoAdvance.answerActions.answerAgain"),
      answerGood: t("options.autoAdvance.answerActions.answerGood"),
      answerHard: t("options.autoAdvance.answerActions.answerHard"),
      showReminder: t("options.autoAdvance.answerActions.showReminder"),
    },
  },
  easyDays: {
    intro: t("options.easyDays.intro"),
    days: [
      t("options.easyDays.days.0"),
      t("options.easyDays.days.1"),
      t("options.easyDays.days.2"),
      t("options.easyDays.days.3"),
      t("options.easyDays.days.4"),
      t("options.easyDays.days.5"),
      t("options.easyDays.days.6"),
    ],
    level: (v: number) =>
      v >= 1
        ? t("options.easyDays.levelNormal")
        : v <= 0
          ? t("options.easyDays.levelMinimum")
          : t("options.easyDays.levelPercent", { percent: Math.round(v * 100) }),
  },
  advanced: {
    maxInterval: {
      label: t("options.advanced.maxInterval.label"),
      note: t("options.advanced.maxInterval.note"),
      info: t("options.advanced.maxInterval.info"),
    },
    initialEase: {
      label: t("options.advanced.initialEase.label"),
      note: t("options.advanced.initialEase.note"),
      info: t("options.advanced.initialEase.info"),
    },
    easyBonus: {
      label: t("options.advanced.easyBonus.label"),
      note: t("options.advanced.easyBonus.note"),
      info: t("options.advanced.easyBonus.info"),
    },
    intervalModifier: {
      label: t("options.advanced.intervalModifier.label"),
      note: t("options.advanced.intervalModifier.note"),
      info: t("options.advanced.intervalModifier.info"),
    },
    hardInterval: {
      label: t("options.advanced.hardInterval.label"),
      note: t("options.advanced.hardInterval.note"),
      info: t("options.advanced.hardInterval.info"),
    },
    newInterval: {
      label: t("options.advanced.newInterval.label"),
      note: t("options.advanced.newInterval.note"),
      info: t("options.advanced.newInterval.info"),
    },
  },
  units: {
    days: t("options.units.days"),
    seconds: t("options.units.seconds"),
    percent: t("options.units.percent"),
  },
  decrement: (label: string) => t("options.decrement", { label }),
  increment: (label: string) => t("options.increment", { label }),
};
