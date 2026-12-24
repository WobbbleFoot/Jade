// Reviewer II (P11.05): actions via shortcuts, the ••• menu and frame keys; undo toast; timer.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { connectKeyPort } from "../../card-frame/test-key-port";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import type { commands, OpOutput } from "../../ipc/bindings";
import { changes, NO_CHANGES } from "../../ipc/mock/base";
import { createCommandBus } from "../../platform";
import type { ReviewerActionsApi } from "./actions";
import { Reviewer } from "./Reviewer";
import { CardTimer } from "./ReviewerActions";
import { StudySession } from "./session";
import { fakeApi, fakeCard } from "./test-fixtures";

const NOT_LATEST = "Something newer was done since. To undo, use Edit > Undo.";

const out = <T,>(output: T, op: OpOutput<T>["op"] = "bury") =>
  Promise.resolve({
    status: "ok" as const,
    data: { output, op, changes: changes("cards"), undoStep: 7 },
  });

function fakeActions() {
  const calls: string[] = [];
  // The blind toggle stays in the fake (outside the Study API) so a return to it shows up as a call.
  const api: ReviewerActionsApi & Pick<typeof commands, "browserToggleMark"> = {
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
    browserAddTags: (ids, tags) => {
      calls.push(`addTags:${tags}:${ids.join()}`);
      return out(ids.length, "addTags");
    },
    browserRemoveTags: (ids, tags) => {
      calls.push(`removeTags:${tags}:${ids.join()}`);
      return out(ids.length, "removeTagsFromNotes");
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
  return {
    ...f,
    ...a,
    studyApi: f.api,
    studyCalls: f.calls,
    session,
    bus,
    user: userEvent.setup(),
  };
}

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
});

describe("Reviewer actions", () => {
  /** Card 2 shows its answer, and a 1 pressed in the card before it waits. */
  const gradeWaiting = async () => {
    const t = await mount();
    const frame = document.querySelector<HTMLIFrameElement>("[data-slot-role=active] iframe");
    const inCard = connectKeyPort(frame);
    act(() => {
      t.session.reveal();
      t.session.answer("good");
    });
    await act(() => t.session.idle()); // the card after it is read
    inCard(" ");
    inCard("1");
    expect(t.session.getSnapshot()).toMatchObject({ phase: "answer", shownSeq: 2 });
    return t;
  };

  // Space and 1 pressed in the card before, which has left: the 1 waits for its 250 ms (A-P11.04).
  it.each([
    ["buryCard", "bury:buryUser:3"],
    ["undo", "undo"],
  ] as const)("%s comes after a grade that still waits", async (action, call) => {
    const t = await gradeWaiting();
    act(() => {
      t.bus.dispatch(action, "menu");
    });
    expect(t.session.getSnapshot()).toMatchObject({ lastRating: "again", shownSeq: 3 });
    await waitFor(() => {
      expect(t.calls).toEqual([call]);
    });
    expect(t.studyCalls.answer).toBe(2);
  });

  it.each(["recordVoice", "replayAudio", "openDeckOptions", "goToday"] as const)(
    "%s comes after a grade that still waits, from the keyboard too",
    async (action) => {
      const t = await gradeWaiting();
      act(() => {
        t.bus.dispatch(action, "keyboard");
      });
      expect(t.session.getSnapshot()).toMatchObject({ lastRating: "again", shownSeq: 3 });
      await act(() => t.session.idle());
      expect(t.studyCalls.answer).toBe(2);
    },
  );

  it("the keyboard layer's own look at Space and 1 to 4 gives no grade: Study's keys do", async () => {
    const t = await gradeWaiting();
    act(() => {
      expect(t.bus.dispatch("answerGood", "keyboard")).toBe(false);
    });
    expect(t.session.getSnapshot()).toMatchObject({ phase: "answer", shownSeq: 2 });
  });

  it("the Undo Again chip comes after a grade that still waits", async () => {
    const t = await gradeWaiting();
    fireEvent.click(screen.getByRole("button", { name: /^Undo Good/ }));
    expect(t.session.getSnapshot()).toMatchObject({ lastRating: "again", shownSeq: 3 });
    await act(() => t.session.idle());
    expect(t.studyCalls.answer).toBe(2);
  });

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

  it("offers no Undo when the action changed nothing (UNDO-RIGHT)", async () => {
    const t = await mount();
    t.api.schedulerBuryOrSuspend = () =>
      Promise.resolve({
        status: "ok",
        data: { output: 0, op: "bury", changes: { ...NO_CHANGES }, undoStep: null },
      });
    act(() => {
      t.bus.dispatch("buryCard", "keyboard");
    });
    expect((await screen.findAllByText("Card buried until tomorrow")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("the toast's Undo asks for its own entry and says so when something newer was done (UNDO-STEP)", async () => {
    const t = await mount();
    const undo = vi.fn<ReviewerActionsApi["collectionUndo"]>(() =>
      Promise.resolve({
        status: "error",
        error: { kind: "Conflict", message: "x", details: { reason: "notLatest" } },
      }),
    );
    t.api.collectionUndo = undo;
    act(() => {
      t.bus.dispatch("flagRed", "keyboard");
    });
    await t.user.click(await screen.findByRole("button", { name: "Undo" }));
    expect((await screen.findAllByText(NOT_LATEST)).length).toBeGreaterThan(0);
    expect(undo).toHaveBeenCalledExactlyOnceWith(null, 7);
    // The reviewer's own Undo (Z, Edit > Undo, the chip) takes the newest change, whatever it is.
    act(() => {
      t.bus.dispatch("undo", "keyboard");
    });
    await waitFor(() => {
      expect(undo).toHaveBeenLastCalledWith(null, null);
    });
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
    expect(t.calls).toEqual([
      "flag:red:1",
      "addTags:marked:1",
      "buryNotes:1",
      "bury:suspend:1",
      "remove:1",
    ]);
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
    const key = connectKeyPort(
      document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe'),
    );
    key("-");
    await waitFor(() => {
      expect(t.calls).toEqual(["bury:buryUser:1"]);
    });
  });

  it("forged frame keys cannot undo, redo or delete (A-P11.04)", async () => {
    const t = await mount();
    const send = connectKeyPort(
      document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe'),
    );
    send("z");
    send("Backspace", { ctrlKey: true });
    send("z", { ctrlKey: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(t.calls).toEqual([]);
  });

  it("a flag chord from the card frame sets the flag, and Undo takes it back (KEYS-GUARD)", async () => {
    const t = await mount();
    const send = connectKeyPort(
      document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe'),
    );
    send("1", { ctrlKey: true });
    await waitFor(() => {
      expect(t.calls).toEqual(["flag:red:1"]);
    });
    const undo = (await screen.findAllByRole("button", { name: "Undo" }))[0];
    if (!undo) throw new Error("no undo");
    await t.user.click(undo);
    await waitFor(() => {
      expect(t.calls).toContain("undo");
    });
  });

  it("Browse, Find and an AZERTY flag chord work with the card focused (KEYS-GUARD)", async () => {
    const t = await mount();
    const ran = vi.fn();
    t.bus.register("openBrowse", ({ action }) => {
      ran(action);
    });
    t.bus.register("find", ({ action }) => {
      ran(action);
    });
    const send = connectKeyPort(
      document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe'),
    );
    send("b", { ctrlKey: true, code: "KeyB" });
    send("f", { ctrlKey: true, code: "KeyF" });
    expect(ran.mock.calls).toEqual([["openBrowse"], ["find"]]);
    send("&", { ctrlKey: true, code: "Digit1" });
    await waitFor(() => {
      expect(t.calls).toEqual(["flag:red:1"]);
    });
  });

  it("no key from the card frame reaches the card behind a sheet (KEYS-GUARD)", async () => {
    const t = await mount();
    const send = connectKeyPort(
      document.querySelector<HTMLIFrameElement>('[data-slot-role="active"] iframe'),
    );
    const sheet = document.createElement("div");
    sheet.setAttribute("role", "dialog");
    document.body.append(sheet);
    try {
      send("-");
      send("1", { ctrlKey: true });
      send(" ");
      await new Promise((r) => setTimeout(r, 50));
      expect(t.calls).toEqual([]);
      expect(t.session.getSnapshot().phase).toBe("question");
    } finally {
      sheet.remove();
    }
    send("-");
    await waitFor(() => {
      expect(t.calls).toEqual(["bury:buryUser:1"]);
    });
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

describe("the undo chip (§5.3 Undo)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Testing Library drains on the fake clock only when it sees Jest's timers (FLAKE-UNDER-LOAD).
    vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Moves the fake clock on, letting promises and React settle. */
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const slot = () => document.querySelector<HTMLElement>("[data-undo-chip]");
  const chip = () => screen.queryByRole("button", { name: "Undo Good" });
  const answer = async (session: StudySession, rating: "again" | "good" = "good") => {
    act(() => {
      session.reveal();
      session.answer(rating);
    });
    await wait(0);
  };
  const expectGone = () => {
    expect(chip()).toBeNull();
    expect(slot()).toHaveAttribute("aria-hidden", "true");
    expect(slot()).toHaveAttribute("inert");
    expect(slot()).toHaveClass("opacity-0");
  };

  it("is hidden, inert and unclickable before the first answer; its slot is always there", async () => {
    const t = await mount();
    await wait(0);
    expectGone();
    const hidden = slot()?.querySelector("button");
    if (!hidden) throw new Error("the chip keeps its slot");
    fireEvent.click(hidden);
    await wait(0);
    expect(t.calls).toEqual([]);
  });

  it("offers itself after an answer and runs the same undo as Z", async () => {
    const t = await mount();
    await answer(t.session);
    const offered = chip();
    if (!offered) throw new Error("no undo chip");
    expect(slot()).not.toHaveAttribute("aria-hidden");
    expect(slot()).not.toHaveAttribute("inert");
    expect(offered).toHaveTextContent("Z");
    fireEvent.click(offered);
    await wait(0);
    await wait(0);
    expect(t.calls).toEqual(["undo"]);
  });

  // T3: the chip names one answer, so it undoes that one or nothing.
  it("undoes only its own answer: a newer mark stays, and a toast says why", async () => {
    const t = await mount();
    let latest = 0;
    const answerCard = t.studyApi.answer.bind(t.studyApi);
    t.studyApi.answer = async (a) => {
      const result = await answerCard(a);
      latest = result?.undoStep ?? 0;
      return result;
    };
    const asked: (number | null)[] = [];
    t.api.collectionUndo = (_refuse, onlyStep) => {
      asked.push(onlyStep);
      if (onlyStep !== null && onlyStep !== latest)
        return Promise.resolve({
          status: "error",
          error: { kind: "Conflict", message: "x", details: { reason: "notLatest" } },
        });
      t.calls.push("undo");
      return out(null, "answerCard");
    };
    const click = async () => {
      const offered = chip();
      if (!offered) throw new Error("no undo chip");
      fireEvent.click(offered);
      await wait(0);
      await wait(0);
    };
    await answer(t.session);
    act(() => {
      t.bus.dispatch("toggleMark", "keyboard");
    });
    await wait(0);
    latest = 7; // the mark's own step (`out`)
    await click();
    expect(asked).toEqual([101]);
    expect(t.calls).toEqual(["addTags:marked:2"]);
    expect(screen.getAllByText(NOT_LATEST).length).toBeGreaterThan(0);
    expect(t.session.getSnapshot().history).toHaveLength(1);

    // With nothing newer, it undoes its answer.
    await answer(t.session);
    await click();
    expect(asked).toEqual([101, 102]);
    expect(t.calls).toContain("undo");
  });

  it("undoes nothing when its answer has no undo step", async () => {
    const t = await mount();
    t.studyApi.answer = () => Promise.resolve({ leeched: false });
    await answer(t.session);
    const offered = chip();
    if (!offered) throw new Error("no undo chip");
    fireEvent.click(offered);
    await wait(0);
    await wait(0);
    expect(t.calls).toEqual([]);
    expect(screen.getAllByText("Nothing to undo").length).toBeGreaterThan(0);
  });

  // GAP-STUDY G33: only core's InvalidInput is an empty list; any other failure is told as it is.
  const NOTHING = { kind: "InvalidInput", message: "nothing to do" } as const;
  const BUSY = { kind: "Db", message: "locked" } as const;
  const COULD_NOT =
    "Your collection couldn’t be read or saved. Close other programs using it and try again.";
  it.each([
    ["redo", NOTHING, "Nothing to redo"],
    ["undo", NOTHING, "Nothing to undo"],
    ["redo", BUSY, COULD_NOT],
    ["undo", BUSY, COULD_NOT],
  ] as const)("a refused %s (%o) says: %s", async (which, error, sentence) => {
    const t = await mount();
    const refuse = () => Promise.resolve({ status: "error" as const, error });
    t.api.collectionUndo = refuse;
    t.api.collectionRedo = refuse;
    act(() => {
      t.bus.dispatch(which, "menu");
    });
    expect((await screen.findAllByText(sentence)).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/That didn’t work/)).toHaveLength(0);
    expect(screen.queryAllByText(/^Nothing to/).length > 0).toBe(error === NOTHING);
  });

  // The bar's end shows the last answer by colour only; the chip says it in words (WCAG 1.4.1).
  it("names the answer it undoes: Undo Good, then Undo Again", async () => {
    const t = await mount();
    await answer(t.session);
    expect(screen.getByRole("button", { name: "Undo Good" })).toBeInTheDocument();
    await answer(t.session, "again");
    expect(screen.getByRole("button", { name: "Undo Again" })).toBeInTheDocument();
  });

  it("stacks all four labels in one cell so its width never changes; only the answer's shows", async () => {
    const t = await mount();
    await answer(t.session);
    const labels = [...(slot()?.querySelectorAll<HTMLElement>("[data-undo-label]") ?? [])];
    expect(labels.map((l) => l.textContent)).toEqual([
      "Undo Again",
      "Undo Hard",
      "Undo Good",
      "Undo Easy",
    ]);
    const shown = labels.filter(
      (l) => !l.classList.contains("invisible") && !l.hasAttribute("aria-hidden"),
    );
    expect(shown.map((l) => l.textContent)).toEqual(["Undo Good"]);
    for (const l of labels) expect(l).toHaveClass("col-start-1", "row-start-1");
  });

  it("goes after 5 s and can no longer be clicked", async () => {
    const t = await mount();
    await answer(t.session);
    await wait(4999);
    expect(chip()).not.toBeNull();
    await wait(1);
    expectGone();
    const hidden = slot()?.querySelector("button");
    if (!hidden) throw new Error("the chip keeps its slot");
    fireEvent.click(hidden);
    await wait(0);
    expect(t.calls).toEqual([]);
  });

  it("hands focus to the card area when it goes while focused", async () => {
    const t = await mount();
    await answer(t.session);
    const offered = chip();
    if (!offered) throw new Error("no undo chip");
    offered.focus();
    const area = screen.getByRole("region", { name: "Card area" });
    const focus = vi.spyOn(area, "focus");
    await wait(5000);
    expectGone();
    expect(area).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(t.calls).toEqual([]);
  });

  // AW-REF-c1 r1 (WCAG 2.4.3): the done and error screens have no card area to take focus.
  const finish = async (session: StudySession) => {
    for (let i = 0; i < 3; i += 1) await answer(session);
    await wait(0);
    expect(screen.getByText("Undo Good")).toBeInTheDocument();
  };
  const focusChipAndExpire = async () => {
    const offered = chip();
    if (!offered) throw new Error("no undo chip");
    offered.focus();
    await wait(5000);
    expectGone();
  };

  it("hands focus to the done screen's button when it goes while focused there", async () => {
    const t = await mount({ onExit: vi.fn() });
    await finish(t.session);
    expect(t.session.getSnapshot().phase).toBe("done");
    await focusChipAndExpire();
    expect(screen.getByRole("button", { name: "Back to Decks" })).toHaveFocus();
  });

  it("hands focus to the reviewer when the done screen has no button", async () => {
    const t = await mount();
    await finish(t.session);
    expect(t.session.getSnapshot().phase).toBe("done");
    const region = screen.getByRole("region", { name: "Study" });
    const focus = vi.spyOn(region, "focus");
    await focusChipAndExpire();
    expect(region).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  // AW-REF-c1 r2: focusable only for that hand-off; a later click must not focus it again.
  it("the reviewer is focusable only while it holds that focus", async () => {
    const t = await mount();
    await finish(t.session);
    const region = screen.getByRole("region", { name: "Study" });
    expect(region).not.toHaveAttribute("tabindex");
    await focusChipAndExpire();
    expect(region).toHaveFocus();
    expect(region).toHaveAttribute("tabindex", "-1");
    act(() => {
      region.blur();
    });
    expect(region).not.toHaveAttribute("tabindex");
  });

  // AW-CLEAN-c1: switching windows blurs the focused element too; that blur must not end the
  // hand-off, or the reviewer can no longer take focus back when the window returns.
  it("a window blur keeps the reviewer focusable; the next real blur drops it", async () => {
    const t = await mount();
    await finish(t.session);
    const region = screen.getByRole("region", { name: "Study" });
    await focusChipAndExpire();
    expect(region).toHaveAttribute("tabindex", "-1");
    // jsdom has no OS window focus: the element sees a blur while the document has no focus.
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    act(() => {
      region.dispatchEvent(new FocusEvent("blur"));
      region.dispatchEvent(new FocusEvent("blur"));
    });
    expect(region).toHaveAttribute("tabindex", "-1");
    hasFocus.mockReturnValue(true);
    act(() => {
      region.focus();
    });
    expect(region).toHaveFocus();
    // A click on empty bar space (the document keeps focus) still ends it, with one listener.
    const remove = vi.spyOn(region, "removeAttribute");
    act(() => {
      region.blur();
    });
    expect(region).not.toHaveAttribute("tabindex");
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("hands focus to the error screen's Try again when it goes while focused there", async () => {
    const t = await mount();
    // The answer is saved; the queue refresh after it fails: the error screen, the chip still live.
    t.studyApi.fail.queue = true;
    await answer(t.session);
    await wait(0);
    expect(t.session.getSnapshot().phase).toBe("error");
    await focusChipAndExpire();
    expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
  });

  it("an Undo of an answer is no longer counted by the session bar; Redo counts it again", async () => {
    const t = await mount();
    // The fake collection: undo puts the last answered card back at the head, redo takes it out.
    let undone: (typeof t.queue)[number] | undefined;
    t.api.collectionUndo = () => {
      t.calls.push("undo");
      undone = fakeCard(t.answers.at(-1)?.cardId ?? 0);
      t.queue.unshift(undone);
      return out(null, "answerCard");
    };
    t.api.collectionRedo = () => {
      t.calls.push("redo");
      if (undone) t.queue.splice(t.queue.indexOf(undone), 1);
      return out(null, "answerCard");
    };
    const bar = () => screen.getByRole("progressbar", { name: "Session progress" });
    await answer(t.session);
    await answer(t.session);
    expect(bar()).toHaveAttribute("aria-valuenow", "67");
    act(() => {
      t.bus.dispatch("undo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(t.calls).toEqual(["undo"]);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    act(() => {
      t.bus.dispatch("redo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(bar()).toHaveAttribute("aria-valuenow", "67");
  });

  // AW-REF-c1 r1: a bury after the Undo ends the collection's redo chain, so a later Redo redoes
  // something else (here an older answer, from before the session) and the undone answer is gone.
  it("after Undo, a card action ends Redo: the undone answer is not counted again", async () => {
    const t = await mount();
    t.api.collectionUndo = () => {
      t.calls.push("undo");
      t.queue.unshift(fakeCard(t.answers.at(-1)?.cardId ?? 0));
      return out(null, "answerCard");
    };
    t.api.collectionRedo = () => {
      t.calls.push("redo");
      return out(null, "answerCard");
    };
    const bar = () => screen.getByRole("progressbar", { name: "Session progress" });
    await answer(t.session);
    await answer(t.session);
    act(() => {
      t.bus.dispatch("undo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    act(() => {
      t.bus.dispatch("buryCard", "keyboard");
    });
    await wait(0);
    await wait(0);
    act(() => {
      t.bus.dispatch("redo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(t.calls).toEqual(["undo", "bury:buryUser:2", "redo"]);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
  });

  // AW-REF-c1 r2: a saved mark is a new change, so the redo chain ends. (AW-CLEAN-c1: the note is
  // read before the write now; a failed read writes nothing, see the next test.)
  it("after Undo, a saved mark ends Redo", async () => {
    const t = await mount();
    t.api.collectionUndo = () => {
      t.calls.push("undo");
      t.queue.unshift(fakeCard(t.answers.at(-1)?.cardId ?? 0));
      return out(null, "answerCard");
    };
    t.api.collectionRedo = () => {
      t.calls.push("redo");
      return out(null, "answerCard");
    };
    const bar = () => screen.getByRole("progressbar", { name: "Session progress" });
    await answer(t.session);
    await answer(t.session);
    act(() => {
      t.bus.dispatch("undo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    act(() => {
      t.bus.dispatch("toggleMark", "keyboard");
    });
    await wait(0);
    await wait(0);
    act(() => {
      t.bus.dispatch("redo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(t.calls).toEqual(["undo", "addTags:marked:2", "redo"]);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
  });

  // AW-CLEAN-c1: the mark used to be written before a read-back that could fail, so the error toast
  // ("the card is unchanged") came with no Undo for a change that was made.
  it("a mark whose note read fails shows the error toast and writes nothing", async () => {
    const t = await mount();
    t.api.notesGet = () =>
      Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } });
    act(() => {
      t.bus.dispatch("toggleMark", "keyboard");
    });
    expect(
      (await screen.findAllByText("That didn’t work. The card is unchanged; try again.")).length,
    ).toBeGreaterThan(0);
    expect(t.calls).toEqual([]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  // AW-REF-c1 r2: Z, then 3 before the collection's undo returns. The undo reverts the answer the
  // backend had last; an answer landing meanwhile would be the one `undoAnswer` drops instead.
  it("an answer while an Undo is in flight does not land; the right answer is undone and redone", async () => {
    const t = await mount();
    let finishUndo = (): void => undefined;
    let undone: (typeof t.queue)[number] | undefined;
    t.api.collectionUndo = () => {
      t.calls.push("undo");
      return new Promise((resolve) => {
        finishUndo = () => {
          undone = fakeCard(t.answers.at(-1)?.cardId ?? 0);
          t.queue.unshift(undone);
          void out(null, "answerCard").then(resolve);
        };
      });
    };
    t.api.collectionRedo = () => {
      t.calls.push("redo");
      if (undone) t.queue.splice(t.queue.indexOf(undone), 1);
      return out(null, "answerCard");
    };
    const bar = () => screen.getByRole("progressbar", { name: "Session progress" });
    const historyIds = () => t.session.getSnapshot().history.map((q) => q.card.id);
    await answer(t.session);
    await answer(t.session);
    expect(historyIds()).toEqual([1, 2]);
    act(() => {
      t.bus.dispatch("undo", "keyboard");
    });
    await wait(0);
    expect(t.calls).toEqual(["undo"]);
    // 3 (Good) on the third card while the undo is still running.
    await answer(t.session);
    act(() => {
      finishUndo();
    });
    await wait(0);
    await wait(0);
    await act(() => t.session.idle());
    expect(t.answers.map((a) => a.cardId)).toEqual([1, 2]);
    expect(historyIds()).toEqual([1]);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    act(() => {
      t.bus.dispatch("redo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(historyIds()).toEqual([1, 2]);
    expect(bar()).toHaveAttribute("aria-valuenow", "67");
  });

  // AW-CLEAN-c2: a grade the session refuses while an Undo runs still belongs to the reviewer:
  // Space must not scroll the card area, and the key must not go on to other handlers.
  it("Space and 3 while an Undo is in flight send no answer and are still consumed", async () => {
    const t = await mount();
    let finishUndo = (): void => undefined;
    t.api.collectionUndo = () => {
      t.calls.push("undo");
      return new Promise((resolve) => {
        finishUndo = () => {
          void out(null, "answerCard").then(resolve);
        };
      });
    };
    await answer(t.session);
    expect(t.answers).toHaveLength(1);
    act(() => {
      t.session.reveal();
    });
    const press = (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => {
        window.dispatchEvent(event);
      });
      return event;
    };
    press("z");
    await wait(0);
    expect(t.calls).toEqual(["undo"]);
    const space = press(" ");
    const three = press("3");
    await wait(0);
    await act(() => t.session.idle());
    expect(t.answers).toHaveLength(1);
    expect(space.defaultPrevented).toBe(true);
    expect(three.defaultPrevented).toBe(true);
    act(() => {
      finishUndo();
    });
    await wait(0);
  });

  it("an Undo of something else leaves the answers counted", async () => {
    const t = await mount();
    await answer(t.session);
    const bar = () => screen.getByRole("progressbar", { name: "Session progress" });
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
    act(() => {
      t.bus.dispatch("undo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(t.calls).toEqual(["undo"]);
    expect(bar()).toHaveAttribute("aria-valuenow", "33");
  });

  // AW-REF-c1 r1: the same rating at the same history length after an Undo is a new answer.
  it("offers itself again for a new answer after an expired chip and an Undo", async () => {
    const t = await mount();
    t.api.collectionUndo = () => {
      t.calls.push("undo");
      t.queue.unshift(fakeCard(t.answers.at(-1)?.cardId ?? 0));
      return out(null, "answerCard");
    };
    await answer(t.session);
    await wait(5000);
    expectGone();
    act(() => {
      t.bus.dispatch("undo", "keyboard");
    });
    await wait(0);
    await wait(0);
    expect(t.calls).toEqual(["undo"]);
    await answer(t.session);
    expect(chip()).not.toBeNull();
    expect(slot()).not.toHaveAttribute("inert");
  });

  // AW-REF-c1 r1 (data safety): its Undo would revert an earlier, saved change instead.
  it("is not offered for an answer that failed to save", async () => {
    const t = await mount();
    await answer(t.session);
    await wait(5000);
    expectGone();
    t.studyApi.fail.answer = true;
    await answer(t.session);
    await wait(0);
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
    expectGone();
  });

  it("restarts its 5 s on each new answer", async () => {
    const t = await mount();
    await answer(t.session);
    await wait(4000);
    await answer(t.session);
    await wait(4000);
    expect(chip()).not.toBeNull();
    await wait(1000);
    expectGone();
  });
});

// AW-REF-c1 r2 (WCAG 2.1.1): Enter and Space on a focused bar button press that button; the
// reviewer's Space/↩ (reveal, Good) must not take them. The digits still grade from anywhere.
describe("keys on the bar's buttons", () => {
  const reveal = (session: StudySession) => {
    act(() => {
      session.reveal();
    });
  };

  it.each([
    ["Enter", "{Enter}"],
    ["Space", " "],
  ])("%s on the focused undo chip undoes; the card is not answered", async (_name, key) => {
    const t = await mount();
    reveal(t.session);
    act(() => {
      t.session.answer("good");
    });
    await act(() => t.session.idle());
    reveal(t.session);
    const chip = screen.getByRole("button", { name: "Undo Good" });
    act(() => {
      chip.focus();
    });
    await t.user.keyboard(key);
    await waitFor(() => {
      expect(t.calls).toEqual(["undo"]);
    });
    await act(() => t.session.idle());
    expect(t.answers.map((a) => a.rating)).toEqual(["good"]);
  });

  it("Enter on End Session leaves; it does not reveal", async () => {
    const onExit = vi.fn();
    const t = await mount({ onExit });
    const leave = screen.getByRole("button", { name: "End Session" });
    act(() => {
      leave.focus();
    });
    await t.user.keyboard("{Enter}");
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(t.session.getSnapshot().phase).toBe("question");
  });

  it("Space on the card area still reveals, then grades Good", async () => {
    const t = await mount();
    const area = screen.getByRole("region", { name: "Card area" });
    act(() => {
      area.focus();
    });
    await t.user.keyboard(" ");
    expect(t.session.getSnapshot().phase).toBe("answer");
    await t.user.keyboard(" ");
    await act(() => t.session.idle());
    expect(t.answers.map((a) => a.rating)).toEqual(["good"]);
  });

  it("1 grades while a bar button has focus", async () => {
    const t = await mount({ onExit: vi.fn() });
    reveal(t.session);
    for (const name of ["End Session", "More actions"]) {
      act(() => {
        screen.getByRole("button", { name }).focus();
      });
      reveal(t.session);
      await t.user.keyboard("1");
      await act(() => t.session.idle());
    }
    expect(t.answers.map((a) => a.rating)).toEqual(["again", "again"]);
  });

  it("Tab back onto a button after a mouse click: Enter presses it again", async () => {
    const onExit = vi.fn();
    const t = await mount({ onExit });
    const area = screen.getByRole("region", { name: "Card area" });
    await t.user.click(area);
    // From the card area, Shift+Tab walks back through the bar to its first stop, End Session.
    const leave = screen.getByRole("button", { name: "End Session" });
    for (let i = 0; i < 10 && document.activeElement !== leave; i += 1)
      await t.user.tab({ shift: true });
    expect(leave).toHaveFocus();
    await t.user.keyboard("{Enter}");
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(t.session.getSnapshot().phase).toBe("question");
  });
});

describe("CardTimer", () => {
  // AW-CLEAN-c1: a throw before the inline switch back must not leave later tests on fake timers.
  afterEach(() => {
    vi.useRealTimers();
  });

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
