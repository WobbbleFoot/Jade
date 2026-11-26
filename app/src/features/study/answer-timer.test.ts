import { AnswerTimer } from "./answer-timer";

describe("AnswerTimer", () => {
  it("measures time since start", () => {
    const t = new AnswerTimer();
    t.start(1000);
    expect(t.elapsed(3500)).toBe(2500);
  });

  it("pauses while the window is hidden", () => {
    const t = new AnswerTimer();
    t.start(0);
    t.setHidden(true, 1000);
    expect(t.elapsed(60_000)).toBe(1000);
    t.setHidden(false, 60_000);
    expect(t.elapsed(61_000)).toBe(2000);
  });

  it("starting while hidden counts nothing until shown", () => {
    const t = new AnswerTimer();
    t.setHidden(true, 0);
    t.start(10);
    expect(t.elapsed(500)).toBe(0);
    t.setHidden(false, 500);
    expect(t.elapsed(700)).toBe(200);
  });

  it("repeated hide/show events are idempotent", () => {
    const t = new AnswerTimer();
    t.start(0);
    t.setHidden(false, 100);
    t.setHidden(true, 200);
    t.setHidden(true, 300);
    t.setHidden(false, 400);
    expect(t.elapsed(500)).toBe(300);
  });
});
