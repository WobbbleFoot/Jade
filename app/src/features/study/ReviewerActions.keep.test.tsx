// NEVER-WIRED #67: flagging or marking a card after revealing the answer keeps the answer on
// screen, with the card's time and the session as they were. Bury, suspend and delete take the
// card away, so they move on.
import { act, screen } from "@testing-library/react";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import type { Flag, MenuAction, OpOutput } from "../../ipc/bindings";
import { changes } from "../../ipc/mock/base";
import { createCommandBus } from "../../platform";
import type { ReviewerActionsApi } from "./actions";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
}

async function mount(phase: "question" | "answer") {
  let now = 1_000_000;
  const f = fakeApi(3);
  const flags: [number, Flag][] = [];
  /** The op Undo and Redo report. */
  const last: { op: OpOutput<null>["op"] } = { op: "setFlag" };
  const out = <T,>(output: T, op: OpOutput<T>["op"]) =>
    Promise.resolve({
      status: "ok" as const,
      data: { output, op, changes: changes("cards"), undoStep: 7 },
    });
  /** The core takes the first card (its note) out of the queue. */
  const gone = (op: "bury" | "suspend" | "removeNotes") => {
    f.queue.shift();
    return out(1, op);
  };
  const actionsApi: ReviewerActionsApi = {
    schedulerBuryOrSuspend: (_ids, mode) => gone(mode === "suspend" ? "suspend" : "bury"),
    schedulerBuryNotes: () => gone("bury"),
    schedulerSetFlag: (ids, flag) => {
      flags.push([ids[0] ?? 0, flag]);
      return out(1, "setFlag");
    },
    browserAddTags: () => out(1, "addTags"),
    browserRemoveTags: () => out(1, "removeTagsFromNotes"),
    notesGet: () => Promise.resolve({ status: "ok", data: null }),
    notesCardIds: (id) => Promise.resolve({ status: "ok", data: [id] }),
    notesRemove: () => gone("removeNotes"),
    collectionUndo: () => out(null, last.op),
    collectionRedo: () => {
      if (last.op !== "setFlag") return out(null, last.op);
      const [head] = f.queue;
      if (head) f.queue[0] = { ...head, card: { ...head.card, flags: 3 } };
      return out(null, "setFlag");
    },
  };
  const session = new StudySession(f.api, { now: () => now });
  const bus = createCommandBus();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <Reviewer session={session} deckName="Spanish" actionsApi={actionsApi} showTimer />
    </CommandBusContext.Provider>,
  );
  await act(() => session.start());
  await flush();
  now += 4000;
  if (phase === "answer")
    act(() => {
      session.reveal();
    });
  await flush();
  return {
    ...f,
    session,
    flags,
    last,
    snap: session.getSnapshot,
    tick: (ms: number) => {
      now += ms;
    },
    run: async (action: MenuAction) => {
      act(() => {
        bus.dispatch(action, "keyboard");
      });
      await flush();
    },
  };
}

const frame = () => document.querySelector('[data-slot-role="active"] iframe');

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
});

describe.each(["question", "answer"] as const)("on the %s", (phase) => {
  it.each(["flagGreen", "toggleMark"] as const)(
    "%s keeps the card, its side, its time and the session",
    async (action) => {
      const t = await mount(phase);
      const before = t.snap();
      const shownIn = frame();
      const calls = { ...t.calls };
      await t.run(action);
      const after = t.snap();
      expect(after.phase).toBe(phase);
      expect(after.shownSeq).toBe(before.shownSeq);
      expect(after.current?.queued.card.id).toBe(1);
      expect(after.next?.queued.card.id).toBe(2);
      expect(after.counts).toEqual(before.counts);
      // The same rendered card in the same frame: nothing is drawn or played again.
      expect(after.slots[after.active]?.rendered).toBe(before.slots[before.active]?.rendered);
      expect(frame()).toBe(shownIn);
      expect(t.calls).toEqual(calls);
      // It is then answered as usual, with its whole time.
      t.tick(3000);
      act(() => {
        t.session.reveal();
        t.session.answer("good");
      });
      await flush();
      expect(t.answers).toMatchObject([{ cardId: 1, rating: "good", millisecondsTaken: 7000 }]);
      expect(t.snap().current?.queued.card.id).toBe(2);
    },
  );
});

it.each(["question", "answer"] as const)(
  "undoing and redoing a flag on the %s keeps the card, its side and its time",
  async (phase) => {
    const t = await mount(phase);
    const before = t.snap();
    const shownIn = frame();
    await t.run("flagGreen");
    for (const [action, flags] of [
      ["undo", 0],
      ["redo", 3],
    ] as const) {
      await t.run(action);
      const after = t.snap();
      expect(after.phase).toBe(phase);
      expect(after.shownSeq).toBe(before.shownSeq);
      expect(after.current?.queued.card).toMatchObject({ id: 1, flags });
      expect(after.next?.queued.card.id).toBe(2);
      expect(frame()).toBe(shownIn);
    }
    t.tick(3000);
    act(() => {
      t.session.reveal();
      t.session.answer("good");
    });
    await flush();
    expect(t.answers).toMatchObject([{ cardId: 1, rating: "good", millisecondsTaken: 7000 }]);
  },
);

it.each(["question", "answer"] as const)(
  "undoing and redoing a mark on the %s changes nothing on screen (STUDY-UNDO)",
  async (phase) => {
    const t = await mount("answer");
    act(() => {
      t.session.answer("good");
    });
    await flush();
    if (phase === "answer")
      act(() => {
        t.session.reveal();
      });
    await flush();
    const before = t.snap();
    const shownIn = frame();
    const reads = t.calls.queuedCards;
    expect(before).toMatchObject({ phase, current: { queued: { card: { id: 2 } } } });
    await t.run("toggleMark");
    for (const [action, op] of [
      ["undo", "addTags"],
      ["redo", "addTags"],
      ["undo", "removeTagsFromNotes"],
    ] as const) {
      t.last.op = op;
      await t.run(action);
      // The same snapshot: card, side, counts, history and the last answer's colour.
      expect(t.snap()).toBe(before);
      expect(frame()).toBe(shownIn);
    }
    expect(t.calls.queuedCards).toBe(reads);
    t.tick(3000);
    act(() => {
      t.session.reveal();
      t.session.answer("good");
    });
    await flush();
    expect(t.answers.at(-1)).toMatchObject({ cardId: 2, millisecondsTaken: 3000 });
  },
);

it("undoing a mark draws a card that shows its tags again, on the side it is on", async () => {
  const t = await mount("answer");
  await t.run("toggleMark");
  t.edited.set(1, "no tags");
  t.last.op = "addTags";
  await t.run("undo");
  expect(t.snap()).toMatchObject({ phase: "answer", shownSeq: 1 });
  expect(t.snap().current?.rendered.answerHtml).toContain("no tags");
});

it("undoing a flag goes to the queue's head when the shown card has left the queue", async () => {
  const t = await mount("answer");
  await t.run("flagGreen");
  t.queue.shift();
  await t.run("undo");
  expect(t.snap()).toMatchObject({ phase: "question", current: { queued: { card: { id: 2 } } } });
});

it("undoing a flag reloads when the queue can't be read, so the error is shown", async () => {
  const t = await mount("answer");
  await t.run("flagGreen");
  t.api.fail.queue = true;
  await t.run("undo");
  expect(t.snap().phase).toBe("error");
});

it("the flag just set is known at once: the same flag again clears it, another replaces it", async () => {
  const t = await mount("answer");
  const first = t.queue[0];
  if (first) first.card.flags = 0;
  await t.run("flagGreen");
  expect(t.snap().current?.queued.card.flags).toBe(3);
  await t.run("flagRed");
  expect(t.snap().current?.queued.card.flags).toBe(1);
  await t.run("flagRed");
  expect(t.snap().current?.queued.card.flags).toBe(0);
  expect(t.flags).toEqual([
    [1, "green"],
    [1, "red"],
    [1, "none"],
  ]);
  expect(t.snap().phase).toBe("answer");
});

it.each(["buryCard", "buryNote", "suspendCard", "suspendNote", "deleteNote"] as const)(
  "%s after the reveal moves on to the next card's question, with its own time",
  async (action) => {
    const t = await mount("answer");
    await t.run(action);
    const s = t.snap();
    expect(s.phase).toBe("question");
    expect(s.current?.queued.card.id).toBe(2);
    expect(s.next?.queued.card.id).toBe(3);
    expect(s.counts.review).toBe(2);
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeEnabled();
    t.tick(1500);
    act(() => {
      t.session.reveal();
      t.session.answer("good");
    });
    await flush();
    expect(t.answers).toMatchObject([{ cardId: 2, millisecondsTaken: 1500 }]);
  },
);
