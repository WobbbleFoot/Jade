import { describe, expect, it } from "vitest";
import type { CellValue } from "../../ipc/bindings";
import { formatCell } from "./cells";

describe("typed cells (A-P06.03)", () => {
  const cases: [CellValue, string][] = [
    [{ kind: "empty" }, ""],
    [{ kind: "text", value: "hello" }, "hello"],
    [{ kind: "number", value: 1234 }, "1,234"],
    [{ kind: "date", value: "2026-01-02" }, "2026-01-02"],
    [{ kind: "new", value: { position: 12, hidden: false } }, "New #12"],
    // Anki's card_due_str wraps every kind in parentheses when the card is suspended or buried
    // (anki-ref rslib/src/browser_table.rs:517-518), so the filtered text gets a second pair.
    [{ kind: "new", value: { position: 12, hidden: true } }, "(New #12)"],
    [{ kind: "notStudied" }, "(new)"],
    [{ kind: "learning" }, "(learning)"],
    [{ kind: "filtered", value: { hidden: false } }, "(filtered)"],
    [{ kind: "filtered", value: { hidden: true } }, "((filtered))"],
    [{ kind: "due", value: { date: "2026-01-02", hidden: false } }, "2026-01-02"],
    [{ kind: "due", value: { date: "2026-01-02", hidden: true } }, "(2026-01-02)"],
    [{ kind: "interval", value: { days: 1 } }, "1 day"],
    [{ kind: "interval", value: { days: 30 } }, "30 days"],
    [{ kind: "ease", value: { percent: 250 } }, "250%"],
    [{ kind: "difficulty", value: { percent: 40 } }, "40%"],
    [{ kind: "stability", value: { days: 12 } }, "12 days"],
    [{ kind: "retrievability", value: { percent: 90 } }, "90%"],
    [{ kind: "flag", value: "blue" }, "Blue"],
    [{ kind: "flag", value: "none" }, ""],
    [{ kind: "decks", value: { count: 3 } }, "3 decks"],
  ];
  it.each(cases)("formats %j", (value, text) => {
    expect(formatCell(value).text).toBe(text);
  });
  it("dims markers and hidden due dates only", () => {
    expect(formatCell({ kind: "notStudied" }).tone).toBe("dim");
    expect(formatCell({ kind: "due", value: { date: "d", hidden: true } }).tone).toBe("dim");
    expect(formatCell({ kind: "new", value: { position: 1, hidden: true } }).tone).toBe("dim");
    expect(formatCell({ kind: "filtered", value: { hidden: true } }).tone).toBe("dim");
    expect(formatCell({ kind: "text", value: "x" }).tone).toBe("normal");
  });
});
