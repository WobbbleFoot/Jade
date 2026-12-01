/**
 * `useAction`: one Deck Options action at a time (USEASYNC-STALE review round 1, findings 2 and 5).
 * Deck Options and the deck description both run their writes through it.
 */
import { act, renderHook } from "@testing-library/react";
import type { AppError } from "../../ipc/bindings";
import { useAction } from "./api";

const ERR: AppError = { kind: "Db", message: "boom" };

describe("useAction", () => {
  it("clears busy and reports an Internal error when the follow-up throws (finding 5)", async () => {
    const h = renderHook(() => useAction<"saving">());
    let out: boolean | undefined;
    await act(async () => {
      out = await h.result.current.run(
        "saving",
        () => Promise.resolve(null),
        () => Promise.reject(new Error("kaput")),
      );
    });
    // The write landed, so the action counts as done; the failure is shown, busy is released.
    expect(out).toBe(true);
    expect(h.result.current.busy).toBeNull();
    expect(h.result.current.error?.kind).toBe("Internal");
    expect(h.result.current.error?.message).toContain("kaput");
  });

  it("refuses a second run while one is busy, with no side effect (finding 2)", async () => {
    const h = renderHook(() => useAction<"saving" | "adding">());
    let release!: () => void;
    const held = new Promise<null>((resolve) => {
      release = () => {
        resolve(null);
      };
    });
    let first!: Promise<boolean>;
    act(() => {
      first = h.result.current.run("saving", () => held);
    });
    const second = vi.fn(() => Promise.resolve(ERR));
    let out: boolean | undefined;
    await act(async () => {
      out = await h.result.current.run("adding", second);
    });
    expect(out).toBe(false);
    expect(second).not.toHaveBeenCalled();
    expect(h.result.current.busy).toBe("saving");
    expect(h.result.current.error).toBeNull();
    await act(async () => {
      release();
      await first;
    });
    expect(h.result.current.busy).toBeNull();
  });

  it("a failed action shows its error, clears busy and skips the follow-up", async () => {
    const h = renderHook(() => useAction<"saving">());
    const after = vi.fn(() => Promise.resolve());
    let out: boolean | undefined;
    await act(async () => {
      out = await h.result.current.run("saving", () => Promise.resolve(ERR), after);
    });
    expect(out).toBe(false);
    expect(after).not.toHaveBeenCalled();
    expect(h.result.current.busy).toBeNull();
    expect(h.result.current.error).toEqual(ERR);
  });

  it("a new action clears the earlier error; a keepError run leaves it (round 2, item 1)", async () => {
    const h = renderHook(() => useAction<"saving" | "reloading">());
    const ok = () => Promise.resolve(null);
    await act(async () => {
      await h.result.current.run("saving", () => Promise.resolve(ERR));
    });
    await act(async () => {
      await h.result.current.run("reloading", ok, undefined, { keepError: true });
    });
    expect(h.result.current.error).toEqual(ERR);
    await act(async () => {
      await h.result.current.run("saving", ok);
    });
    expect(h.result.current.error).toBeNull();
  });
});
