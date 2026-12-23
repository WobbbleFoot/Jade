// WIRE-IGNORE-ACCENTS: a config op that flips "ignore accents in search" re-runs the Browser's
// search exactly once; a config op that changes nothing the search reads re-runs nothing.
import { QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen } from "@testing-library/react";
import { renderThemed } from "../../design/testing";
import { commands, type OpChanges } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { applyChanges, createQueryClient } from "../../ipc/queries";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { BROWSER_VIEW_KEY } from "./view-prefs";

const CONFIG_ONLY: OpChanges = {
  cards: false,
  notes: false,
  decks: false,
  tags: false,
  notetypes: false,
  config: true,
  deckConfig: false,
  studyQueues: false,
  browserTable: false,
  noteText: false,
  mtime: true,
};

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
  localStorage.removeItem(BROWSER_VIEW_KEY);
});

/** Lets pending fetches and their effects settle. */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  });
};

async function mount() {
  const client = createQueryClient();
  const search = vi.fn(commands.browserSearchPage);
  const api: BrowserApi = { ...commands, browserSearchPage: search };
  renderThemed(
    <QueryClientProvider client={client}>
      <Browser api={api} storage={null} />
    </QueryClientProvider>,
  );
  await screen.findAllByRole("row");
  await settle();
  return { client, search };
}

describe("Browser re-search on a config change", () => {
  it("re-runs the search once when ignoreAccentsInSearch changes", async () => {
    const { client, search } = await mount();
    const before = search.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    await commands.configSetBool("ignoreAccentsInSearch", true);
    await act(async () => {
      await applyChanges(client, CONFIG_ONLY);
    });
    await settle();
    expect(search.mock.calls.length - before).toBe(1);
    // A first-page search (a new generation), not a loop: nothing more follows.
    expect(search.mock.calls.at(-1)?.[4]).toBe(0);
    await settle();
    expect(search.mock.calls.length - before).toBe(1);
  });

  it("does not search again for a config change the search doesn't read", async () => {
    const { client, search } = await mount();
    const before = search.mock.calls.length;
    await commands.configSetJson("someUiKey", 1, true);
    await act(async () => {
      await applyChanges(client, CONFIG_ONLY);
    });
    await settle();
    expect(search.mock.calls.length).toBe(before);
  });
});
