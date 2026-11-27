// Study route entry: the scope handed over by Today ("Study All", A-P11.01) reaches the core command.
import { act, screen } from "@testing-library/react";
import { renderThemed } from "../../design/testing";
import { peekStudyScope, requestStudyScope } from "./scope";
import type { StudyScope } from "./scope";
import { StudyScreen } from "./StudyScreen";
import { fakeApi } from "./test-fixtures";

async function mount() {
  const f = fakeApi(2);
  const scopes: (StudyScope | undefined)[] = [];
  const api = {
    ...f.api,
    queuedCards: (limit: number, scope?: StudyScope) => {
      scopes.push(scope);
      return f.api.queuedCards(limit, scope);
    },
  };
  renderThemed(<StudyScreen deckName="Spanish" api={api} />);
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
  return scopes;
}

describe("StudyScreen scope", () => {
  afterEach(() => {
    requestStudyScope("currentDeck");
  });

  it("asks the core for the whole collection after Study All, and names it", async () => {
    requestStudyScope("collection");
    const scopes = await mount();
    expect(scopes.length).toBeGreaterThan(0);
    expect(new Set(scopes)).toEqual(new Set(["collection"]));
    expect(screen.getByText("All decks")).toBeInTheDocument();
    // One-shot: the next session goes back to the current deck.
    expect(peekStudyScope()).toBe("currentDeck");
  });

  it("studies the current deck by default", async () => {
    const scopes = await mount();
    expect(new Set(scopes)).toEqual(new Set(["currentDeck"]));
    expect(screen.getByText("Spanish")).toBeInTheDocument();
  });
});
