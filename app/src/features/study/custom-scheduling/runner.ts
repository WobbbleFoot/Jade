/**
 * Runs the user's custom scheduling script (config `cardStateCustomizer`, P14.02b) for a card
 * and returns the adjusted states, or `null` to keep the core's original states.
 *
 * Contract (as in the reference reviewer, ts/reviewer/answering.ts `mutateNextCardStates`):
 * the script body receives `states` as the reference's protobuf-es JSON with default values
 * (`current/again/hard/good/easy`, e.g. `states.good.normal.review.scheduledDays`; adapter in
 * `proto-json.ts`), `customData` (one plain object per
 * button, each starting from the card's stored `cd`) and `ctx` (`{ deckName, seed, decay?, desiredRetention? }`). It edits
 * them in place. The chosen button's state and packed `customData` are then sent through the
 * normal `scheduler_answer_card`, which validates both.
 *
 * On timeout, a throw or a bad shape we log a warning and fall back. The script never blocks
 * answering: it runs while the card is being prepared, and an answer given before it finishes
 * uses the original states.
 */
import type { QueuedCard, Rating, SchedulingStates } from "../../../ipc/bindings";
import { scriptSandboxUrl } from "../../../platform/protocols";
import { fromProtoJson, toProtoJson } from "./proto-json";
import { WORKER_BOOT_TIMEOUT_MS } from "./sandbox-source";
import {
  type CustomDataStates,
  type PackedCustomData,
  packCustomData,
  unpackCustomData,
  validateStates,
} from "./validate";

export interface SchedulingContext {
  deckName: string;
  /** Per-card seed, the same value the core uses for fuzz (card id + reps). */
  seed: number;
  /** FSRS decay (proto `optional float`): present only for FSRS cards. */
  decay?: number;
  /** Desired retention (proto `optional float`): present only for FSRS cards. */
  desiredRetention?: number;
}

/**
 * The reference's `SchedulingContext`. FSRS fields come from the card's `cards.data` (`decay`,
 * `dr`), which the core only writes while FSRS is on; unset → omitted, as in proto JSON.
 */
export function schedulingContext(queued: QueuedCard, deckName: string): SchedulingContext {
  const { decay, dr } = queued.card.data;
  return {
    deckName,
    seed: cardSeed(queued),
    ...(typeof decay === "number" ? { decay } : {}),
    ...(typeof dr === "number" ? { desiredRetention: dr } : {}),
  };
}

export interface ScriptInput {
  /** Proto JSON (`toProtoJson`), exactly what the reference hands its scripts. */
  states: Record<string, unknown>;
  customData: CustomDataStates;
  ctx: SchedulingContext;
}

export type SandboxReply =
  | { ok: true; states: unknown; customData: unknown }
  /** `retry`: the sandbox failed (timeout, reset, worker start-up), not the script. */
  | { ok: false; error: string; retry?: true };

/** Something that runs a script in isolation (the iframe + worker in the app, fakes in tests). */
export interface ScriptSandbox {
  run(script: string, input: ScriptInput, timeoutMs: number): Promise<SandboxReply>;
  /** Tears the sandbox down (kills any running worker); the next `run` recreates it. */
  reset(): void;
  /**
   * Resolves once the sandbox can take a run (the frame loaded), creating it if needed; rejects
   * if it is reset first. Optional: a sandbox without it is ready at once (test fakes).
   */
  ready?(): Promise<void>;
}

export interface CustomizedStates {
  states: SchedulingStates;
  customData: PackedCustomData;
}

/** Time the script may run (P14.02 design: about 100 ms). */
export const SCRIPT_TIMEOUT_MS = 100;
/**
 * Extra time the host waits, from sending the run, before tearing the whole frame down: covers
 * worker start-up (the frame's own limit only counts script time) plus scheduling slack. The
 * frame load is not in it: that has its own cap, `FRAME_LOAD_TIMEOUT_MS`
 * (CUSTOM-SCRIPT-WATCHDOG-BOOT).
 */
const WATCHDOG_GRACE_MS = WORKER_BOOT_TIMEOUT_MS + 500;
/**
 * How long the host waits for the frame to load before resetting it (CUSTOM-SCRIPT-WATCHDOG-BOOT).
 * No user script is in the frame yet (it is only sent by `run`), so this waits on our own static
 * document. The same 5 s as the card frame's load cap; the worst load seen is about 730 ms.
 */
export const FRAME_LOAD_TIMEOUT_MS = 5000;

export function cardSeed(queued: QueuedCard): number {
  return queued.card.id + queued.card.reps;
}

export interface CustomSchedulerOptions {
  timeoutMs?: number;
  warn?: (message: string) => void;
  /** Host-side watchdog timer (tests). */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class CustomScheduler {
  private readonly timeoutMs: number;
  private readonly warn: (message: string) => void;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  /**
   * A run worth retrying (a run or start-up timeout, a reset, a sandbox failure) warns once per
   * script text: it can repeat on every showing. So after the first, later run timeouts and resets
   * of the same script are silent too; a new script text gets a new scheduler and warns again.
   */
  private warnedRetry = false;

  constructor(
    private readonly script: string,
    private readonly sandbox: ScriptSandbox,
    options: CustomSchedulerOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? SCRIPT_TIMEOUT_MS;
    this.warn =
      options.warn ??
      ((m) => {
        console.warn(m);
      });
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer =
      options.clearTimer ??
      ((h) => {
        clearTimeout(h as ReturnType<typeof setTimeout>);
      });
  }

  /** `null`: keep the original states (no script, or it failed; a warning was logged). */
  customize(queued: QueuedCard, deckName: string): Promise<CustomizedStates | null> {
    return this.attempt(queued, deckName).catch(() => null);
  }

  /**
   * CUSTOM-SCRIPT-RECONCILE: like `customize`, but rejects when the run is tagged `retry` (it timed
   * out, the sandbox was reset or failed itself; a later run may succeed). A throw, a compile error
   * or bad output still resolves `null`: the same states would fail the same way again.
   */
  async attempt(queued: QueuedCard, deckName: string): Promise<CustomizedStates | null> {
    if (this.script.trim() === "") return null;
    const input: ScriptInput = {
      states: toProtoJson(queued.states, queued.card.data.cd),
      customData: unpackCustomData(queued.card.data.cd),
      ctx: schedulingContext(queued, deckName),
    };
    const cardId = String(queued.card.id);
    const frameError = await this.waitForFrame();
    if (frameError !== null) {
      // The frame never loaded (or was reset meanwhile): the same retry path as a run timeout.
      if (!this.warnedRetry)
        this.warn(
          `Custom scheduling script failed for card ${cardId} (${frameError} during frame load); using the original states.`,
        );
      this.warnedRetry = true;
      throw new Error(frameError);
    }
    let handle: unknown;
    const watchdog = new Promise<SandboxReply>((resolve) => {
      handle = this.setTimer(() => {
        // The frame didn't answer: tear it down, which also kills its worker.
        this.sandbox.reset();
        resolve({ ok: false, error: "timeout", retry: true });
      }, this.timeoutMs + WATCHDOG_GRACE_MS);
    });
    let reply: SandboxReply;
    try {
      reply = await Promise.race([this.sandbox.run(this.script, input, this.timeoutMs), watchdog]);
    } catch (error) {
      // The host's sandbox failed, not the script: worth another run.
      reply = { ok: false, error: String(error), retry: true };
    } finally {
      this.clearTimer(handle);
    }
    if (!reply.ok) {
      if (!reply.retry || !this.warnedRetry)
        this.warn(
          `Custom scheduling script failed for card ${cardId} (${reply.error}); using the original states.`,
        );
      if (reply.retry) {
        this.warnedRetry = true;
        throw new Error(reply.error);
      }
      return null;
    }
    const states = validateStates(fromProtoJson(reply.states, queued.states), queued.states);
    const customData = packCustomData(reply.customData);
    if (!states || !customData) {
      this.warn(
        `Custom scheduling script returned ${states ? "invalid customData" : "invalid states"} for card ${cardId}; using the original states.`,
      );
      return null;
    }
    return { states, customData };
  }

  /**
   * Waits for the sandbox to load, capped at `FRAME_LOAD_TIMEOUT_MS` (then it is reset). `null`:
   * ready, arm the run watchdog; otherwise the retry error (`timeout`, or `reset` when it was
   * reset meanwhile).
   */
  private async waitForFrame(): Promise<"timeout" | "reset" | null> {
    if (!this.sandbox.ready) return null;
    let handle: unknown;
    const cap = new Promise<"timeout">((resolve) => {
      handle = this.setTimer(() => {
        resolve("timeout");
        this.sandbox.reset();
      }, FRAME_LOAD_TIMEOUT_MS);
    });
    try {
      return await Promise.race([this.sandbox.ready().then(() => null), cap]);
    } catch {
      return "reset";
    } finally {
      this.clearTimer(handle);
    }
  }
}

/** The answer fields for `rating`, given the (optional) customised states. */
export function chosenAnswer(
  states: SchedulingStates,
  custom: CustomizedStates | null | undefined,
  rating: Rating,
): { newState: SchedulingStates[Rating]; customData: string | null } {
  if (!custom) return { newState: states[rating], customData: null };
  return { newState: custom.states[rating], customData: custom.customData[rating] };
}

// ───────────────────────────── iframe sandbox ─────────────────────────────

type Pending = (reply: SandboxReply) => void;

/** The app's sandbox: one hidden `sandbox="allow-scripts"` iframe, a fresh worker per run. */
export function createIframeSandbox(doc: Document = document): ScriptSandbox {
  let frame: HTMLIFrameElement | null = null;
  let ready: Promise<void> | null = null;
  /** Rejects the current `ready` (a reset before the frame loaded); a no-op once it resolved. */
  let abortReady: (() => void) | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const onMessage = (event: MessageEvent) => {
    if (!frame?.contentWindow || event.source !== frame.contentWindow) return;
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    const msg = data as Partial<Record<"type" | "id" | "reply", unknown>>;
    if (msg.type !== "jade-sched-result" || typeof msg.id !== "number") return;
    const resolve = pending.get(msg.id);
    if (!resolve) return;
    pending.delete(msg.id);
    const reply = msg.reply as Partial<
      Record<"ok" | "states" | "customData" | "error" | "retry", unknown>
    > | null;
    if (reply?.ok === true) {
      resolve({ ok: true, states: reply.states, customData: reply.customData });
      return;
    }
    const error = typeof reply?.error === "string" ? reply.error : "bad reply";
    resolve(reply?.retry === true ? { ok: false, error, retry: true } : { ok: false, error });
  };

  const ensure = (): { frame: HTMLIFrameElement; ready: Promise<void> } => {
    if (frame && ready) return { frame, ready };
    const f = doc.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    f.title = "";
    f.hidden = true;
    // Not srcdoc: that inherits the app's CSP, which refuses the page's script (SCRIPT-SANDBOX-CSP).
    f.src = scriptSandboxUrl();
    const view = doc.defaultView;
    const r = new Promise<void>((resolve, reject) => {
      const onReady = (event: MessageEvent) => {
        const data: unknown = event.data;
        if (
          event.source === f.contentWindow &&
          typeof data === "object" &&
          data !== null &&
          (data as { type?: unknown }).type === "jade-sched-ready"
        ) {
          view?.removeEventListener("message", onReady);
          resolve();
        }
      };
      view?.addEventListener("message", onReady);
      abortReady = () => {
        view?.removeEventListener("message", onReady);
        reject(new Error("reset"));
      };
    });
    // Every waiter handles the rejection; this only keeps a reset with no waiter quiet.
    r.catch(() => undefined);
    view?.addEventListener("message", onMessage);
    doc.body.appendChild(f);
    frame = f;
    ready = r;
    return { frame: f, ready: r };
  };

  return {
    async run(script, input, timeoutMs) {
      const { frame: f, ready: r } = ensure();
      try {
        await r;
      } catch {
        return { ok: false, error: "reset", retry: true };
      }
      const id = nextId++;
      return new Promise<SandboxReply>((resolve) => {
        pending.set(id, resolve);
        try {
          f.contentWindow?.postMessage(
            { type: "jade-sched-run", id, script, input, timeoutMs },
            "*",
          );
        } catch (error) {
          // Input that fails to clone (DataCloneError) fails the same way every time for these
          // states: the card's own failure, not a retry. Any other throw is the host's: retry.
          pending.delete(id);
          const unclonable = error instanceof DOMException && error.name === "DataCloneError";
          resolve(
            unclonable
              ? { ok: false, error: String(error) }
              : { ok: false, error: String(error), retry: true },
          );
        }
      });
    },
    ready() {
      return ensure().ready;
    },
    reset() {
      abortReady?.();
      abortReady = null;
      doc.defaultView?.removeEventListener("message", onMessage);
      frame?.remove();
      frame = null;
      ready = null;
      for (const resolve of pending.values()) resolve({ ok: false, error: "reset", retry: true });
      pending.clear();
    },
  };
}
