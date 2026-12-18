import { registerBeforeUndo, runBeforeUndo } from "./before-undo";

describe("before-undo registry", () => {
  it("awaits every registered fn in order, and unregisters", async () => {
    const log: string[] = [];
    const slow = registerBeforeUndo(async () => {
      await new Promise((r) => setTimeout(r, 5));
      log.push("first");
    });
    const fast = registerBeforeUndo(() => {
      log.push("second");
      return Promise.resolve();
    });
    await runBeforeUndo();
    expect(log).toEqual(["first", "second"]);
    slow();
    await runBeforeUndo();
    expect(log).toEqual(["first", "second", "second"]);
    fast();
    await runBeforeUndo();
    expect(log).toHaveLength(3);
  });

  it("lets an error through", async () => {
    const stop = registerBeforeUndo(() => Promise.reject(new Error("unsaved")));
    await expect(runBeforeUndo()).rejects.toThrow("unsaved");
    stop();
    await expect(runBeforeUndo()).resolves.toBeUndefined();
  });
});
