/**
 * The computed messages that used to be template literals (P15.05a-3). Each plural is checked at
 * 0, 1 and many; each select at every branch. They resolve through `t()`, so the same ICU
 * messages serve every locale.
 */
import { ACTIONS } from "../features/browser/actions-strings";
import { STRINGS as BROWSER } from "../features/browser/strings";
import { STRINGS as CARD_INFO } from "../features/card-info/strings";
import { STRINGS as DECK } from "../features/deck/strings";
import { OCC_STRINGS } from "../features/editor/occlusion/strings";
import { STRINGS as FILTERED } from "../features/filtered/strings";
import { STRINGS as HOME } from "../features/home/strings";
import { STRINGS as IMPORT } from "../features/import/strings";
import { problemMessage } from "../features/maintenance/strings";
import { lintMessage, STRINGS as NOTETYPES } from "../features/notetypes/strings";
import { STRINGS as ONBOARDING } from "../features/onboarding/strings";
import { EXTRAS } from "../features/options/extras/strings";
import { formatBytes, STRINGS as SETTINGS } from "../features/settings/strings";
import { STRINGS as STATS } from "../features/stats/strings";
import { STUDY_STRINGS } from "../features/study/strings";

describe("plurals at 0, 1 and many", () => {
  it("study time-up body", () => {
    expect([0, 1, 12].map((n) => STUDY_STRINGS.modes.timeUpBody(n, n))).toEqual([
      "You studied 0 cards in 0 minutes. Keep going or stop here.",
      "You studied 1 card in 1 minute. Keep going or stop here.",
      "You studied 12 cards in 12 minutes. Keep going or stop here.",
    ]);
  });
  it("custom study availability and unit", () => {
    expect([0, 1, 1500].map((n) => FILTERED.custom.available("newLimit", n))).toEqual([
      "0 new cards available",
      "1 new card available",
      "1,500 new cards available",
    ]);
    expect([0, 1, 2].map((n) => FILTERED.custom.available("reviewLimit", n))).toEqual([
      "0 reviews available",
      "1 review available",
      "2 reviews available",
    ]);
    expect([0, 1, 2].map((n) => FILTERED.custom.unit("newLimit", n))).toEqual([
      "cards",
      "card",
      "cards",
    ]);
  });
  it("import and export note counts", () => {
    expect([0, 1, 2500].map(IMPORT.import.resultFound)).toEqual([
      "0 notes found in the file.",
      "1 note found in the file.",
      "2,500 notes found in the file.",
    ]);
    expect([0, 1, 3].map(IMPORT.export.scopeNotes)).toEqual([
      "Selected 0 notes",
      "Selected 1 note",
      "Selected 3 notes",
    ]);
    expect([0, 1, 3].map(IMPORT.export.doneNotes)).toEqual([
      "Exported 0 notes.",
      "Exported 1 note.",
      "Exported 3 notes.",
    ]);
  });
  it("deck coming-up label and day", () => {
    expect([0, 1, 7].map((n) => DECK.comingUp.label(Array(n).fill(2)))).toEqual([
      "Cards due in the next 0 days: ",
      "Cards due in the next 1 day: 2",
      "Cards due in the next 7 days: 2, 2, 2, 2, 2, 2, 2",
    ]);
    expect([0, 1, 5].map((n) => DECK.comingUp.day(2, n))).toEqual([
      "In 2 days: 0 cards",
      "In 2 days: 1 card",
      "In 2 days: 5 cards",
    ]);
    expect(DECK.comingUp.day(5, 1)).toBe("In 5 days: 1 card");
  });
  it("deck wait, per unit and count", () => {
    const wait = (unit: "seconds" | "minutes" | "hours", value: number) =>
      DECK.done.wait({ unit, value });
    expect([0, 1, 30].map((v) => wait("seconds", v))).toEqual([
      "Next one in 0 seconds",
      "Next one in 1 second",
      "Next one in 30 seconds",
    ]);
    expect([1, 5].map((v) => wait("minutes", v))).toEqual([
      "Next one in 1 minute",
      "Next one in 5 minutes",
    ]);
    expect([1, 3].map((v) => wait("hours", v))).toEqual([
      "Next one in 1 hour",
      "Next one in 3 hours",
    ]);
  });
  it("stats today and minutes", () => {
    expect(STATS.today.studied(0, 0)).toBe("Studied 0 cards in 0 minutes.");
    expect(STATS.today.studied(1, 1)).toBe("Studied 1 card in 1 minute.");
    expect(STATS.today.studied(1200, 45)).toBe("Studied 1,200 cards in 45 minutes.");
    expect([0, 1, 90].map(STATS.reviews.minutes)).toEqual(["0 min", "1 min", "90 min"]);
  });
  it("note types: note count, removal body, schema removals", () => {
    expect([0, 1, 1234].map(NOTETYPES.list.notes)).toEqual(["0 notes", "1 note", "1,234 notes"]);
    expect([0, 1, 3].map(NOTETYPES.remove.body)).toEqual([
      "No notes use this note type.",
      "This deletes 1 note and all their cards. You can undo this from the Edit menu.",
      "This deletes 3 notes and all their cards. You can undo this from the Edit menu.",
    ]);
    expect([0, 1, 3].map(NOTETYPES.remove.bodyOwnWindow)).toEqual([
      "No notes use this note type.",
      "This deletes 1 note and all their cards. You can undo this in the main window, from the Edit menu.",
      "This deletes 3 notes and all their cards. You can undo this in the main window, from the Edit menu.",
    ]);
    expect([0, 1, 4].map(NOTETYPES.schema.removals)).toEqual([
      "0 cards will be deleted.",
      "1 card will be deleted.",
      "4 cards will be deleted.",
    ]);
  });
  it("browser status line, per mode and count", () => {
    expect([0, 1, 200000].map((n) => BROWSER.status.shown(n, false))).toEqual([
      "0 cards shown",
      "1 card shown",
      "200,000 cards shown",
    ]);
    expect([0, 1, 7].map((n) => BROWSER.status.shown(n, true))).toEqual([
      "0 notes shown",
      "1 note shown",
      "7 notes shown",
    ]);
  });
  it("browser bulk-action toasts", () => {
    expect([0, 1, 12].map(ACTIONS.done.deck)).toEqual([
      "Moved 0 cards",
      "Moved 1 card",
      "Moved 12 cards",
    ]);
    expect([0, 1, 12].map(ACTIONS.done.remove)).toEqual([
      "Deleted 0 notes",
      "Deleted 1 note",
      "Deleted 12 notes",
    ]);
    expect([0, 1, 12].map(ACTIONS.removeDialog.title)).toEqual([
      "Delete 0 notes?",
      "Delete 1 note?",
      "Delete 12 notes?",
    ]);
    expect(ACTIONS.duplicatesDialog.group("front", 2)).toBe("front (2 notes)");
    expect(ACTIONS.replaceDialog.selectedOnly(1)).toBe("In 1 note selected");
  });
  it("home: deleted deck toast and time estimate", () => {
    expect([0, 1, 40].map((n) => HOME.toast.deleted("Spanish", n))).toEqual([
      "Deleted “Spanish”",
      "Deleted “Spanish” and 1 card",
      "Deleted “Spanish” and 40 cards",
    ]);
    expect(HOME.summary.aboutMinutes(null)).toBeNull();
    expect(HOME.summary.aboutMinutes(0.4)).toBe("< 1 min");
    expect(HOME.summary.aboutMinutes(12.4)).toBe("about 12 min");
  });
  it("occlusion mask counts", () => {
    expect([0, 1, 3].map(OCC_STRINGS.status.removed)).toEqual([
      "0 masks deleted",
      "Mask deleted",
      "3 masks deleted",
    ]);
    expect([0, 1, 3].map(OCC_STRINGS.status.selected)).toEqual([
      "0 masks selected",
      "1 mask selected",
      "3 masks selected",
    ]);
  });
  it("maintenance fallback problem", () => {
    expect([0, 1, 5].map((n) => problemMessage("dbcheck.unheardOf", n))).toEqual([
      "Fixed 0 other problems.",
      "Fixed 1 other problem.",
      "Fixed 5 other problems.",
    ]);
  });
  it("deck description character count", () => {
    expect([0, 1, 2048].map(EXTRAS.description.charCount)).toEqual([
      "0 characters",
      "1 character",
      "2,048 characters",
    ]);
  });
  it("CSV column fallback and card-info buttons", () => {
    expect(IMPORT.csv.column(0, "")).toBe("Column 1");
    expect(IMPORT.csv.column(1, "Front")).toBe("2: Front");
    expect(CARD_INFO.revlog.buttons).toEqual(["Manual", "Again", "Hard", "Good", "Easy"]);
  });
});

describe("selects at every branch", () => {
  it("custom study unit by kind", () => {
    expect(FILTERED.custom.unit("reviewLimit", 1)).toBe("review");
    expect(FILTERED.custom.unit("reviewLimit", 3)).toBe("reviews");
    expect(FILTERED.custom.unit("cram", 1)).toBe("card");
    expect(FILTERED.custom.unit("forgot", 1)).toBe("day");
    expect(FILTERED.custom.unit("ahead", 3)).toBe("days");
    expect(FILTERED.custom.available("ahead", 3)).toBe("");
  });
  it("custom study cap only when the match count exceeds the limit", () => {
    expect(FILTERED.sheet.noMatchLimit(1000, 5000)).toBe("Only the first 1,000 will be used.");
    expect(FILTERED.sheet.noMatchLimit(1000, 10)).toBe("");
  });
  it("deck day label: today, tomorrow, later", () => {
    expect(DECK.comingUp.day(0, 2)).toBe("Today: 2 cards");
    expect(DECK.comingUp.day(1, 1)).toBe("Tomorrow: 1 card");
    expect(DECK.comingUp.day(4, 3)).toBe("In 4 days: 3 cards");
  });
  it("deck next-day line: today, tomorrow, later", () => {
    expect(DECK.done.nextDay("today", "04:00")).toBe("The next study day starts today at 04:00.");
    expect(DECK.done.nextDay("tomorrow", "04:00")).toBe(
      "The next study day starts tomorrow at 04:00.",
    );
    expect(DECK.done.nextDay("later", "04:00")).toBe("The next study day starts later, at 04:00.");
  });
  it("study flag toast", () => {
    expect(STUDY_STRINGS.actions.flagged("Red")).toBe("Flagged red");
  });
  it("settings: rollover hour, contrast row, byte units", () => {
    expect(SETTINGS.study.hour(4)).toBe("04:00");
    expect(SETTINGS.appearance.contrastRow("Muted text", 3.04, 4.5)).toBe(
      "Muted text: 3.0:1 (needs 4.5:1)",
    );
    expect([999, 1500, 2_500_000, 3_000_000_000].map((b) => formatBytes(b))).toEqual([
      "999 B",
      "1.5 KB",
      "2.5 MB",
      "3 GB",
    ]);
  });
  it("note type lint, every kind", () => {
    expect(lintMessage({ kind: "unknownField", name: "Back" })).toBe(
      "There’s no field called “\u2068Back\u2069”.",
    );
    expect(lintMessage({ kind: "unclosedSection", name: "X", sigil: "#" })).toBe(
      "\u2068{{#X}}\u2069 is missing its \u2068{{/X}}\u2069.",
    );
    // LINT-INVERTED-SIGIL: an inverted section is quoted as written.
    expect(lintMessage({ kind: "unclosedSection", name: "X", sigil: "^" })).toBe(
      "\u2068{{^X}}\u2069 is missing its \u2068{{/X}}\u2069.",
    );
    expect(lintMessage({ kind: "unexpectedClose", name: "X", expected: null })).toBe(
      "\u2068{{/X}}\u2069 doesn’t close an open section.",
    );
    expect(lintMessage({ kind: "unexpectedClose", name: "X", expected: "Y" })).toBe(
      "Found \u2068{{/X}}\u2069 where \u2068{{/Y}}\u2069 was expected.",
    );
    expect(lintMessage({ kind: "sectionsTooDeep", limit: 99 })).toBe(
      "Sections can be nested at most 99 deep.",
    );
    expect(lintMessage({ kind: "unclosedTag" })).toBe("A {{ isn’t closed with }}.");
    expect(lintMessage({ kind: "noFrontField" })).toBe(
      "The front template doesn’t show any field, so no cards would be created.",
    );
    expect(lintMessage({ kind: "noCloze" })).toBe(
      "A cloze card type needs a {{cloze:Field}} replacement on the front and the back.",
    );
    expect(lintMessage({ kind: "duplicateFront", other: 3 }, ["Card 1"])).toBeNull();
    expect(lintMessage({ kind: "duplicateFront", other: 0 }, ["Card 1"])).toBe(
      "This front is the same as the front of “\u2068Card 1\u2069”. Each card type needs its own front.",
    );
  });
  it("note type change lists", () => {
    expect(ACTIONS.notetypeDialog.willDelete([])).toBe("No cards will be deleted.");
    expect(ACTIONS.notetypeDialog.willDelete(["A", "B"])).toBe(
      "Cards of “A”, “B” will be deleted.",
    );
    expect(ACTIONS.notetypeDialog.fieldLost([])).toBe("");
    expect(ACTIONS.notetypeDialog.fieldLost(["Extra"])).toBe("Content of “Extra” will be lost.");
  });
  it("occlusion add label", () => {
    expect(OCC_STRINGS.add("Rectangle")).toBe("Add Rectangle");
  });
  it("onboarding slides keep their three-slide shape", () => {
    expect(ONBOARDING.slides).toHaveLength(3);
    for (const slide of ONBOARDING.slides) {
      expect(slide.title).not.toMatch(/^onboarding\./);
      expect(slide.body.length).toBeGreaterThan(20);
    }
  });
});
