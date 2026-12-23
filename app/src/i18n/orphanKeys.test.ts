/**
 * Keys removed because no screen uses them (AW-CLEAN-b3). A named list, not a general scanner:
 * each key here was checked by hand to have no reader in app/src.
 */
const files = import.meta.glob<Record<string, string>>("./locales/en/*.json", {
  eager: true,
  import: "default",
});
const en: Record<string, string> = Object.fromEntries(
  Object.values(files).flatMap((messages) => Object.entries(messages)),
);

const REMOVED = [
  "fsrs.rescheduling",
  "fsrs.workload.loading",
  "profiles.backups.showNamed",
  "settings.advanced.devTools",
  "settings.advanced.sectionDev",
];

describe("removed orphan keys", () => {
  it.each(REMOVED)("%s is not in the English catalogue", (key) => {
    expect(Object.keys(en).length).toBeGreaterThan(0);
    expect(en).not.toHaveProperty([key]);
  });
});
