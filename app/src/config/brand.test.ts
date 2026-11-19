import * as generated from "../ipc/bindings";
import { APP_ID, APP_NAME } from "./brand";

describe("brand", () => {
  it("matches the Rust constants exported into the bindings", () => {
    expect(APP_NAME).toBe(generated.APP_NAME);
    expect(APP_ID).toBe(generated.APP_ID);
  });

  it("never mentions Anki", () => {
    expect(`${APP_NAME} ${APP_ID}`.toLowerCase()).not.toContain("anki");
  });
});
