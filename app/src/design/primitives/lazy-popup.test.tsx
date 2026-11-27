/**
 * Lazy popups (SIZE-2): the stand-in trigger, the swap to the real component once its chunk has
 * loaded, and what the swap must preserve (focus, an interaction that came first).
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { type LazyModule, lazyModule, useLazyModule, useLazyTrigger } from "./lazy-popup";

interface Impl {
  Real: (props: {
    marker: Record<string, string>;
    open: boolean;
    children: ReactNode;
  }) => ReactNode;
}

function Real({
  marker,
  open,
  children,
}: {
  marker: Record<string, string>;
  open: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <div {...marker} data-testid="real">
        {children}
      </div>
      {open && <div role="menu">popup</div>}
    </>
  );
}

/** A module whose load the test resolves (or rejects) by hand. */
function controlled() {
  let resolve: (impl: Impl) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const loads: number[] = [];
  const module = lazyModule<Impl>(() => {
    loads.push(1);
    return new Promise<Impl>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  });
  return {
    module,
    loads,
    arrive: async () => {
      await act(async () => {
        resolve({ Real });
        await Promise.resolve();
      });
    },
    fail: async () => {
      await act(async () => {
        reject(new Error("offline"));
        await Promise.resolve();
      });
    },
  };
}

function Gate({ module }: { module: LazyModule<Impl> }) {
  const { impl, marker, force, forced } = useLazyTrigger(module);
  const content = (
    <>
      <button type="button">first</button>
      <button type="button" onClick={force}>
        second
      </button>
    </>
  );
  if (impl) {
    return (
      <impl.Real marker={marker} open={forced}>
        {content}
      </impl.Real>
    );
  }
  return (
    <div {...marker} data-testid="stand-in">
      {content}
    </div>
  );
}

describe("lazyModule", () => {
  it("loads once and tells subscribers", async () => {
    const { module, loads, arrive } = controlled();
    const onLoad = vi.fn();
    module.subscribe(onLoad);
    expect(module.get()).toBeNull();
    void module.load();
    void module.load();
    await arrive();
    expect(loads).toHaveLength(1);
    expect(module.get()).toEqual({ Real });
    expect(onLoad).toHaveBeenCalledTimes(1);
  });

  it("a failed load can be tried again", async () => {
    const { module, loads, fail, arrive } = controlled();
    const first = module.load();
    first.catch(() => undefined);
    await fail();
    await expect(first).rejects.toThrow("offline");
    expect(module.get()).toBeNull();
    void module.load();
    await arrive();
    expect(loads).toHaveLength(2);
    expect(module.get()).not.toBeNull();
  });
});

describe("useLazyTrigger", () => {
  it("renders the stand-in, then the real component once the chunk has loaded", async () => {
    const { module, arrive } = controlled();
    render(<Gate module={module} />);
    expect(screen.getByTestId("stand-in")).toBeInTheDocument();
    void module.load();
    await arrive();
    expect(screen.getByTestId("real")).toBeInTheDocument();
    expect(screen.queryByTestId("stand-in")).not.toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("starts loading by itself once the window has been quiet for a moment", async () => {
    const { module, loads } = controlled();
    render(<Gate module={module} />);
    expect(loads).toHaveLength(0);
    // Not straight after the first paint: that is when the first screen is still loading.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(loads).toHaveLength(0);
    await vi.waitFor(
      () => {
        expect(loads).toHaveLength(1);
      },
      { timeout: 5000 },
    );
  });

  it("starts loading at the user's first pointer movement or key press", () => {
    const { module, loads } = controlled();
    render(<Gate module={module} />);
    expect(loads).toHaveLength(0);
    fireEvent.pointerMove(document.body);
    expect(loads).toHaveLength(1);
  });

  it("mounted after the chunk loaded: the real component from the start", async () => {
    const { module, arrive } = controlled();
    void module.load();
    await arrive();
    render(<Gate module={module} />);
    expect(screen.getByTestId("real")).toBeInTheDocument();
  });

  it("keeps focus on the same control across the swap", async () => {
    const { module, arrive } = controlled();
    render(<Gate module={module} />);
    const before = screen.getByRole("button", { name: "first" });
    before.focus();
    void module.load();
    await arrive();
    const after = screen.getByRole("button", { name: "first" });
    expect(after).not.toBe(before);
    expect(after).toHaveFocus();
  });

  it("leaves focus alone when it was elsewhere", async () => {
    const { module, arrive } = controlled();
    render(
      <>
        <input aria-label="elsewhere" />
        <Gate module={module} />
      </>,
    );
    screen.getByLabelText("elsewhere").focus();
    void module.load();
    await arrive();
    expect(screen.getByLabelText("elsewhere")).toHaveFocus();
  });

  it("does not swap between the press and the release of a click", async () => {
    const { module, arrive } = controlled();
    render(<Gate module={module} />);
    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "first" });
    await user.pointer({ keys: "[MouseLeft>]", target: button });
    void module.load();
    await arrive();
    // Still the stand-in while the button is held.
    expect(screen.getByTestId("stand-in")).toBeInTheDocument();
    await user.pointer({ keys: "[/MouseLeft]", target: button });
    await screen.findByTestId("real");
  });

  it("an early interaction loads the chunk at once and is honoured when it arrives", async () => {
    const { module, loads, arrive } = controlled();
    render(<Gate module={module} />);
    await userEvent.click(screen.getByRole("button", { name: "second" }));
    expect(loads).toHaveLength(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await arrive();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    // The clicked control still has focus (it was rebuilt under it).
    expect(screen.getByRole("button", { name: "second" })).toHaveFocus();
  });
});

describe("useLazyModule", () => {
  function Probe({ module }: { module: LazyModule<Impl> }) {
    return <output>{useLazyModule(module) ? "loaded" : "pending"}</output>;
  }

  it("is null until the module has loaded, and loads it when the window is quiet", async () => {
    const { module, loads, arrive } = controlled();
    render(<Probe module={module} />);
    expect(screen.getByRole("status")).toHaveTextContent("pending");
    await vi.waitFor(
      () => {
        expect(loads).toHaveLength(1);
      },
      { timeout: 5000 },
    );
    await arrive();
    expect(screen.getByRole("status")).toHaveTextContent("loaded");
  });
});
