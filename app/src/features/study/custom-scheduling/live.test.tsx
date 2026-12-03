// CUSTOM-SCRIPT-LIVE: the study screen hears about config changes (an `op_changes {config}`
// broadcast becomes an invalidation of ["config"]) through the query cache.
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../../ipc/queries";
import { useConfigChanged } from "./live";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

function mount(onChange: (() => void) | null) {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = renderHook(
    ({ cb }) => {
      useConfigChanged(cb);
    },
    {
      wrapper,
      initialProps: { cb: onChange },
    },
  );
  return { client, ...view };
}

describe("useConfigChanged (CUSTOM-SCRIPT-LIVE)", () => {
  it("calls back on every config invalidation, not on mount", async () => {
    const onChange = vi.fn();
    const { client } = mount(onChange);
    await flush();
    expect(onChange).not.toHaveBeenCalled();
    await act(() => client.invalidateQueries({ queryKey: ["config"] }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledOnce();
    });
    await act(() => client.invalidateQueries({ queryKey: ["config"] }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(2);
    });
  });

  it("ignores invalidations of other namespaces", async () => {
    const onChange = vi.fn();
    const { client } = mount(onChange);
    await flush();
    await act(() => client.invalidateQueries({ queryKey: ["study"] }));
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses the newest callback without resubscribing", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const { client, rerender } = mount(first);
    await flush();
    rerender({ cb: second });
    await act(() => client.invalidateQueries({ queryKey: ["config"] }));
    await waitFor(() => {
      expect(second).toHaveBeenCalledOnce();
    });
    expect(first).not.toHaveBeenCalled();
  });

  it("stops listening on unmount", async () => {
    const onChange = vi.fn();
    const { client, unmount } = mount(onChange);
    await flush();
    unmount();
    await act(() => client.invalidateQueries({ queryKey: ["config"] }));
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a remount with the signal already cached does not fire", async () => {
    const onChange = vi.fn();
    const { client, unmount } = mount(onChange);
    await flush();
    unmount();
    const again = vi.fn();
    renderHook(
      () => {
        useConfigChanged(again);
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await flush();
    expect(again).not.toHaveBeenCalled();
  });

  // STUDY-BACKSTOP-FOLLOW: a config change while no study screen was open left the signal
  // invalidated; mounting must not refetch it and report a change (the mount reads the script).
  it("a remount after an invalidation made while unmounted does not fire, later ones do", async () => {
    const { client, unmount } = mount(vi.fn());
    await flush();
    unmount();
    await act(() => client.invalidateQueries({ queryKey: ["config"] }));
    const again = vi.fn();
    renderHook(
      () => {
        useConfigChanged(again);
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await flush();
    expect(again).not.toHaveBeenCalled();
    await act(() => client.invalidateQueries({ queryKey: ["config"] }));
    await waitFor(() => {
      expect(again).toHaveBeenCalledOnce();
    });
  });

  it("does nothing without a query client (tests, gallery) or without a callback", async () => {
    const onChange = vi.fn();
    expect(() =>
      renderHook(() => {
        useConfigChanged(onChange);
      }),
    ).not.toThrow();
    const { client } = mount(null);
    await act(() => client.invalidateQueries({ queryKey: ["config"] }));
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });
});
