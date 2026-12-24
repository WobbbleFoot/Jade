// STUDY-WIRE A2: "type in the answer" in the reviewer (DESIGN_SYSTEM §5.3, ADR-0006). The frame is
// played by posted messages, as the real one sends them.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import type { RenderPayload } from "../../card-frame/protocol";
import { connectKeyPort } from "../../card-frame/test-key-port";
import { renderThemed } from "../../design/testing";
import { commands, type TypedAnswer } from "../../ipc/bindings";
import { createCommandBus } from "../../platform";
import { ipcReviewerActions, type ReviewerActionsApi } from "./actions";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";

type Bus = ReturnType<typeof createCommandBus>;

async function flush() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

const frameOf = (role: string): { el: HTMLIFrameElement; win: Window } => {
  const el = document.querySelector<HTMLIFrameElement>(`[data-slot-role="${role}"] iframe`);
  if (!el?.contentWindow) throw new Error(`no ${role} frame`);
  return { el, win: el.contentWindow };
};

function post(win: Window, data: unknown) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, source: win }));
  });
}

/** The frames' private key ports: only a real key press reaches the host there (F4, T1). */
const ports = new Map<Window, ReturnType<typeof connectKeyPort>>();

/** Text typed in the box; with `submit`, then a real ↩. */
const typeIn = (win: Window, value: string, submit = false) => {
  post(win, { v: 1, type: "typeAnswer", value, submit: false });
  if (submit) ports.get(win)?.submit(value);
};

/** What a script in the card can do: post the message on the window itself. */
const forgeSubmit = (win: Window, value: string) => {
  post(win, { v: 1, type: "typeAnswer", value, submit: true });
};

/** What the host sent to a frame, and an acknowledgement of its latest render. */
function wire(win: Window) {
  const sent: { type: string; payload?: RenderPayload }[] = [];
  vi.spyOn(win, "postMessage").mockImplementation((m: unknown) => {
    sent.push(m as (typeof sent)[number]);
  });
  const renders = () => sent.flatMap((m) => (m.type === "render" && m.payload ? [m.payload] : []));
  return {
    renders,
    focusAsked: () => sent.filter((m) => m.type === "focus").length,
    draw: () => {
      post(win, {
        v: 1,
        type: "drawn",
        seq: renders().at(-1)?.seq,
        height: 120,
        answerTop: null,
      });
    },
  };
}

async function mount({
  typeCards = [1, 2, 3],
  before = () => undefined,
  actionsApi,
}: { typeCards?: number[]; before?: () => void; actionsApi?: ReviewerActionsApi } = {}) {
  const f = fakeApi(3);
  for (const id of typeCards) f.typeCards.add(id);
  const session = new StudySession(f.api);
  const bus = createCommandBus();
  const utils = renderThemed(
    <CommandBusContext.Provider value={bus}>
      <Reviewer
        session={session}
        deckName="Spanish"
        onExit={vi.fn()}
        {...(actionsApi && { actionsApi })}
      />
    </CommandBusContext.Provider>,
  );
  const frames = [...document.querySelectorAll("iframe")].map((el) => {
    if (!el.contentWindow) throw new Error("no window");
    return { win: el.contentWindow, ...wire(el.contentWindow) };
  });
  // Each card gets a frame page of its own (FRAME-PER-CARD): a new one is wired when it is asked for.
  const wired = (win: Window) => {
    const known = frames.find((x) => x.win === win);
    if (known) return known;
    const added = { win, ...wire(win) };
    frames.push(added);
    post(win, { v: 1, type: "ready" });
    return added;
  };
  await act(() => session.start());
  await flush();
  for (const el of document.querySelectorAll("iframe"))
    if (el.contentWindow) ports.set(el.contentWindow, connectKeyPort(el));
  before();
  for (const { draw } of frames) draw();
  await flush();
  return { ...f, session, bus, wired, active: () => wired(frameOf("active").win), ...utils };
}

const status = () => screen.getByRole("status");
const showAnswer = () => screen.getByRole("button", { name: /Show Answer/ });
const good = () => screen.getByRole("button", { name: /^Good/ });

describe("type in the answer (STUDY-WIRE)", () => {
  it("↩ in the box reveals the comparison in one render and moves focus to Good", async () => {
    const t = await mount();
    const { win } = frameOf("active");
    const before = t.active().renders().length;
    typeIn(win, "Answer 1");
    typeIn(win, "Answer 1", true);
    await flush();
    expect(t.compared.map((c) => c.typed)).toEqual(["Answer 1"]);
    const after = t.active().renders().slice(before);
    expect(after).toHaveLength(1);
    expect(after[0]?.html).toContain('<span class="typeGood">Answer 1</span>');
    expect(good()).toHaveFocus();
    expect(status()).toHaveTextContent(/^Answer shown\. Correct\.$/);
  });

  it.each([
    ["Show Answer", () => fireEvent.click(showAnswer())],
    [
      "Space on the page",
      () => {
        // The user clicked the page first: with the focus in the card, no key comes here.
        fireEvent.pointerDown(document.body);
        fireEvent.keyDown(document.body, { key: " " });
      },
    ],
    [
      "the Study menu",
      (bus: Bus) => {
        act(() => {
          bus.dispatch("showAnswer", "menu");
        });
      },
    ],
  ])("%s reads the box too", async (_name, reveal) => {
    const t = await mount();
    typeIn(frameOf("active").win, "perro");
    reveal(t.bus);
    await flush();
    expect(t.compared.map((c) => c.typed)).toEqual(["perro"]);
    expect(status()).toHaveTextContent(
      /^Answer shown\. You typed perro\. The answer is Answer 1\.$/,
    );
  });

  it("an empty box says only the answer", async () => {
    await mount();
    fireEvent.click(showAnswer());
    await flush();
    expect(status()).toHaveTextContent(/^Answer shown\. The answer is Answer 1\.$/);
  });

  it("typed and expected text reach the page as text, never as HTML (ADR-0006)", async () => {
    await mount();
    typeIn(frameOf("active").win, "<img src=x onerror=alert(1)>{x}", true);
    await flush();
    expect(status().querySelector("img")).toBeNull();
    expect(status()).toHaveTextContent("You typed <img src=x onerror=alert(1)>{x}.");
    expect(document.querySelector(".typeGood, .typeBad, #typeans")).toBeNull();
  });

  it("a failed comparison still reveals, with the plain message", async () => {
    const t = await mount();
    t.api.typedAnswer = () => Promise.reject(new Error("no"));
    typeIn(frameOf("active").win, "x", true);
    await flush();
    expect(good()).toHaveFocus();
    expect(status()).toHaveTextContent(/^Answer shown$/);
  });

  it("ignores the prefetched card's frame, and any frame once the answer is shown", async () => {
    const t = await mount();
    typeIn(frameOf("next").win, "early", true);
    await flush();
    expect(t.session.getSnapshot().phase).toBe("question");
    typeIn(frameOf("active").win, "mine", true);
    await flush();
    typeIn(frameOf("active").win, "late", true);
    await flush();
    expect(t.compared.map((c) => c.typed)).toEqual(["mine"]);
    expect(t.answers).toHaveLength(0);
  });

  // The comparison is quadratic, so a script must not be able to hand the core a huge text.
  it("a forged text over 10,000 characters is dropped: not kept, compared or revealed", async () => {
    const t = await mount();
    typeIn(frameOf("active").win, "mine");
    typeIn(frameOf("active").win, "x".repeat(10_001));
    typeIn(frameOf("active").win, "x".repeat(10_001), true);
    await flush();
    expect(t.session.getSnapshot().phase).toBe("question");
    fireEvent.click(showAnswer());
    await flush();
    expect(t.compared.map((c) => c.typed)).toEqual(["mine"]);
  });

  // The core's rules for the tokens (STUDY-WIRE A1 report).
  it.each<[string, string, TypedAnswer["tokens"], string]>([
    ["nothing to compare", "x", [], "Answer shown"],
    [
      "one good run, whatever its case or marks",
      "cafe",
      [{ good: "café" }],
      "Answer shown. Correct.",
    ],
    [
      "one missed run: nothing usable typed",
      "\u0301",
      [{ missed: "é" }],
      "Answer shown. The answer is é.",
    ],
    [
      "wrong: the expected text is good + missed, the typed text what was sent",
      "PARI",
      [{ good: "Pari" }, { missed: "s" }],
      "Answer shown. You typed PARI. The answer is Paris.",
    ],
  ])("status from the tokens: %s", async (_name, typed, tokens, text) => {
    const t = await mount();
    t.api.typedAnswer = (html) => Promise.resolve({ html, tokens });
    typeIn(frameOf("active").win, typed, true);
    await flush();
    expect(status().textContent).toBe(text);
  });

  // T1: revealing moves focus from the card to Good, so what the user goes on typing would grade,
  // bury or delete. No script may cause that.
  it.each([
    ["with a box", [1, 2, 3]],
    ["without a box", []],
  ])("a forged submit on a card %s neither reveals nor moves focus", async (_name, typeCards) => {
    const t = await mount({ typeCards });
    const focused = document.activeElement;
    forgeSubmit(frameOf("active").win, "forged");
    await flush();
    expect(t.session.getSnapshot().phase).toBe("question");
    expect(document.activeElement).toBe(focused);
    expect(showAnswer()).toBeEnabled();
  });

  it("a key in the card outside the box may reveal, but the focus stays in the card", async () => {
    const t = await mount();
    const { el, win } = frameOf("active");
    ports.get(win)?.(" ");
    await flush();
    expect(t.session.getSnapshot().phase).toBe("answer");
    expect(document.activeElement).toBe(el);
  });

  describe("keys that reach the app though the focus was last in the card", () => {
    /** jsdom fires no focus event here for a frame; browsers at least blur the window. */
    const cardHasFocus = () => {
      act(() => {
        frameOf("active").el.focus();
        window.dispatchEvent(new Event("blur"));
      });
    };
    const pressPage = (key: string) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => {
        document.body.dispatchEvent(e);
      });
      return e;
    };
    it("act on nothing, and the card gets the focus back", async () => {
      const t = await mount();
      cardHasFocus();
      const asked = t.active().focusAsked();
      const later = vi.fn();
      window.addEventListener("keydown", later);
      expect(pressPage(" ").defaultPrevented).toBe(true);
      window.removeEventListener("keydown", later);
      await flush();
      expect(later).not.toHaveBeenCalled(); // nor does the app's own keyboard layer see it
      expect(t.session.getSnapshot().phase).toBe("question");
      expect(document.activeElement).toBe(frameOf("active").el);
      expect(t.active().focusAsked()).toBe(asked + 1);
    });

    it("work once the user has clicked the page or moved to a control", async () => {
      const t = await mount();
      cardHasFocus();
      fireEvent.pointerDown(document.body);
      pressPage(" ");
      await flush();
      expect(t.session.getSnapshot().phase).toBe("answer");
    });

    it("work after a press with no pointer, as some screen readers make", async () => {
      const t = await mount();
      cardHasFocus();
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      pressPage(" ");
      await flush();
      expect(t.session.getSnapshot().phase).toBe("answer");
    });

    it("work on the error screen: no card is left to take them", async () => {
      const t = await mount();
      cardHasFocus();
      t.api.fail.answer = true;
      act(() => {
        t.session.reveal();
      });
      await flush();
      act(() => {
        t.session.answer("good");
      });
      await flush();
      expect(t.session.getSnapshot().phase).toBe("error");
      const later = vi.fn();
      window.addEventListener("keydown", later);
      expect(pressPage("Escape").defaultPrevented).toBe(false);
      window.removeEventListener("keydown", later);
      expect(later).toHaveBeenCalledOnce();
    });

    it("Tab still leaves the card", async () => {
      await mount();
      cardHasFocus();
      expect(pressPage("Tab").defaultPrevented).toBe(false);
    });

    it("an ordinary card's keys are untouched", async () => {
      const t = await mount({ typeCards: [] });
      cardHasFocus();
      pressPage(" ");
      await flush();
      expect(t.session.getSnapshot().phase).toBe("answer");
    });
  });

  it("a card without a box takes no ↩ from its port either", async () => {
    const t = await mount({ typeCards: [] });
    typeIn(frameOf("active").win, "x", true);
    await flush();
    expect(t.session.getSnapshot().phase).toBe("question");
  });

  it("↩ still held when focus reaches Good does not grade", async () => {
    const t = await mount();
    // The user's last input to the page itself was a click (they opened Study with the mouse).
    fireEvent.pointerDown(document.body);
    typeIn(frameOf("active").win, "x", true);
    await flush();
    const held = fireEvent.keyDown(good(), { key: "Enter", repeat: true });
    expect(held).toBe(false); // prevented, so the browser presses nothing
    await flush();
    expect(t.answers).toHaveLength(0);
  });

  describe("focus goes to the box", () => {
    it("on the first card once it is drawn, and on the next one after a grade", async () => {
      const t = await mount();
      expect(document.activeElement).toBe(frameOf("active").el);
      expect(t.active().focusAsked()).toBe(1);
      typeIn(frameOf("active").win, "x", true);
      await flush();
      fireEvent.click(good());
      await flush();
      expect(document.activeElement).toBe(frameOf("active").el);
      expect(t.active().focusAsked()).toBe(1);
    });

    // The app puts focus on a new screen's hidden heading (seen in the e2e run): nobody is using it.
    // CCR-USER-GESTURE: WebKit refuses the focus; only the question on stage may ask the native side.
    it("a refused focus asks for a user gesture only from the question on stage", async () => {
      const ask = vi
        .spyOn(commands, "windowsUserGesture")
        .mockResolvedValue({ status: "ok", data: null });
      await mount();
      const refuse = (win: Window) => {
        post(win, { v: 1, type: "focusRefused" });
      };
      refuse(frameOf("next").win);
      expect(ask).not.toHaveBeenCalled();
      const { win } = frameOf("active");
      refuse(win);
      refuse(win);
      expect(ask.mock.calls).toEqual([[]]);
      typeIn(win, "x", true);
      await flush();
      refuse(win);
      fireEvent.click(good());
      await flush();
      refuse(win); // it has left
      expect(ask).toHaveBeenCalledOnce();
      refuse(frameOf("active").win);
      expect(ask).toHaveBeenCalledTimes(2);
    });

    it("a card without a box never asks for one, whatever its script sends", async () => {
      const ask = vi.spyOn(commands, "windowsUserGesture");
      await mount({ typeCards: [] });
      post(frameOf("active").win, { v: 1, type: "focusRefused" });
      expect(ask).not.toHaveBeenCalled();
    });

    it("from the screen's heading, where opening Study left it", async () => {
      const heading = document.createElement("h1");
      heading.tabIndex = -1;
      const t = await mount({
        before: () => {
          document.body.append(heading);
          heading.focus();
        },
      });
      expect(t.active().focusAsked()).toBe(1);
      expect(document.activeElement).toBe(frameOf("active").el);
      heading.remove();
    });

    it("not away from a control the user is on", async () => {
      const t = await mount({
        before: () => {
          act(() => {
            screen.getByRole("button", { name: "End Session" }).focus();
          });
        },
      });
      expect(screen.getByRole("button", { name: "End Session" })).toHaveFocus();
      expect(t.active().focusAsked()).toBe(0);
    });

    describe("on the card that comes after an action from the ••• menu", () => {
      const more = () => screen.getByRole("button", { name: "More actions" });
      const buryApi = (f: { current: Awaited<ReturnType<typeof mount>> | null }) =>
        ({
          ...ipcReviewerActions,
          schedulerBuryOrSuspend: () => {
            f.current?.queue.shift();
            return Promise.resolve({
              status: "ok",
              data: { output: null, op: "bury", changes: {}, undoStep: 1 },
            });
          },
        }) as unknown as ReviewerActionsApi;
      const start = async () => {
        const f: Parameters<typeof buryApi>[0] = { current: null };
        const t = await mount({ actionsApi: buryApi(f) });
        f.current = t;
        return t;
      };
      const bury = async () => {
        const menu = await screen.findByRole("menu", { name: "More actions" });
        return within(menu).getByRole("menuitem", { name: /^Bury Card/ });
      };
      const nextCard = async (t: Awaited<ReturnType<typeof mount>>, seq: number) => {
        await waitFor(() => {
          expect(screen.queryByRole("menu")).toBeNull();
          expect(t.session.getSnapshot()).toMatchObject({ phase: "question" });
          expect(t.session.getSnapshot().shownSeq).toBeGreaterThan(seq);
        });
        t.active().draw();
        await flush();
      };

      it("picked with the mouse", async () => {
        const t = await start();
        const user = userEvent.setup();
        await user.click(more());
        await user.click(await bury());
        await nextCard(t, 1);
        await waitFor(() => {
          expect(document.activeElement).toBe(frameOf("active").el);
        });
      });

      it("picked with the keyboard", async () => {
        const t = await start();
        const user = userEvent.setup();
        act(() => {
          screen.getByRole("button", { name: "End Session" }).focus();
        });
        while (document.activeElement !== more()) await user.tab();
        await user.keyboard("{Enter}");
        const item = await bury();
        act(() => {
          item.focus();
        });
        await user.keyboard("{Enter}");
        await nextCard(t, 1);
        await waitFor(() => {
          expect(document.activeElement).toBe(frameOf("active").el);
        });
      });

      it("but not away from a control the user reached with Tab, nor from a text field", async () => {
        const t = await start();
        const user = userEvent.setup();
        act(() => {
          screen.getByRole("button", { name: "End Session" }).focus();
        });
        await user.tab();
        const reached = document.activeElement;
        expect(reached).not.toBe(frameOf("active").el);
        await act(() => t.session.start());
        await nextCard(t, 1);
        expect(document.activeElement).toBe(reached);

        const field = document.createElement("input");
        document.body.append(field);
        await user.click(field);
        await act(() => t.session.start());
        await nextCard(t, 2);
        expect(field).toHaveFocus();
        field.remove();
      });
    });

    // The palette that ran "Study Now", or the time-limit sheet, may still have the focus when the
    // card is drawn: the box waits for it to close, and then for focus to come back here.
    it.each([
      ["dialog", {}],
      ["dialog", { "data-command-palette": "" }],
      ["alertdialog", {}],
    ])("not from under an open %s %o, but once it has closed", async (role, attrs) => {
      const dialog = document.createElement("div");
      const inside = document.createElement("button");
      dialog.append(inside);
      dialog.setAttribute("role", role);
      for (const [k, v] of Object.entries(attrs)) dialog.setAttribute(k, v);
      const t = await mount({
        before: () => {
          document.body.append(dialog);
          inside.focus();
        },
      });
      expect(inside).toHaveFocus();
      expect(t.active().focusAsked()).toBe(0);
      // Closing: it plays its exit while focus is already back in the reviewer.
      dialog.setAttribute("data-closed", "");
      act(() => {
        showAnswer().focus();
      });
      await vi.waitFor(() => {
        expect(t.active().focusAsked()).toBe(1);
      });
      expect(document.activeElement).toBe(frameOf("active").el);
      dialog.remove();
    });

    it("a card revealed while a dialog had the focus is left alone afterwards", async () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      const t = await mount({
        before: () => {
          document.body.append(dialog);
        },
      });
      act(() => {
        t.session.reveal();
      });
      await flush();
      dialog.remove();
      act(() => {
        good().focus();
      });
      await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
      expect(t.active().focusAsked()).toBe(0);
      expect(good()).toHaveFocus();
    });

    it("never for a card without a box: the page keeps the focus and the keys", async () => {
      const t = await mount({ typeCards: [] });
      expect(t.active().focusAsked()).toBe(0);
      expect(document.activeElement).toBe(document.body);
      await userEvent.setup().keyboard(" ");
      expect(t.session.getSnapshot().phase).toBe("answer");
      expect(document.activeElement).toBe(document.body);
      expect(status()).toHaveTextContent(/^Answer shown$/);
      expect(t.compared).toEqual([]);
    });
  });
});
