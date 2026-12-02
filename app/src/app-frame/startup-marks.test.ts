import { markStartup } from "./startup-marks";

describe("startup marks", () => {
  it("records each mark once, under a jade: name", () => {
    markStartup("frame");
    markStartup("frame");
    markStartup("first-screen");
    const names = performance
      .getEntriesByType("mark")
      .map((entry) => entry.name)
      .filter((name) => name.startsWith("jade:"));
    expect(names).toEqual(["jade:frame", "jade:first-screen"]);
  });
});
