// SEC-S01b: the command bootstrap (app/src-tauri/src/shell/ipc_bootstrap.js) sends commands, with
// the invoke key, only from the top-level document of a window. A card or plugin frame that runs
// it gets no `postMessage`, sees the key nowhere, gains no property and sends nothing.
import { createContext, runInContext } from "node:vm";
import source from "../../src-tauri/src/shell/ipc_bootstrap.js?raw";
import slots from "../../src-tauri/src/shell/ipc_bootstrap.rs?raw";

const KEY = "k3y-0f-th1s-run";

/** ipc_bootstrap.rs's copy of Tauri's channel-fetch command, so the two cannot drift apart. */
const FETCH_CHANNEL_DATA_COMMAND =
  /const FETCH_CHANNEL_DATA_COMMAND: &str = "([^"]+)";/.exec(slots)?.[1] ?? "";

/** The script as the shell installs it: our slots (ipc_bootstrap.rs) and Tauri's key slot filled. */
function bootstrap(): string {
  return source
    .replace("__JADE_OS_NAME__", JSON.stringify("linux"))
    .replace("__JADE_FETCH_CHANNEL_DATA_COMMAND__", JSON.stringify(FETCH_CHANNEL_DATA_COMMAND))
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
  const ipc = { postMessage: (m: string) => posted.push(m) };
  const fetchStub = (url: string, init: { headers: Headers }) => {
    fetched.push({ url, headers: Object.fromEntries(init.headers.entries()) });
    return opts.fetchFails
      ? Promise.reject(new Error("refused"))
      : Promise.resolve(new Response("{}", { headers: { "content-type": "application/json" } }));
  };
  const consoleStub = { warn: () => undefined };
  const sandbox: Record<string, unknown> = {
    __TAURI_INTERNALS__: internals,
    ipc,
    console: consoleStub,
    Headers,
    fetch: fetchStub,
  };
  sandbox["window"] = sandbox;
  sandbox["top"] = opts.framed ? {} : sandbox;
  const context = createContext(sandbox);
  const before = { window: Reflect.ownKeys(sandbox), internals: Reflect.ownKeys(internals) };
  runInContext(bootstrap(), context);
  const after = { window: Reflect.ownKeys(sandbox), internals: Reflect.ownKeys(internals) };
  const send = internals["postMessage"] as ((m: object) => void) | undefined;
  /** What the test itself put in the context: the transports and the helpers they need. */
  const stubs = new Set<unknown>([
    fetchStub,
    ipc.postMessage,
    consoleStub.warn,
    Headers,
    internals["convertFileSrc"],
    internals["runCallback"],
  ]);
  return { fetched, posted, internals, sandbox, send, before, after, stubs };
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

/**
 * Every function reachable from `root`, with the object it hangs on (its `this`). It walks own
 * data properties only: accessors (getters/setters) are not called and prototypes are not walked.
 */
function functions(
  root: unknown,
  seen = new Set<unknown>(),
): { owner: object; fn: (...args: unknown[]) => unknown }[] {
  if ((typeof root !== "object" && typeof root !== "function") || root === null) return [];
  if (seen.has(root)) return [];
  seen.add(root);
  return Reflect.ownKeys(root).flatMap((k) => {
    const d = Object.getOwnPropertyDescriptor(root, k);
    if (!d || !("value" in d)) return [];
    const v: unknown = d.value;
    const here =
      typeof v === "function" ? [{ owner: root, fn: v as (...args: unknown[]) => unknown }] : [];
    return [...here, ...functions(v, seen)];
  });
}

/** Calls every function reachable from the context, except the test's own stubs, with a command. */
async function callEverything(ran: ReturnType<typeof run>): Promise<number> {
  const targets = functions(ran.sandbox).filter(({ fn }) => !ran.stubs.has(fn));
  for (const { owner, fn } of targets) {
    try {
      await Promise.resolve(Reflect.apply(fn, owner, [message])).catch(() => undefined);
    } catch {
      // A function that throws on this argument sent nothing either.
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  return targets.length;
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

  it("adds exactly postMessage to the internals and nothing to the window (control)", () => {
    const { before, after } = run({ framed: false });
    expect(after.window).toEqual(before.window);
    expect(after.internals).toEqual([...before.internals, "postMessage"]);
  });

  it("sends a command when every reachable function is called (control)", async () => {
    const ran = run({ framed: false });
    expect(await callEverything(ran)).toBeGreaterThan(0);
    expect(ran.fetched.map((f) => f.headers["tauri-invoke-key"])).toContain(KEY);
  });

  it("reads the channel command from ipc_bootstrap.rs (pinned to Tauri's there)", () => {
    expect(FETCH_CHANNEL_DATA_COMMAND).toMatch(/^plugin:[^|]+\|fetch$/);
  });
});

describe("command bootstrap inside a frame", () => {
  it("defines no postMessage and leaves the key nowhere", () => {
    const { internals, sandbox } = run({ framed: true });
    expect("postMessage" in internals).toBe(false);
    expect(strings(sandbox).filter((s) => s.includes(KEY))).toEqual([]);
  });

  it("adds no own property to the window or the internals", () => {
    const { before, after } = run({ framed: true });
    expect(after.window).toEqual(before.window);
    expect(after.internals).toEqual(before.internals);
  });

  it("sends nothing by either transport", async () => {
    const { fetched, posted, send } = run({ framed: true, fetchFails: true });
    send?.(message);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetched).toEqual([]);
    expect(posted).toEqual([]);
  });

  it("sends nothing when every reachable function is called with a command", async () => {
    for (const fetchFails of [false, true]) {
      const ran = run({ framed: true, fetchFails });
      await callEverything(ran);
      expect(ran.fetched).toEqual([]);
      expect(ran.posted).toEqual([]);
    }
  });
});
