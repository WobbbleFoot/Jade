// P15.03: the card frame entry (frame.html + main.ts and everything it imports) must not be able
// to reach Tauri IPC (ADR-0006). The runtime barriers are NOT the sandbox, the CSP or the missing
// remote capability (those stop exfiltration, not IPC): on Windows it is a frame host Tauri does
// not count as local (expected to hold until SEC-S01b's Windows proof), on macOS and Linux the
// engine's top-frame-only injection of Tauri's script, which is the one barrier there. This test
// keeps the bundle itself free of IPC code (SEC-S01a, 2026-11-30).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = __dirname;
const sources = readdirSync(dir).filter(
  (f) =>
    /\.(ts|tsx|html)$/.test(f) &&
    !f.includes(".test.") &&
    f !== "CardFrame.tsx" &&
    f !== "useTtsVoices.ts",
);

/** Follows relative imports from main.ts so only the frame's real bundle is checked. */
function frameBundle(): string[] {
  const seen = new Set<string>();
  const todo = ["main.ts"];
  for (let f = todo.pop(); f !== undefined; f = todo.pop()) {
    if (seen.has(f)) continue;
    seen.add(f);
    const text = readFileSync(join(dir, f), "utf8");
    for (const m of text.matchAll(/from\s+"\.\/([\w-]+)"/g)) todo.push(`${m[1]}.ts`);
  }
  return [...seen];
}

describe("card frame bundle has no IPC (A-P11.04, ADR-0006)", () => {
  it("is non-empty and a subset of the frame sources", () => {
    const files = frameBundle();
    expect(files).toContain("main.ts");
    for (const f of files) expect(sources).toContain(f);
  });

  it.each(frameBundle())("%s never touches Tauri or the app's IPC layer", (file) => {
    const text = readFileSync(join(dir, file), "utf8");
    expect(text).not.toMatch(/@tauri-apps|__TAURI|invoke\s*\(|ipc\/bindings\b(?!.*import type)/);
    // Only type-only imports of the host's bindings are allowed (erased at build time).
    for (const m of text.matchAll(/^import\s+(?!type)[^;]*from\s+"\.\.\/[^"]+"/gm)) {
      throw new Error(`${file} imports app code at runtime: ${m[0]}`);
    }
  });

  it("the document sets no way to load app scripts", () => {
    const html = readFileSync(join(dir, "frame.html"), "utf8");
    expect(html).not.toMatch(/<script[^>]+src="(?!\.\/main\.ts")/);
  });
});
