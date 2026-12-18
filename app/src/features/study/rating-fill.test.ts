/**
 * Each answer's colour as a fill (DESIGN_SYSTEM §5.3): the session bar's leading end and the
 * answer buttons' dots. Study owns the map, so the Progress primitive knows no ratings.
 */
import { RATING_FILL } from "./rating-fill";

describe("RATING_FILL", () => {
  it("maps each answer to its colour's fill class", () => {
    expect(RATING_FILL).toEqual({
      again: "bg-again",
      hard: "bg-hard",
      good: "bg-good",
      easy: "bg-easy",
    });
  });
});
