// STUDY-WIRE C1: the deck options "Don't play audio automatically", "Skip question when replaying
// answer", "Show answer timer" and "Stop timer on answer" do what they say, for the shown card's
// home deck, and a change made while studying applies.
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import type { HostToFrame } from "../../card-frame/protocol";
import { connectKeyPort } from "../../card-frame/test-key-port";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import {
  type DeckConfig,
  mockCommands,
  type OpChanges,
  type OpChangesEvent,
  type QueuedCard,
} from "../../ipc/bindings";
import { NO_CHANGES } from "../../ipc/mock/base";
import { buildMockHandlers } from "../../ipc/mock/install";
import { IpcQueryProvider, useOpApplied } from "../../ipc/queries";
import { createCommandBus } from "../../platform";
import { type AppSettings, AppSettingsContext } from "../settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../settings/model";
import core from "../../../../crates/testkit/fixtures/study/deck-options.json";
import { flagOf, runCardAction, runUndo, ipcReviewerActions } from "./actions";
import { type StudyOptions, StudySession } from "./session";
import { StudyScreen } from "./StudyScreen";
import { fakeApi, fakeCard, fakeRendered } from "./test-fixtures";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
}

const key = (k: string) =>
  act(async () => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });

const sound = (filename: string) => ({ sound: { filename } });

interface Setup {
  decks?: Record<number, Partial<StudyOptions>>;
  settingsTimer?: boolean;
  cards?: QueuedCard[];
}

/** Another window's change arrives, as the app sends it. */
const tell = async (over: Partial<OpChanges>) => {
  await act(() =>
    emit("op_changes", {
      changes: { ...NO_CHANGES, ...over },
      op: "updateDeckConfig",
      originWindow: "deck-options",
    } satisfies OpChangesEvent),
  );
  await flush();
};

afterEach(async () => {
  // The bridge unsubscribes while the mocked events are still there.
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

async function mount({ decks = {}, settingsTimer = false, cards }: Setup = {}) {
  const f = fakeApi(3);
  if (cards) f.queue.splice(0, f.queue.length, ...cards);
  for (const [id, options] of Object.entries(decks)) f.deckOptions.set(Number(id), options);
  f.api.render = (id) =>
    Promise.resolve({
      ...fakeRendered(id),
      questionAvTags: [sound(`q${String(id)}.mp3`)],
      answerAvTags: [sound(`a${String(id)}.mp3`)],
    });
  const settings: AppSettings = {
    ui: { ...DEFAULT_UI_PREFS, showTimer: settingsTimer },
    prefs: null,
    lastDeckId: null,
    loaded: true,
  };
  mockWindows("main");
  mockCommands(buildMockHandlers("typical").handlers);
  let heard = 0;
  function Heard() {
    useOpApplied(() => {
      heard += 1;
    });
    return null;
  }
  const bus = createCommandBus();
  renderThemed(
    <IpcQueryProvider>
      <Heard />
      <CommandBusContext.Provider value={bus}>
        <AppSettingsContext value={settings}>
          <StudyScreen deckName="Spanish" api={f.api} />
        </AppSettingsContext>
      </CommandBusContext.Provider>
    </IpcQueryProvider>,
  );
  await flush();
  // The window's event listeners load on demand.
  await waitFor(async () => {
    await tell({});
    expect(heard).toBeGreaterThan(0);
  });
  const frames = [...document.querySelectorAll("iframe")].map((el) => {
    if (!el.contentWindow) throw new Error("no frame");
    const sent: HostToFrame[] = [];
    vi.spyOn(el.contentWindow, "postMessage").mockImplementation((msg: HostToFrame) => {
      sent.push(msg);
    });
    connectKeyPort(el);
    return { el, sent };
  });
  await flush();
  const active = () => {
    const el = document.querySelector('[data-slot-role="active"] iframe');
    const found = frames.find((x) => x.el === el);
    if (!found) throw new Error("no active frame");
    return found;
  };
  return {
    ...f,
    bus,
    active,
    /** Every render that would start the card's audio, in order, as "file" of its first item. */
    autoplayed: () =>
      frames.flatMap((x) =>
        x.sent.flatMap((m) =>
          m.type === "render" && m.payload.autoplay && !m.payload.lookOnly
            ? m.payload.avTags.map((t) => (t.kind === "sound" ? t.filename : "tts"))
            : [],
        ),
      ),
    /** What the last Replay asked for: file names, or null for "the side on screen". */
    replayed: () => {
      const last = active().sent.findLast((m) => m.type === "audio:replay");
      if (!last) throw new Error("no replay");
      return last.avTags?.map((t) => (t.kind === "sound" ? t.filename : "tts")) ?? null;
    },
    /** The options window saved. */
    saved: (changes: Partial<OpChanges> = { deckConfig: true, mtime: true }) => tell(changes),
  };
}

const replay = (t: Awaited<ReturnType<typeof mount>>) => {
  act(() => {
    t.bus.dispatch("replayAudio", "keyboard");
  });
};

describe("Don't play audio automatically", () => {
  it("off: question, answer and the next card play", async () => {
    const t = await mount();
    await key(" ");
    await key("3");
    expect(t.autoplayed()).toEqual(expect.arrayContaining(["q1.mp3", "a1.mp3", "q2.mp3"]));
  });

  it("on: nothing plays by itself; Replay still plays", async () => {
    const t = await mount({ decks: { 1: { disableAutoplay: true } } });
    replay(t);
    expect(t.replayed()).toBeNull();
    await key(" ");
    await key("3");
    await key(" ");
    expect(t.autoplayed()).toEqual([]);
  });

  it("a sound still playing stops when the next card comes", async () => {
    const t = await mount({ decks: { 1: { disableAutoplay: true } } });
    await key(" ");
    const leaving = t.active();
    replay(t);
    await key("3");
    expect(t.active()).not.toBe(leaving);
    expect(leaving.sent.at(-1)?.type).toBe("audio:stop");
  });

  it("saved while studying: nothing starts or stops on the side being read; the next one obeys", async () => {
    const t = await mount({ decks: { 1: { disableAutoplay: true } } });
    const before = t.active().sent.length;
    t.deckOptions.set(1, {});
    await t.saved();
    expect(t.active().sent.slice(before)).toEqual([]);
    await key(" ");
    expect(t.autoplayed()).toEqual(["a1.mp3"]);
  });
});

describe("Skip question when replaying answer", () => {
  it("off: Replay on the answer plays the question, then the answer; on the question just that", async () => {
    const t = await mount();
    replay(t);
    expect(t.replayed()).toBeNull();
    await key(" ");
    replay(t);
    expect(t.replayed()).toEqual(["q1.mp3", "a1.mp3"]);
  });

  it("on: Replay on the answer plays only the answer", async () => {
    const t = await mount({ decks: { 1: { skipQuestionWhenReplayingAnswer: true } } });
    await key(" ");
    replay(t);
    expect(t.replayed()).toBeNull();
  });
});

describe("the timer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(1_700_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const wait = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  it("shows when the deck or Settings says so", async () => {
    await mount();
    expect(screen.queryByRole("timer")).toBeNull();
    document.body.innerHTML = "";
    await mount({ decks: { 1: { showTimer: true } } });
    expect(screen.getByRole("timer")).toHaveTextContent("0:00");
    document.body.innerHTML = "";
    await mount({ settingsTimer: true });
    expect(screen.getByRole("timer")).toBeInTheDocument();
  });

  it("runs on through the answer, or stops there; the next card starts it again", async () => {
    const t = await mount({ decks: { 1: { showTimer: true, stopTimerOnAnswer: true } } });
    wait(5000);
    await key(" ");
    wait(7000);
    expect(screen.getByRole("timer")).toHaveTextContent("0:05");
    // The time recorded with the answer is not the frozen one.
    await key("3");
    expect(t.answers[0]?.millisecondsTaken).toBe(12_000);
    expect(screen.getByRole("timer")).toHaveTextContent("0:00");
    t.deckOptions.set(1, { showTimer: true });
    await t.saved();
    wait(2000);
    await key(" ");
    wait(2000);
    expect(screen.getByRole("timer")).toHaveTextContent("0:04");
  });

  it("switched on while studying: it shows this card's time so far", async () => {
    const t = await mount();
    wait(9000);
    t.deckOptions.set(1, { showTimer: true });
    await t.saved();
    expect(screen.getByRole("timer")).toHaveTextContent("0:09");
  });
});

describe("which deck's options", () => {
  const filtered = (id: number, home: number): QueuedCard => {
    const q = fakeCard(id);
    return { ...q, card: { ...q.card, deckId: 50, originalDeckId: home } };
  };

  it("a card in a filtered deck uses its home deck's, card by card", async () => {
    const t = await mount({
      cards: [filtered(1, 7), filtered(2, 8), fakeCard(3)],
      decks: { 7: { showTimer: true }, 50: { disableAutoplay: true } },
    });
    expect(t.optionReads).toEqual([7, 8]);
    expect(screen.getByRole("timer")).toBeInTheDocument();
    await key(" ");
    await key("3");
    expect(screen.queryByRole("timer")).toBeNull();
    expect(t.autoplayed()).toEqual(expect.arrayContaining(["a1.mp3", "q2.mp3"]));
  });

  it("another preset chosen for the deck (a deck change, not a preset change) applies too", async () => {
    const t = await mount();
    t.deckOptions.set(1, { showTimer: true });
    await t.saved({ decks: true, studyQueues: true, mtime: true });
    expect(screen.getByRole("timer")).toBeInTheDocument();
  });

  it("options that can't be read leave the card studied with the defaults", async () => {
    const f = await mount();
    f.api.deckOptions = () => Promise.reject(new Error("no"));
    await key(" ");
    await key("3");
    await key(" ");
    expect(screen.getByRole("button", { name: /^Good\b/ })).toBeInTheDocument();
  });
});

// The seam: the core's own output (crates/core/src/scheduler/queue/session_tests.rs
// `deck_options_and_flags_for_study` writes nothing, it checks this very file).
describe("with the core's own cards and presets", () => {
  const card = core.queued as unknown as QueuedCard;
  const home = core.homeConfig as unknown as DeckConfig;

  it("a filtered card studies with its home deck's preset", async () => {
    expect(card.card.originalDeckId).not.toBe(0);
    const t = await mount({
      cards: [card],
      decks: { [card.card.originalDeckId]: home.inner },
    });
    expect(t.optionReads).toEqual([card.card.originalDeckId]);
    expect(screen.getByRole("timer")).toBeInTheDocument();
    await key(" ");
    expect(t.autoplayed()).toEqual([]);
    replay(t);
    expect(t.replayed()).toBeNull();
  });

  it("a flag gives the flags the core writes, and the core's queue stays as it was", async () => {
    const api = {
      ...ipcReviewerActions,
      schedulerSetFlag: () =>
        Promise.resolve({
          status: "ok" as const,
          data: { output: 1, op: "setFlag" as const, changes: core.flagChanges, undoStep: 1 },
        }),
    };
    const out = await runCardAction(api, "flagGreen", {
      cardId: card.card.id,
      noteId: card.card.noteId,
      flags: card.card.flags,
    });
    expect(out).toMatchObject({ reload: false, flags: core.queuedAfterFlag.card.flags });
    expect(flagOf(out?.flags ?? 0)).toBe("green");
    expect(core.flagChanges.studyQueues).toBe(false);
    // Nothing else the reviewer holds about the card is stale after a flag.
    expect({ ...core.queuedAfterFlag, card: null }).toEqual({ ...core.queued, card: null });
  });

  it("undoing that flag keeps the answer on screen, and the core's queue as it was", async () => {
    const f = fakeApi(0);
    f.queue.push(core.queuedAfterFlag as unknown as QueuedCard);
    const session = new StudySession(f.api);
    await session.start();
    session.reveal();
    const { shownSeq } = session.getSnapshot();
    f.queue[0] = card;
    const out = await runUndo(
      {
        ...ipcReviewerActions,
        collectionUndo: () =>
          Promise.resolve({
            status: "ok" as const,
            data: { ...core.flagUndone, op: "setFlag" as const },
          }),
      },
      "undo",
    );
    expect(out.reload).toBe(false);
    expect(core.flagUndone.changes.studyQueues).toBe(false);
    await session.refreshQueue();
    expect(session.getSnapshot()).toMatchObject({
      phase: "answer",
      shownSeq,
      current: { queued: { card: core.queued.card } },
    });
  });
});
