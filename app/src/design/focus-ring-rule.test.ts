import { Linter } from "eslint";
import focusRing from "../../eslint-rules/focus-ring.js";

/** Messages the rule reports for `code` (WCAG 2.4.7: no outline removal without a focus ring). */
function lint(code: string): string[] {
  return new Linter()
    .verify(code, [
      {
        files: ["**/*.js"],
        languageOptions: { ecmaVersion: "latest", sourceType: "module" },
        plugins: { athena: focusRing },
        rules: { "athena/no-bare-outline-none": "error" },
      },
    ])
    .map((message) => message.ruleId ?? message.message);
}

const HIT = ["athena/no-bare-outline-none"];

describe("athena/no-bare-outline-none", () => {
  it("rejects outline-none and outline-0 on their own", () => {
    expect(lint(`const a = "rounded p-2 outline-none";`)).toEqual(HIT);
    expect(lint(`const a = "outline-0 p-2";`)).toEqual(HIT);
    expect(lint("const a = `p-2 outline-none ${x}`;")).toEqual(HIT);
  });

  it("accepts it when a focus-visible ring is in the same string", () => {
    expect(
      lint(`const a = "outline-none focus-visible:ring-2 focus-visible:ring-accent";`),
    ).toEqual([]);
  });

  it("ignores variants, other outline classes and unrelated text", () => {
    expect(lint(`const a = "focus-visible:outline-none";`)).toEqual([]);
    expect(lint(`const a = "outline-2 outline-offset-0";`)).toEqual([]);
    expect(lint(`const a = "outline-nonexistent";`)).toEqual([]);
  });

  it("can be switched off for one line with a reason", () => {
    expect(
      lint(
        `// eslint-disable-next-line athena/no-bare-outline-none -- popup\nconst a = "outline-none";`,
      ),
    ).toEqual([]);
  });
});
