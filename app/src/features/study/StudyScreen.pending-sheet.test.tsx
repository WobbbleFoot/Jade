// A sheet that is opening is already modal. The edit sheet is a lazy chunk, so between the click
// (or `e`) and its dialog mounting there is no dialog in the DOM and focus is on <body>: a key
// pressed then must not reveal or answer the card behind. The chunk is held pending here, so the
// gap is permanent and the test needs no load to hit it.
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { mockCommands } from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { createCommandBus, installCommandBus } from "../../platform";
import { StudyScreen } from "./StudyScreen";
import { fakeApi } from "./test-fixtures";

vi.mock("../editor/EditNoteSheet", () => new Promise(() => undefined));

const REAL_CARD = 1_790_000_001_001;

function setup() {
  const { handlers } = buildMockHandlers("typical");
  mockCommands({ ...handlers, statsCard: () => handlers.statsCard({ cardId: REAL_CARD }) });
  const bus = createCommandBus();
  const off = installCommandBus(bus, { platform: "linux", tauri: false });
  const f = fakeApi(3);
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <StudyScreen deckName="Spanish" api={f.api} />
    </CommandBusContext.Provider>,
  );
  return { off, answers: f.answers, user: userEvent.setup() };
}
const settled = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

describe("keys while the edit sheet is still loading", { timeout: 30_000 }, () => {
  beforeAll(async () => {
    await import("../card-info/CardInfoSheet");
  });
  afterEach(() => {
    clearMocks();
  });

  it("E, then Space and 1: the card behind is neither revealed nor answered", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("e");
    await t.user.keyboard(" ");
    await t.user.keyboard("1");
    await settled();
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    expect(t.answers).toEqual([]);
    t.off();
  });

  it("Card Info, Edit Note, then Space and 1: the card behind is neither revealed nor answered", async () => {
    const t = setup();
    await settled();
    await t.user.keyboard("i");
    await t.user.click(await screen.findByRole("button", { name: "Edit Note" }));
    await settled();
    await t.user.keyboard(" ");
    await t.user.keyboard("1");
    await settled();
    expect(screen.getByRole("button", { name: /Show Answer/, hidden: true })).toBeInTheDocument();
    expect(t.answers).toEqual([]);
    t.off();
  });
});
