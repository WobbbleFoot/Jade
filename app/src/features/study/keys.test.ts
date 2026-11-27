// DESIGN_SYSTEM §5.3: Space/↩ show the answer, then Space/↩ = Good; 1–4 answer.
import { type StudyKey, studyKeyAction } from "./keys";

const k = (key: string, extra: Partial<StudyKey> = {}): StudyKey => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  repeat: false,
  ...extra,
});

describe("studyKeyAction", () => {
  it("Space and Enter reveal on the question", () => {
    expect(studyKeyAction(k(" "), "question")).toEqual({ type: "reveal" });
    expect(studyKeyAction(k("Enter"), "question")).toEqual({ type: "reveal" });
  });
  it("Space and Enter answer Good on the answer", () => {
    expect(studyKeyAction(k(" "), "answer")).toEqual({ type: "answer", rating: "good" });
    expect(studyKeyAction(k("Enter"), "answer")).toEqual({ type: "answer", rating: "good" });
  });
  it("1–4 map to Again/Hard/Good/Easy only on the answer side", () => {
    expect(studyKeyAction(k("1"), "answer")).toEqual({ type: "answer", rating: "again" });
    expect(studyKeyAction(k("2"), "answer")).toEqual({ type: "answer", rating: "hard" });
    expect(studyKeyAction(k("3"), "answer")).toEqual({ type: "answer", rating: "good" });
    expect(studyKeyAction(k("4"), "answer")).toEqual({ type: "answer", rating: "easy" });
    expect(studyKeyAction(k("1"), "question")).toBeNull();
  });
  it("ignores modifiers, auto-repeat and other phases", () => {
    expect(studyKeyAction(k("1", { metaKey: true }), "answer")).toBeNull();
    expect(studyKeyAction(k("1", { ctrlKey: true }), "answer")).toBeNull();
    expect(studyKeyAction(k(" ", { altKey: true }), "answer")).toBeNull();
    expect(studyKeyAction(k(" ", { repeat: true }), "answer")).toBeNull();
    expect(studyKeyAction(k(" "), "loading")).toBeNull();
    expect(studyKeyAction(k("x"), "answer")).toBeNull();
  });
});
