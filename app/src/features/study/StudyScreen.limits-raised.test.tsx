// OPTIONS-WINDOW-a (#28): Custom Study raised today's limit. From the end screen the session goes
// on with the cards that are now due; mid-session the card on show stays.
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { renderThemed } from "../../design/testing";
import { mockCommands } from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { studySummaryHandlers } from "../../ipc/mock/scenarios/study-summary";
import { StudyScreen } from "./StudyScreen";
import { fakeApi, fakeCard } from "./test-fixtures";

const settled = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });

/** Study over `cards` cards in a frame that has already counted `before` raises. */
async function mount(cards: number, before = 0) {
  const { handlers } = buildMockHandlers("typical");
  const summary = vi.fn(studySummaryHandlers("default").studySessionSummary);
  mockCommands({
    ...handlers,
    ...studySummaryHandlers("default"),
    studySessionSummary: summary,
  });
  const f = fakeApi(cards);
  function Host() {
    const [raised, setRaised] = useState(before);
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setRaised((n) => n + 1);
          }}
        >
          raise
        </button>
        <StudyScreen deckName="Spanish" api={f.api} limitsRaised={raised} />
      </>
    );
  }
  renderThemed(<Host />);
  await settled();
  const raise = async () => {
    fireEvent.click(screen.getByRole("button", { name: "raise" }));
    await settled();
  };
  return { f, raise, summary };
}

const end = () => screen.queryByRole("heading", { level: 2, name: "Session complete" });
const showAnswer = () => screen.queryByRole("button", { name: /Show Answer/ });

afterEach(() => {
  clearMocks();
});

describe("today's limits were raised", () => {
  it("the end screen gives way to the card that is due now", async () => {
    const t = await mount(0);
    expect(end()).toBeInTheDocument();
    t.f.queue.push(fakeCard(7, "new"));
    await t.raise();
    expect(showAnswer()).toBeInTheDocument();
    expect(end()).toBeNull();
  });

  it("mid-session nothing restarts: the revealed answer stays", async () => {
    const t = await mount(2);
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    await settled();
    expect(showAnswer()).toBeNull();
    const reads = t.f.calls.queuedCards;
    await t.raise();
    expect(t.f.calls.queuedCards).toBe(reads);
    expect(showAnswer()).toBeNull();
    expect(end()).toBeNull();
  });

  it("still nothing due: the end screen again, with its numbers read anew, and a later raise works", async () => {
    const t = await mount(0);
    const reads = t.summary.mock.calls.length;
    await t.raise();
    expect(end()).toBeInTheDocument();
    expect(t.summary.mock.calls.length).toBeGreaterThan(reads);
    t.f.queue.push(fakeCard(7, "new"));
    await t.raise();
    expect(showAnswer()).toBeInTheDocument();
  });

  it("a raise from before this visit restarts nothing", async () => {
    const t = await mount(0, 3);
    expect(t.f.calls.queuedCards).toBe(1);
    expect(end()).toBeInTheDocument();
  });
});
