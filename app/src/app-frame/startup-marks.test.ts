import { markStartup } from "./startup-marks";

describe("startup marks", () => {
  it("records each mark once, under an athena: name", () => {
    markStartup("frame");
    markStartup("frame");
    markStartup("first-screen");
    const names = performance
      .getEntriesByType("mark")
      .map((entry) => entry.name)
      .filter((name) => name.startsWith("athena:"));
    expect(names).toEqual(["athena:frame", "athena:first-screen"]);
  });
});
