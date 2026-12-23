/**
 * FRESH-SCREENS b: an edit waiting when another collection opens belongs to the closed one. It is
 * dropped, not written over a note of the same id in the new collection (a restored backup).
 */
import { act, renderHook } from "@testing-library/react";
import { applyProfileSwitch, createQueryClient } from "../../ipc/queries";
import { AUTOSAVE_DELAY_MS, type SaveNowResult, useAutosave } from "./useAutosave";

const saved = () => vi.fn<(v: string) => Promise<SaveNowResult>>(() => Promise.resolve("saved"));
const switchProfile = () => {
  applyProfileSwitch(createQueryClient());
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useAutosave across a profile switch", () => {
  it("still saves a waiting edit when the editor just unmounts", async () => {
    const save = saved();
    const { result, unmount } = renderHook(() => useAutosave(save));
    result.current.schedule("typed");
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS));
    expect(save).toHaveBeenCalledExactlyOnceWith("typed");
  });

  it("drops a waiting edit when the collection was replaced", async () => {
    const save = saved();
    const { result, unmount } = renderHook(() => useAutosave(save));
    result.current.schedule("typed");
    switchProfile();
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS));
    expect(save).not.toHaveBeenCalled();
  });

  it("drops the edit queued behind a save under way when the collection was replaced", async () => {
    let land: (r: SaveNowResult) => void = () => undefined;
    const save = saved().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = resolve;
        }),
    );
    const { result } = renderHook(() => useAutosave(save));
    result.current.schedule("one");
    const first = result.current.saveNow();
    result.current.schedule("two");
    const second = result.current.saveNow();
    switchProfile();
    land("saved");
    await act(() => Promise.all([first, second]));
    expect(save).toHaveBeenCalledExactlyOnceWith("one");
  });
});
