// @vitest-environment node
/// <reference types="node" />
/**
 * The Progress primitive knows nothing about scheduling (DESIGN_SYSTEM §3 "Session bar"): the
 * session bar takes a fill class, and Study owns the answer-to-colour map.
 */
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./Progress.tsx", import.meta.url), "utf8");

describe("Progress.tsx source", () => {
  it("imports nothing from the IPC bindings and names no Rating", () => {
    expect(source).not.toMatch(/from\s+["'][^"']*ipc\/bindings["']/);
    expect(source).not.toMatch(/\bRating\b/);
  });
});
