import { registerBeforeUndo, runBeforeUndo } from "./before-undo";

describe("before-undo registry (UNDO-MENU-GLOBAL)", () => {
  it("runs the registered hooks in order, each awaited before the next", async () => {
    const calls: string[] = [];
    let release: () => void = () => undefined;
    const slow = registerBeforeUndo(
      () =>
        new Promise<void>((resolve) => {
          calls.push("slow:start");
          release = () => {
            calls.push("slow:end");
            resolve();
          };
        }),
    );
    const fast = registerBeforeUndo(() => {
      calls.push("fast");
      return Promise.resolve();
    });
    const run = runBeforeUndo();
    await Promise.resolve();
    expect(calls).toEqual(["slow:start"]);
    release();
    await run;
    expect(calls).toEqual(["slow:start", "slow:end", "fast"]);
    slow();
    fast();
  });

  it("stops running a hook once unregistered", async () => {
    const fn = vi.fn(() => Promise.resolve());
    const off = registerBeforeUndo(fn);
    off();
    await runBeforeUndo();
    expect(fn).not.toHaveBeenCalled();
  });

  it("propagates a hook's failure", async () => {
    const off = registerBeforeUndo(() => Promise.reject(new Error("save failed")));
    await expect(runBeforeUndo()).rejects.toThrow("save failed");
    off();
  });
});
