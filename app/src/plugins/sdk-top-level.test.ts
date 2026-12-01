// SEC-S01a r1: the plugin frame document runs only the host's SDK, and the SDK adds the plugin's
// entry script only when the document is inside a frame. As a top-level page the document must
// do nothing useful: no `athena`, no messages, no script of the plugin's.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

interface Appended {
  src?: string;
  type?: string;
}

/** Runs the SDK in a context shaped like a window; `framed` decides whether `top` is another window. */
function run(opts: { framed: boolean; entry?: string | null; currentScript?: boolean }) {
  const posted: unknown[] = [];
  const appended: Appended[] = [];
  const sandbox: Record<string, unknown> = {
    parent: { postMessage: (m: unknown) => posted.push(m) },
    addEventListener: () => undefined,
    Promise,
    Error,
    String,
    Map,
    Object,
    document: {
      currentScript:
        opts.currentScript === false
          ? null
          : { dataset: opts.entry === null ? {} : { entry: opts.entry ?? "/demo.plugin/main.js" } },
      createElement: () => ({}) as Appended,
      head: { appendChild: (el: Appended) => appended.push(el) },
    },
  };
  sandbox["globalThis"] = sandbox;
  sandbox["top"] = opts.framed ? {} : sandbox;
  runInContext(
    readFileSync("src-tauri/src/protocols/plugin_sdk.js", "utf8"),
    createContext(sandbox),
  );
  return { posted, appended, sandbox };
}

describe("plugin SDK as a top-level page", () => {
  it("is inert: no athena, no message, no entry script", () => {
    const { posted, appended, sandbox } = run({ framed: false });
    expect("athena" in sandbox).toBe(false);
    expect(posted).toEqual([]);
    expect(appended).toEqual([]);
  });
});

describe("plugin SDK inside a frame", () => {
  it("announces itself, then loads the entry named by its own script tag as a module", () => {
    const { posted, appended, sandbox } = run({ framed: true });
    expect(posted[0]).toEqual({ v: 1, type: "hello" });
    expect("athena" in sandbox).toBe(true);
    expect(appended).toEqual([{ type: "module", src: "/demo.plugin/main.js" }]);
  });

  it("loads nothing when the script tag names no entry or is not the running script", () => {
    expect(run({ framed: true, entry: null }).appended).toEqual([]);
    expect(run({ framed: true, currentScript: false }).appended).toEqual([]);
  });

  it("loads nothing for an entry that is not a plain path of the plugin scheme", () => {
    for (const entry of ["https://evil.example/x.js", "//evil.example/x.js", "javascript:1", ""]) {
      expect(run({ framed: true, entry }).appended, entry).toEqual([]);
    }
  });
});
