// Reviewer II (P11.05): actions via shortcuts, the ••• menu and frame keys; undo toast; timer.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import type { OpOutput } from "../../ipc/bindings";
import { createCommandBus } from "../../platform";
import type { ReviewerActionsApi } from "./actions";
import { Reviewer } from "./Reviewer";
import { CardTimer } from "./ReviewerActions";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

const out = <T,>(output: T, op: OpOutput<T>["op"] = "bury") =>
  Promise.resolve({
    status: "ok" as const,
    data: { output, op, changes: {} as OpOutput<T>["changes"] },
  });

function fakeActions() {
  const calls: string[] = [];
  const api: ReviewerActionsApi = {
    schedulerBuryOrSuspend: (ids, mode) => {
      calls.push(`bury:${mode}:${ids.join()}`);
      return out(ids.length);
    },
    schedulerBuryNotes: (ids) => {
      calls.push(`buryNotes:${ids.join()}`);
      return out(ids.length);
    },
    schedulerSetFlag: (ids, flag) => {
      calls.push(`flag:${flag}:${ids.join()}`);
      return out(ids.length, "setFlag");
    },
    browserToggleMark: (ids) => {
      calls.push(`mark:${ids.join()}`);
      return out(ids.length, "toggleMark");
    },
    notesGet: () => Promise.resolve({ status: "ok", data: null }),
    notesCardIds: (id) => Promise.resolve({ status: "ok", data: [id] }),
    notesRemove: (ids) => {
      calls.push(`remove:${ids.join()}`);
      return out(ids.length, "removeNotes");
    },
    collectionUndo: () => {
      calls.push("undo");
      return out(null, "bury");
    },
    collectionRedo: () => {
      calls.push("redo");
      return out(null, "bury");
    },
  };
  return { api, calls };
}

async function mount(props: Partial<Parameters<typeof Reviewer>[0]> = {}) {
  const f = fakeApi(3);
  const a = fakeActions();
  const session = new StudySession(f.api);
  const bus = createCommandBus();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <Reviewer session={session} deckName="Spanish" actionsApi={a.api} {...props} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  await act(() => session.start());
  return { ...f, ...a, session, bus, user: userEvent.setup() };
}

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
});

describe("Reviewer actions", () => {
  it("bus actions run the backend command, reload and offer Undo", async () => {
    const t = await mount();
    const start = vi.spyOn(t.session, "start");
    act(() => {
      t.bus.dispatch("buryCard", "keyboard");
    });
    await waitFor(() => {
      expect(t.calls).toEqual(["bury:buryUser:1"]);
    });
    expect(start).toHaveBeenCalled();
    const undo = (await screen.findAllByRole("button", { name: "Undo" }))[0];
    expect(screen.getAllByText("Card buried until tomorrow").length).toBeGreaterThan(0);
    if (!undo) throw new Error("no undo");
    await t.user.click(undo);
    await waitFor(() => {
      expect(t.calls).toContain("undo");
    });
    expect((await screen.findAllByText("Undid Bury")).length).toBeGreaterThan(0);
  });

  it("covers flag, mark, bury/suspend note and delete", async () => {
    const t = await mount();
    for (const action of [
      "flagRed",
      "toggleMark",
      "buryNote",
      "suspendNote",
      "deleteNote",
    ] as const) {
      act(() => {
        t.bus.dispatch(action, "keyboard");
      });
      await waitFor(() => {
        expect(t.calls.length).toBeGreaterThan(0);
      });
      await act(() => t.session.start());
    }
    expect(t.calls).toEqual(["flag:red:1", "mark:1", "buryNotes:1", "bury:suspend:1", "remove:1"]);
  });

  it("Z undoes from the window (reviewer alias)", async () => {
    const t = await mount();
    await t.user.keyboard("z");
    await waitFor(() => {
      expect(t.calls).toEqual(["undo"]);
    });
  });

  it("keys pressed inside the card frame run actions", async () => {
    const t = await mount();
    const frame = document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe');
    const win = frame?.contentWindow;
    if (!win) throw new Error("no frame");
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: win,
          data: {
            v: 1,
            type: "key",
            key: "-",
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            repeat: false,
          },
        }),
      );
    });
    await waitFor(() => {
      expect(t.calls).toEqual(["bury:buryUser:1"]);
    });
  });

  it("forged frame keys cannot undo, redo or delete (A-P11.04)", async () => {
    const t = await mount();
    const win = document.querySelector<HTMLIFrameElement>(
      '[data-slot-role="active"] iframe',
    )?.contentWindow;
    if (!win) throw new Error("no frame");
    const send = (key: string, ctrlKey = false) => {
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: win,
            data: {
              v: 1,
              type: "key",
              key,
              ctrlKey,
              metaKey: false,
              altKey: false,
              shiftKey: false,
              repeat: false,
            },
          }),
        );
      });
    };
    send("z");
    send("Backspace", true);
    send("z", true);
    await new Promise((r) => setTimeout(r, 50));
    expect(t.calls).toEqual([]);
  });

  it("the ••• menu lists actions with shortcuts and runs them", async () => {
    const onCardInfo = vi.fn();
    const t = await mount({ onCardInfo });
    await t.user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("menu", { name: "More actions" });
    expect(within(menu).getByRole("menuitem", { name: /Suspend Card/ })).toBeInTheDocument();
    await t.user.click(within(menu).getByRole("menuitem", { name: /Card Info/ }));
    expect(onCardInfo).toHaveBeenCalledWith(1);
  });

  it("edit and options go to the host", async () => {
    const onEditNote = vi.fn();
    const onDeckOptions = vi.fn();
    const t = await mount({ onEditNote, onDeckOptions });
    act(() => {
      t.bus.dispatch("editNote", "keyboard");
      t.bus.dispatch("openDeckOptions", "keyboard");
    });
    expect(onEditNote).toHaveBeenCalledWith(1);
    expect(onDeckOptions).toHaveBeenCalled();
  });

  it("reports a failed action without reloading", async () => {
    const failing = { ...fakeActions().api };
    failing.schedulerBuryOrSuspend = () =>
      Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } });
    const f2 = await mount({ actionsApi: failing });
    act(() => {
      f2.bus.dispatch("suspendCard", "keyboard");
    });
    expect((await screen.findAllByText(/didn’t work/)).length).toBeGreaterThan(0);
  });
});

describe("CardTimer", () => {
  it("counts per card and restarts on the next one", () => {
    vi.useFakeTimers();
    let now = 0;
    const clock = () => now;
    const { rerender } = renderThemed(<CardTimer seq={1} now={clock} />);
    now = 65_000;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    vi.useRealTimers();
    expect(screen.getByRole("timer")).toHaveTextContent("1:05");
    rerender(<CardTimer seq={2} now={clock} />);
    expect(screen.getByRole("timer")).toHaveTextContent("0:00");
  });
});

describe("Record own voice (WIRE-VOICE)", () => {
  it("recordVoice opens the compare dialog; Play Card Audio replays; nothing stored", async () => {
    class FakeRecorder {
      static isTypeSupported = () => true;
      state = "inactive";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob([new Uint8Array([1])]) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () =>
          Promise.resolve({ getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream),
      },
    });
    URL.createObjectURL = vi.fn(() => "blob:rec");
    URL.revokeObjectURL = vi.fn();
    const t = await mount();
    // Prefetched cards mount extra frames; spy on all, the active one is the one that replays.
    const post = vi.fn();
    for (const f of document.querySelectorAll("iframe")) {
      if (f.contentWindow) f.contentWindow.postMessage = post;
    }
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      t.bus.dispatch("recordVoice", "keyboard");
    });
    const dialog = await screen.findByRole("dialog");
    expect(screen.queryByText(/not yet/i)).toBeNull();
    await t.user.click(await within(dialog).findByRole("button", { name: "Stop" }));
    await t.user.click(await within(dialog).findByRole("button", { name: "Play Card Audio" }));
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "audio:replay" }), "*");
    expect(t.calls).toEqual([]);
    vi.unstubAllGlobals();
  });
});
