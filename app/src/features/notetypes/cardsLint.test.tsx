/**
 * The Cards tab's lint banner shows core's `templateIssues` (NOTETYPE-LINT-CORE part b). The
 * lint rules themselves are tested in Rust (`crates/core/src/notetype/lint_tests.rs`); these tests
 * cover the wiring: which card type and side, the names, the answer kept (mounted) while a newer
 * check is pending, and no answer once the card types change under it or a check fails.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type CardTypeIssues, commands, type Notetype } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";

/** "Basic (and reversed card)": two card types, Card 1 and Card 2. */
const REVERSED = 1_700_000_000_002;
type Check = typeof commands.notetypesCheckDraft;

// jsdom has no layout: the template editor asks for rects when the test types in it.
beforeAll(() => {
  const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
});

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

const withApi = (over: Partial<NotetypesApi>): NotetypesApi => ({ ...commands, ...over });
/** Text without the bidi isolates names are wrapped in. */
const plain = (el: HTMLElement) => el.textContent.replace(/[\u2068\u2069]/g, "");
const banner = () => screen.queryByRole("status", { name: "Template problems" });
/** The banner's items as plain text (empty when there's no banner). */
const shown = () => {
  const b = banner();
  return b ? within(b).queryAllByRole("listitem").map(plain) : [];
};

/**
 * The mock's check with `templateIssues` replaced by `issues(draft)`. While held, calls wait for
 * `release()`; `fail` makes the next calls refuse.
 */
function lintCheck(issues: (draft: Notetype) => CardTypeIssues[]) {
  const pending: (() => void)[] = [];
  const state = { holding: false, fail: false };
  const answer: Check = async (o, d) => {
    if (state.fail) return { status: "error", error: { kind: "Db", message: "boom" } };
    const r = await commands.notetypesCheckDraft(o, d);
    return r.status === "ok" ? { status: "ok", data: { ...r.data, templateIssues: issues(d) } } : r;
  };
  const fn = vi.fn<Check>((o, d) => {
    if (!state.holding) return answer(o, d);
    return new Promise((resolve, reject) => {
      pending.push(() => {
        answer(o, d).then(resolve, reject);
      });
    });
  });
  return {
    fn,
    state,
    release: () => {
      state.holding = false;
      for (const go of pending.splice(0)) go();
    },
    settled: () => Promise.allSettled(fn.mock.results.map((r) => r.value as Promise<unknown>)),
  };
}

const openCards = async () => {
  await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
  await screen.findByRole("textbox", { name: /Front Template of Card 1/ }, { timeout: 5000 });
};

describe("template lint from core (NOTETYPE-LINT-CORE)", () => {
  it("shows the issues of the selected card type and side, none on Styling", async () => {
    const check = lintCheck(() => [
      { front: [{ kind: "unknownField", name: "OneFront" }], back: [{ kind: "unclosedTag" }] },
      { front: [{ kind: "unclosedSection", name: "TwoFront", sigil: "#" }], back: [] },
    ]);
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual(["There’s no field called “OneFront”."]);
    });
    await userEvent.click(screen.getByRole("tab", { name: "Back" }));
    await waitFor(() => {
      expect(shown()).toEqual(["A {{ isn’t closed with }}."]);
    });
    await userEvent.click(screen.getByRole("tab", { name: "Styling" }));
    expect(banner()).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Front" }));
    await userEvent.click(screen.getByRole("textbox", { name: "Card type name: Card 2" }));
    await waitFor(() => {
      expect(shown()).toEqual(["{{#TwoFront}} is missing its {{/TwoFront}}."]);
    });
    await userEvent.click(screen.getByRole("tab", { name: "Back" }));
    expect(banner()).not.toBeInTheDocument();
  });

  it("names the twin card type, and leaves out a twin it can't name", async () => {
    const check = lintCheck(() => [
      {
        front: [
          { kind: "duplicateFront", other: 1 },
          { kind: "duplicateFront", other: 4 },
        ],
        back: [],
      },
      { front: [], back: [] },
    ]);
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual([
        "This front is the same as the front of “Card 2”. Each card type needs its own front.",
      ]);
    });
  });

  it("says which section a wrong close was expected to close", async () => {
    const check = lintCheck(() => [
      { front: [{ kind: "unexpectedClose", name: "B", expected: "A" }], back: [] },
      { front: [], back: [] },
    ]);
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual(["Found {{/B}} where {{/A}} was expected."]);
    });
  });

  // The Browser question isn't lint input, so the answer still fits the draft after this edit.
  it("keeps the answer while a check is pending, and hides it when one fails", async () => {
    let issue = "First";
    const check = lintCheck(() => [
      { front: [{ kind: "unknownField", name: issue }], back: [] },
      { front: [], back: [] },
    ]);
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual(["There’s no field called “First”."]);
    });
    await userEvent.click(screen.getByRole("button", { name: "Browser appearance" }));
    const browserFront = await screen.findByRole("textbox", { name: "Browser question" });

    check.state.holding = true;
    issue = "Second";
    const calls = check.fn.mock.calls.length;
    await userEvent.type(browserFront, "x");
    await waitFor(() => {
      expect(check.fn.mock.calls.length).toBeGreaterThan(calls);
    });
    expect(shown()).toEqual(["There’s no field called “First”."]);
    check.release();
    await waitFor(() => {
      expect(shown()).toEqual(["There’s no field called “Second”."]);
    });

    // A failed check hides the banner: it can't say whether the old answer still holds.
    check.state.fail = true;
    issue = "Third";
    await userEvent.type(browserFront, "y");
    await check.settled();
    expect(shown()).toEqual([]);
  });

  // Typing in Front must not unmount the banner: screen readers would re-announce it each pause.
  it("keeps the banner mounted while typing in the front, until the new answer", async () => {
    let issue = "First";
    const check = lintCheck(() => [
      { front: [{ kind: "unknownField", name: issue }], back: [] },
      { front: [], back: [] },
    ]);
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual(["There’s no field called “First”."]);
    });
    const before = banner();
    check.state.holding = true;
    issue = "Second";
    const calls = check.fn.mock.calls.length;
    await userEvent.type(screen.getByRole("textbox", { name: /Front Template of Card 1/ }), "x");
    await waitFor(() => {
      expect(check.fn.mock.calls.length).toBeGreaterThan(calls);
    });
    expect(banner()).toBe(before);
    expect(shown()).toEqual(["There’s no field called “First”."]);
    check.release();
    await waitFor(() => {
      expect(shown()).toEqual(["There’s no field called “Second”."]);
    });
    expect(banner()).toBe(before);
  });

  it("isolates a whole template token, so a copied token is valid template text", async () => {
    const check = lintCheck(() => [
      { front: [{ kind: "unclosedSection", name: "X", sigil: "#" }], back: [] },
      { front: [], back: [] },
    ]);
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual(["{{#X}} is missing its {{/X}}."]);
    });
    const raw = within(screen.getByRole("status", { name: "Template problems" })).getByRole(
      "listitem",
    ).textContent;
    expect(raw).toBe("\u2068{{#X}}\u2069 is missing its \u2068{{/X}}\u2069.");
  });

  it("quotes an unclosed inverted section as written (LINT-INVERTED-SIGIL)", async () => {
    const check = lintCheck(() => [
      { front: [{ kind: "unclosedSection", name: "X", sigil: "^" }], back: [] },
      { front: [], back: [] },
    ]);
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual(["{{^X}} is missing its {{/X}}."]);
    });
    const raw = within(screen.getByRole("status", { name: "Template problems" })).getByRole(
      "listitem",
    ).textContent;
    // The copied token is the opener the user typed.
    expect(raw).toBe("\u2068{{^X}}\u2069 is missing its \u2068{{/X}}\u2069.");
  });

  /** Card 1's front has an unknown field, Card 2 is clean (by name, wherever they sit). */
  const oneIsWrong = (d: Notetype): CardTypeIssues[] =>
    d.templates.map((t) => ({
      front: t.name === "Card 1" ? [{ kind: "unknownField", name: "One" }] : [],
      back: [],
    }));

  /** Opens Cards and selects the clean Card 2: no banner. */
  const onCard2 = async (check: ReturnType<typeof lintCheck>) => {
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual(["There’s no field called “One”."]);
    });
    await userEvent.click(screen.getByRole("textbox", { name: "Card type name: Card 2" }));
    await waitFor(() => {
      expect(banner()).not.toBeInTheDocument();
    });
  };

  it("shows no stale banner while the check after a delete is pending", async () => {
    const check = lintCheck(oneIsWrong);
    await onCard2(check);
    check.state.holding = true;
    const calls = check.fn.mock.calls.length;
    // Card 2 becomes card type 0, whose old entry is Card 1's.
    await userEvent.click(screen.getByRole("button", { name: "Delete card type Card 1" }));
    await waitFor(() => {
      expect(check.fn.mock.calls.length).toBeGreaterThan(calls);
    });
    expect(shown()).toEqual([]);
    check.release();
    await check.settled();
    expect(shown()).toEqual([]);
  });

  it("shows no wrong twin while the check after a reorder is pending", async () => {
    const check = lintCheck((d) =>
      d.templates.map((t) => ({
        front:
          t.name === "Card 1"
            ? [{ kind: "duplicateFront", other: d.templates.findIndex((x) => x.name === "Card 2") }]
            : [],
        back: [],
      })),
    );
    renderThemed(
      <NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} initialId={REVERSED} />,
    );
    await openCards();
    await waitFor(() => {
      expect(shown()).toEqual([
        "This front is the same as the front of “Card 2”. Each card type needs its own front.",
      ]);
    });
    await userEvent.click(screen.getByRole("textbox", { name: "Card type name: Card 2" }));
    await waitFor(() => {
      expect(banner()).not.toBeInTheDocument();
    });
    check.state.holding = true;
    const calls = check.fn.mock.calls.length;
    // Card 2 moves to 0 and stays selected; the old entry 0 is Card 1's, naming card type 1.
    await userEvent.click(screen.getByRole("button", { name: "Move Card 2 up" }));
    await waitFor(() => {
      expect(check.fn.mock.calls.length).toBeGreaterThan(calls);
    });
    expect(shown()).toEqual([]);
    check.release();
    await check.settled();
    expect(shown()).toEqual([]);
  });

  it("drops the old answer when the check after an edit fails", async () => {
    const check = lintCheck(oneIsWrong);
    await onCard2(check);
    check.state.fail = true;
    await userEvent.click(screen.getByRole("button", { name: "Delete card type Card 1" }));
    await check.settled();
    expect(shown()).toEqual([]);
  });
});
