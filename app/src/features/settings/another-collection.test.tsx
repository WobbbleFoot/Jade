/**
 * A change to the UI settings reads the stored ones, then writes all of them with the change. When
 * another collection was opened meanwhile, neither it nor the ones waiting behind it may land there
 * (RECOVERY-SEAMS-r2).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type AppError, commands } from "../../ipc/bindings";
import { nextCollection } from "../../ipc/collection-epoch";
import { installMockIpc } from "../../ipc/mock/install";
import { useSettings } from "./api";

const OTHER: AppError = {
  kind: "Conflict",
  message: "x",
  details: { reason: "anotherCollection" },
};

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

it.each(["refused by the shell", "told to the window"])(
  "%s: no change is written into the other collection",
  async (how) => {
    const configGetJson = vi.fn(commands.configGetJson);
    const configSetJson = vi.fn(commands.configSetJson);
    const api = { ...commands, configGetJson, configSetJson };
    const { result } = renderHook(() => useSettings(api));
    await waitFor(() => {
      expect(result.current.state.state).toBe("ok");
    });
    configGetJson.mockImplementationOnce((key) => {
      if (how === "refused by the shell") return Promise.resolve({ status: "error", error: OTHER });
      nextCollection();
      return commands.configGetJson(key);
    });
    act(() => {
      result.current.setUi({ showTimer: true });
      result.current.setUi({ twoButtonMode: true });
    });
    await waitFor(() => {
      expect(result.current.status).toBe("error");
    });
    expect(configSetJson).not.toHaveBeenCalled();
  },
);

it("writes nothing when the save itself was refused and another change waits", async () => {
  const configSetJson = vi.fn<typeof commands.configSetJson>(() =>
    Promise.resolve({ status: "error", error: OTHER }),
  );
  const { result } = renderHook(() => useSettings({ ...commands, configSetJson }));
  await waitFor(() => {
    expect(result.current.state.state).toBe("ok");
  });
  act(() => {
    result.current.setUi({ showTimer: true });
    result.current.setUi({ twoButtonMode: true });
  });
  await waitFor(() => {
    expect(result.current.status).toBe("error");
  });
  expect(configSetJson).toHaveBeenCalledOnce();
});

it("writes nothing after a read that failed, and goes on with the next change", async () => {
  const configGetJson = vi.fn(commands.configGetJson);
  const configSetJson = vi.fn(commands.configSetJson);
  const api = { ...commands, configGetJson, configSetJson };
  const { result } = renderHook(() => useSettings(api));
  await waitFor(() => {
    expect(result.current.state.state).toBe("ok");
  });
  configGetJson.mockResolvedValueOnce({ status: "error", error: { kind: "Db", message: "x" } });
  act(() => {
    result.current.setUi({ showTimer: true });
    result.current.setUi({ twoButtonMode: true });
  });
  await waitFor(() => {
    expect(result.current.status).toBe("error");
  });
  expect(configSetJson).toHaveBeenCalledOnce();
  expect(configSetJson.mock.calls[0]?.[1]).toMatchObject({ showTimer: false, twoButtonMode: true });
});
