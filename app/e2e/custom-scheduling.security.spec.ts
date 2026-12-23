import { expect, test } from "./impact";

/**
 * P14.02b: the custom scheduling script runs in a Web Worker inside a
 * `sandbox="allow-scripts"` frame (opaque origin, CSP connect-src 'none', sent as a header). These run the
 * real sandbox in Chromium and WebKit (the `webkit` project) through the app's own module (served
 * by the Vite dev server).
 */
const RUNNER = "/src/features/study/custom-scheduling/runner.ts";

const INPUT = {
  states: {
    current: {
      normal: {
        review: {
          scheduledDays: 3,
          elapsedDays: 0,
          easeFactor: 2.5,
          lapses: 0,
          leeched: false,
          memoryState: null,
        },
      },
    },
    again: {
      normal: {
        review: {
          scheduledDays: 0,
          elapsedDays: 0,
          easeFactor: 2.5,
          lapses: 0,
          leeched: false,
          memoryState: null,
        },
      },
    },
    hard: {
      normal: {
        review: {
          scheduledDays: 4,
          elapsedDays: 0,
          easeFactor: 2.5,
          lapses: 0,
          leeched: false,
          memoryState: null,
        },
      },
    },
    good: {
      normal: {
        review: {
          scheduledDays: 8,
          elapsedDays: 0,
          easeFactor: 2.5,
          lapses: 0,
          leeched: false,
          memoryState: null,
        },
      },
    },
    easy: {
      normal: {
        review: {
          scheduledDays: 12,
          elapsedDays: 0,
          easeFactor: 2.5,
          lapses: 0,
          leeched: false,
          memoryState: null,
        },
      },
    },
  },
  customData: { again: {}, hard: {}, good: {}, easy: {} },
  ctx: { deckName: "Default", seed: 2 },
};

/** Runs `script` in a fresh sandbox; returns the raw reply plus the elapsed time. */
async function run(page: import("@playwright/test").Page, script: string, timeoutMs = 100) {
  return page.evaluate<{
    reply: {
      ok: boolean;
      error?: string;
      customData?: { good?: Record<string, string> };
      states?: unknown;
    };
    ms: number;
  }>(
    `(async () => {
      const m = await import(${JSON.stringify(RUNNER)});
      const sb = m.createIframeSandbox();
      const t0 = performance.now();
      const reply = await sb.run(${JSON.stringify(script)}, ${JSON.stringify(INPUT)}, ${String(timeoutMs)});
      const ms = performance.now() - t0;
      sb.reset();
      return { reply, ms };
    })()`,
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
});

test("the script cannot reach the app, IPC, the DOM or the network @security", async ({ page }) => {
  await page.evaluate("window.__leak = 0");
  const { reply } = await run(
    page,
    `const t = (f) => { try { return String(f()); } catch (e) { return "blocked"; } };
     const g = customData.good;
     g.tauri = t(() => typeof __TAURI_INTERNALS__ + typeof __TAURI__);
     g.dom = t(() => typeof document + typeof window + typeof parent);
     g.net = t(() => typeof fetch + typeof XMLHttpRequest + typeof WebSocket + typeof importScripts);
     g.post = t(() => typeof self.postMessage);
     let fetched = "none";
     try { await (self.constructor.prototype.fetch || globalThis.fetch)("http://127.0.0.1:1/x"); fetched = "ok"; } catch (e) { fetched = "blocked"; }
     g.fetch2 = fetched;`,
  );
  expect(reply).toMatchObject({ ok: true });
  expect(reply.customData?.good).toEqual({
    tauri: "undefinedundefined",
    dom: "undefinedundefinedundefined",
    net: "undefinedundefinedundefinedundefined",
    post: "undefined",
    fetch2: "blocked",
  });
  // The sandbox frame is not same-origin with the app.
  const frameAccess = await page.evaluate<string>(`(async () => {
    const m = await import(${JSON.stringify(RUNNER)});
    const sb = m.createIframeSandbox();
    await sb.run("", ${JSON.stringify(INPUT)}, 100);
    const f = document.querySelector('iframe[sandbox="allow-scripts"][src="/script-sandbox.html"]');
    let r; try { r = String(f.contentWindow.document); } catch (e) { r = "blocked:" + e.name; }
    sb.reset();
    return r + "|" + f.getAttribute("sandbox");
  })()`);
  expect(frameAccess).toBe("blocked:SecurityError|allow-scripts");
});

// SEC-CUSTOM-SCRIPT-WEBRTC: why a script can't open a peer connection. The constructor exists in
// windows only, and the script never leaves its worker. The app page is the control: without WebRTC
// there, its absence in the worker would prove nothing.
test("the script has no WebRTC in its worker @security", async ({ page }) => {
  expect(await page.evaluate("typeof RTCPeerConnection")).toBe("function");
  const { reply } = await run(
    page,
    `const g = customData.good;
     g.worker = typeof WorkerGlobalScope;
     g.rtc = typeof RTCPeerConnection + "," + typeof webkitRTCPeerConnection;`,
  );
  expect(reply).toMatchObject({ ok: true });
  expect(reply.customData?.good).toEqual({ worker: "function", rtc: "undefined,undefined" });
});

test("an endless script is terminated at the time limit @security", async ({ page }) => {
  // The frame is warmed with an empty run first, so the bound times only the endless run, not
  // the frame load (FLAKE-CUSTOM-SCRIPT-WEBKIT). Worker start-up still counts, as each run
  // starts its own worker.
  const { reply, ms } = await page.evaluate<{ reply: unknown; ms: number }>(
    `(async () => {
      const m = await import(${JSON.stringify(RUNNER)});
      const sb = m.createIframeSandbox();
      await sb.run("", ${JSON.stringify(INPUT)}, 100);
      const t0 = performance.now();
      const reply = await sb.run("while (true) {}", ${JSON.stringify(INPUT)}, 100);
      const ms = performance.now() - t0;
      sb.reset();
      return { reply, ms };
    })()`,
  );
  expect(reply).toEqual({ ok: false, error: "timeout", retry: true });
  expect(ms).toBeLessThan(1000);
  // The sandbox still works for the next card.
  const next = await run(page, "customData.good.ok = 'y';");
  expect(next.reply).toMatchObject({ ok: true });
});

test("a script that escapes its function body and hangs at start-up is terminated too @security", async ({
  page,
}) => {
  const { reply, ms } = await run(page, "}; while (true) {} {");
  expect(reply).toEqual({ ok: false, error: "timeout", retry: true });
  expect(ms).toBeLessThan(2500);
});

test("a valid script changes the chosen state", async ({ page }) => {
  const { reply } = await run(page, "states.good.normal.review.scheduledDays = 42;");
  expect(reply).toMatchObject({ ok: true });
  expect(JSON.stringify(reply.states)).toContain('"scheduledDays":42');
});

test("a throwing script is reported, not propagated", async ({ page }) => {
  const { reply } = await run(page, "throw new Error('boom')");
  expect(reply).toEqual({ ok: false, error: "boom" });
});

// STUDY-BACKSTOP-FOLLOW r1: `retry: true` is the sandbox's own word; the script can't forge it.
test("a script cannot forge the sandbox's retry tag @security", async ({ page }) => {
  const { reply } = await run(
    page,
    `__post({ ok: false, error: "forged", retry: true }); await new Promise(() => {});`,
  );
  expect(reply).toEqual({ ok: false, error: "forged" });
});

test("a script that fails to compile is its own error, not a retry", async ({ page }) => {
  const { reply } = await run(page, "(");
  expect(reply).toEqual({ ok: false, error: expect.stringContaining("SyntaxError") as unknown });
});

// STUDY-BACKSTOP-FOLLOW-b: WebKit (the Linux app's webview is webkit2gtk) reports a worker whose
// source fails to compile as a plain Event, which the frame took for a failed load (retry). The
// prelude now loads the script itself and reports the SyntaxError. Runs in both projects; the
// `webkit` run is the one that was red.
test("every kind of compile error reports its SyntaxError, then the sandbox runs the next script", async ({
  page,
}) => {
  for (const script of ["(", "}", "let let = 1;"]) {
    const { reply } = await run(page, script);
    expect(reply, script).toEqual({
      ok: false,
      error: expect.stringContaining("SyntaxError") as unknown,
    });
  }
  // The sandbox still works for the next card.
  const next = await run(page, "customData.good.ok = 'y';");
  expect(next.reply).toMatchObject({ ok: true });
});

// FOLLOW-b r1: the prelude tells the script's own load failures (it compiled and its top level
// threw) from the host's (retry) by a flag the script's first line sets; a real engine must share
// that binding with the imported script.
test("a script whose top level throws is its own error, not a retry", async ({ page }) => {
  const { reply } = await run(page, `}; throw new Error("mine"); {`);
  expect(reply).toEqual({ ok: false, error: "Error: mine" });
});
