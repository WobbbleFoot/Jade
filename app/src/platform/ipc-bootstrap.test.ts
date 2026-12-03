// SEC-S01b: the command bootstrap (app/src-tauri/src/shell/ipc_bootstrap.js) sends commands, with
// the invoke key, only from the top-level document of a window. A card or plugin frame that runs
// it gets no `postMessage`, sees the key nowhere and sends nothing.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const KEY = "k3y-0f-th1s-run";

/** The script as the shell installs it: our slots (ipc_bootstrap.rs) and Tauri's key slot filled. */
function bootstrap(): string {
  return readFileSync("src-tauri/src/shell/ipc_bootstrap.js", "utf8")
    .replace("__JADE_OS_NAME__", JSON.stringify("linux"))
    .replace(
      "__JADE_FETCH_CHANNEL_DATA_COMMAND__",
      JSON.stringify("plugin:__TAURI_CHANNEL__|fetch"),
    )
    .replace("__INVOKE_KEY__", JSON.stringify(KEY));
}

interface Sent {
  url: string;
  headers: Record<string, string>;
}

/** Runs the bootstrap in a context shaped like a window; `framed` makes `top` another window. */
function run(opts: { framed: boolean; fetchFails?: boolean }) {
  const fetched: Sent[] = [];
  const posted: string[] = [];
  const internals: Record<string, unknown> = {
    convertFileSrc: (cmd: string, scheme: string) => `${scheme}://localhost/${cmd}`,
    runCallback: () => undefined,
  };
  const sandbox: Record<string, unknown> = {
    __TAURI_INTERNALS__: internals,
    ipc: { postMessage: (m: string) => posted.push(m) },
    console: { warn: () => undefined },
    Headers,
    fetch: (url: string, init: { headers: Headers }) => {
      fetched.push({ url, headers: Object.fromEntries(init.headers.entries()) });
      return opts.fetchFails
        ? Promise.reject(new Error("refused"))
        : Promise.resolve(new Response("{}", { headers: { "content-type": "application/json" } }));
    },
  };
  sandbox["window"] = sandbox;
  sandbox["top"] = opts.framed ? {} : sandbox;
  runInContext(bootstrap(), createContext(sandbox));
  const send = internals["postMessage"] as ((m: object) => void) | undefined;
  return { fetched, posted, internals, sandbox, send };
}

const message = { cmd: "windows_open", callback: 1, error: 2, payload: { kind: "about" } };

/** Every string reachable from `root`, function sources included. */
function strings(root: unknown, seen = new Set<unknown>()): string[] {
  if (typeof root === "string") return [root];
  if ((typeof root !== "object" && typeof root !== "function") || root === null) return [];
  if (seen.has(root)) return [];
  seen.add(root);
  const own = typeof root === "function" ? [Function.prototype.toString.call(root)] : [];
  return own.concat(
    Reflect.ownKeys(root).flatMap((k) => {
      const d = Object.getOwnPropertyDescriptor(root, k);
      return d && "value" in d ? strings(d.value, seen) : [];
    }),
  );
}

describe("command bootstrap in the top-level document", () => {
  it("defines postMessage and sends the key with a command", async () => {
    const { fetched, send } = run({ framed: false });
    expect(typeof send).toBe("function");
    send?.(message);
    expect(fetched).toHaveLength(1);
    expect(fetched[0]?.url).toBe("ipc://localhost/windows_open");
    expect(fetched[0]?.headers["tauri-invoke-key"]).toBe(KEY);
    await Promise.resolve();
  });

  it("falls back to the message transport, still with the key, when fetch is refused", async () => {
    const { posted, send } = run({ framed: false, fetchFails: true });
    send?.(message);
    await vi.waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(JSON.parse(posted[0] ?? "{}")).toMatchObject({
      cmd: "windows_open",
      __TAURI_INVOKE_KEY__: KEY,
    });
  });
});

describe("command bootstrap inside a frame", () => {
  it("defines no postMessage and leaves the key nowhere", () => {
    const { internals, sandbox } = run({ framed: true });
    expect("postMessage" in internals).toBe(false);
    expect(strings(sandbox).filter((s) => s.includes(KEY))).toEqual([]);
  });

  it("sends nothing by either transport", async () => {
    const { fetched, posted, send } = run({ framed: true, fetchFails: true });
    send?.(message);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetched).toEqual([]);
    expect(posted).toEqual([]);
  });
});
