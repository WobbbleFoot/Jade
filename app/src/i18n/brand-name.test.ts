/**
 * The product name is never typed into a catalogue (A-NAME-JADE): messages say `{appName}` and
 * `translate()` supplies `APP_NAME`, so a rename is one constant. This file locks that.
 */
import { APP_NAME } from "../config/brand";
import galleryHtml from "../features/dev-gallery/index.html?raw";
import indexHtml from "../../index.html?raw";
import { registerMessages, translate } from "./index";

const catalogues = import.meta.glob<Record<string, string>>("./locales/en/*.json", {
  eager: true,
  import: "default",
});

registerMessages(
  Object.fromEntries(Object.values(catalogues).flatMap((messages) => Object.entries(messages))),
);

describe("product name in the catalogues", () => {
  it("no English message writes the product name (current or former) as a literal", () => {
    const offenders = Object.entries(catalogues).flatMap(([file, messages]) =>
      Object.entries(messages)
        .filter(([, text]) => /\b(?:Jade|Athena)\b/.test(text))
        .map(([key]) => `${file}: ${key}`),
    );
    expect(offenders).toEqual([]);
  });

  it("every message that uses {appName} still formats to APP_NAME", () => {
    const users = Object.values(catalogues)
      .flatMap((messages) => Object.entries(messages))
      .filter(([, text]) => text.includes("{appName}"));
    expect(users.length).toBeGreaterThanOrEqual(7);
    for (const [key] of users) expect(translate(key)).toContain(APP_NAME);
  });

  it("translate() supplies appName by default", () => {
    expect(translate("onboarding.title")).toBe(`Welcome to ${APP_NAME}`);
  });

  it("an explicit parameter overrides the default", () => {
    expect(translate("onboarding.title", { appName: "Other" })).toBe("Welcome to Other");
  });
});

describe("static HTML titles", () => {
  it("the app and gallery pages are titled with APP_NAME", () => {
    expect(indexHtml).toContain(`<title>${APP_NAME}</title>`);
    expect(galleryHtml).toContain(`<title>${APP_NAME} component gallery</title>`);
  });
});
