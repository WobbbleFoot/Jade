// STUDY-WIRE A2: "type in the answer". The core fills the comparison into the answer's HTML; the
// session hands it what was typed and reveals once it is back (reference: qt/aqt/reviewer.py).
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

async function settle() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/** A running session; `typeCards` are the ids with a type-in box. */
async function setup(typeCards: number[] = [1, 2, 3], count = 3) {
  const f = fakeApi(count);
  for (const id of typeCards) f.typeCards.add(id);
  const session = new StudySession(f.api, { now: () => 1_000_000 });
  await session.start();
  await settle();
  return { ...f, session, snap: () => session.getSnapshot() };
}

describe("type in the answer (STUDY-WIRE)", () => {
  it("compares what was typed, then reveals with the filled-in answer, in one step", async () => {
    const t = await setup();
    const phases: string[] = [];
    t.session.subscribe(() => {
      phases.push(`${t.snap().phase} ${String(t.snap().typedAnswer !== null)}`);
    });
    t.session.type("Answr");
    t.session.type("Answer 1");
    expect(phases).toEqual([]); // typing redraws nothing
    t.session.reveal();
    await settle();
    expect(phases).toEqual(["answer true"]);
    expect(t.compared).toEqual([
      { answerHtml: t.snap().current?.rendered.answerHtml, typed: "Answer 1" },
    ]);
    expect(t.snap().typedAnswer).toEqual({
      typed: "Answer 1",
      html: '<p>Question 1</p><hr id="answer"><code id="typeans"><span class="typeGood">Answer 1</span></code>',
      tokens: [{ good: "Answer 1" }],
    });
    // The card itself is untouched, so the frame still shows the same card.
    expect(t.snap().current?.rendered.answerHtml).toContain("data-expected");
  });

  it("an empty box is compared too", async () => {
    const t = await setup();
    t.session.reveal();
    await settle();
    expect(t.compared.map((c) => c.typed)).toEqual([""]);
    expect(t.snap().phase).toBe("answer");
  });

  it("an ordinary card reveals at once, with no call and nothing kept", async () => {
    const t = await setup([]);
    t.session.type("forged");
    t.session.reveal();
    expect(t.snap().phase).toBe("answer");
    expect(t.snap().typedAnswer).toBeNull();
    await settle();
    expect(t.compared).toEqual([]);
  });

  it("a box with nothing to compare on the back reveals at once", async () => {
    const t = await setup();
    const card = t.snap().current;
    if (!card) throw new Error("no card");
    card.rendered.answerHtml = "<p>Back</p>";
    t.session.reveal();
    expect(t.snap().phase).toBe("answer");
    expect(t.compared).toEqual([]);
  });

  it("a failed comparison still reveals", async () => {
    const t = await setup();
    t.api.typedAnswer = () => Promise.reject(new Error("no"));
    t.session.type("x");
    t.session.reveal();
    await settle();
    expect(t.snap().phase).toBe("answer");
    expect(t.snap().typedAnswer).toBeNull();
    expect(t.snap().error).toBeNull();
  });

  describe("a comparison that doesn't answer", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("reveals without it after 2 s; a late answer changes nothing, on this card or the next", async () => {
      const t = await setup();
      let late: (html: string) => void = () => undefined;
      t.api.typedAnswer = () =>
        new Promise((resolve) => {
          late = (html) => {
            resolve({ html, tokens: [{ good: "late" }] });
          };
        });
      t.session.type("x");
      t.session.reveal();
      await vi.advanceTimersByTimeAsync(1999);
      expect(t.snap().phase).toBe("question");
      await vi.advanceTimersByTimeAsync(1);
      expect(t.snap().phase).toBe("answer");
      expect(t.snap().typedAnswer).toBeNull();

      t.session.answer("good");
      await settle();
      expect(t.snap().current?.queued.card.id).toBe(2);
      const redraws = vi.fn();
      t.session.subscribe(redraws);
      late("<p>late</p>");
      await settle();
      expect(redraws).not.toHaveBeenCalled();
      expect(t.snap().phase).toBe("question");
      expect(t.snap().typedAnswer).toBeNull();
    });

    it("leaves no timer behind when the comparison answers or fails in time", async () => {
      const t = await setup();
      t.session.reveal();
      await settle();
      expect(t.snap().typedAnswer).not.toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      t.session.answer("good");
      await settle();
      t.api.typedAnswer = () => Promise.reject(new Error("no"));
      t.session.reveal();
      await settle();
      expect(t.snap().phase).toBe("answer");
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("a second reveal while the comparison runs asks once", async () => {
    const t = await setup();
    t.session.reveal();
    t.session.reveal();
    await settle();
    expect(t.compared).toHaveLength(1);
  });

  it("the next card and an undo start with nothing typed", async () => {
    const t = await setup();
    t.session.type("one");
    t.session.reveal();
    await settle();
    t.session.answer("good");
    expect(t.snap().typedAnswer).toBeNull();
    t.session.reveal();
    await settle();
    expect(t.compared.at(-1)?.typed).toBe("");
    t.session.answer("good");
    await settle();
    t.session.type("three");
    await t.session.start(); // Undo reloads the session
    await settle();
    t.session.reveal();
    await settle();
    expect(t.compared.at(-1)?.typed).toBe("");
  });

  it("text arriving once the answer is shown changes nothing", async () => {
    const t = await setup();
    t.session.type("one");
    t.session.reveal();
    await settle();
    t.session.type("late");
    await t.session.refreshCurrent();
    expect(t.compared.at(-1)?.typed).toBe("one");
  });

  it("a comparison that comes back after the session restarted is dropped", async () => {
    const t = await setup();
    let done: () => void = () => undefined;
    const real = t.api.typedAnswer?.bind(t.api);
    t.api.typedAnswer = async (html, typed) => {
      await new Promise<void>((resolve) => {
        done = resolve;
      });
      return real?.(html, typed) ?? { html, tokens: [] };
    };
    t.session.reveal();
    await t.session.start();
    await settle();
    done();
    await settle();
    expect(t.snap().phase).toBe("question");
    // The restarted card can still be revealed.
    t.session.reveal();
    done();
    await settle();
    expect(t.snap().phase).toBe("answer");
  });

  it("a card edited while its answer shows is compared with the new text", async () => {
    const t = await setup();
    t.session.type("mine");
    t.session.reveal();
    await settle();
    t.edited.set(1, "EDITED");
    const seen: boolean[] = [];
    t.session.subscribe(() => {
      const s = t.snap();
      seen.push(
        (s.current?.rendered.answerHtml.includes("EDITED") ?? false) ===
          (s.typedAnswer?.html.includes("EDITED") ?? false),
      );
    });
    await t.session.refreshCurrent();
    expect(t.snap().typedAnswer?.html).toContain("EDITED");
    expect(t.snap().typedAnswer?.typed).toBe("mine");
    expect(seen).toEqual([true]); // the new card and its comparison arrive together
  });

  it("a card edited while its comparison runs is compared again with the new text", async () => {
    const t = await setup();
    let release: () => void = () => undefined;
    const real = t.api.typedAnswer?.bind(t.api);
    let calls = 0;
    t.api.typedAnswer = async (html, typed) => {
      calls += 1;
      if (calls === 1)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return real?.(html, typed) ?? { html, tokens: [] };
    };
    t.session.reveal();
    t.edited.set(1, "EDITED");
    await t.session.refreshCurrent();
    release();
    await settle();
    expect(t.snap().phase).toBe("answer");
    expect(t.snap().typedAnswer?.html).toContain("EDITED");
  });
});
