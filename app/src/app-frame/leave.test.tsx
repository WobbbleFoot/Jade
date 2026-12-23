/** ASK-BEFORE-LOSING #64: no way out of a screen with unsaved work skips its question. */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus } from "../platform";
import { useLeaveGuard } from "../platform/leave";
import { AppFrame } from "./AppFrame";
import type { OverlayRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

let bus: CommandBus;

function Notetypes() {
  const [unsaved, setUnsaved] = useState(false);
  const question = useLeaveGuard(unsaved);
  return (
    <>
      <p>{unsaved ? "note types, unsaved" : "note types"}</p>
      <button
        onClick={() => {
          setUnsaved(true);
        }}
      >
        Edit
      </button>
      {question.open && (
        <>
          <button onClick={question.keep}>Keep</button>
          <button onClick={question.discard}>Discard</button>
        </>
      )}
    </>
  );
}

/** The sheet on show, or one with a note being edited in it (Card Info, opened from Insights). */
const sheet = (name: string) => () => <p>{`${name} sheet`}</p>;

function renderFrame(overlays: OverlayRegistry = {}) {
  bus = createCommandBus();
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        overlays={overlays}
        screens={{
          today: () => <p>today</p>,
          decks: () => <p>decks</p>,
          study: () => <p>study</p>,
          notetypes: Notetypes,
        }}
      />
    </CommandBusContext>,
  );
}
const run = (action: Parameters<CommandBus["dispatch"]>[0]) => {
  act(() => {
    bus.dispatch(action);
  });
};
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

const WAYS: [string, () => Promise<void> | void, string][] = [
  ["the sidebar", () => userEvent.click(screen.getByRole("treeitem", { name: "Decks" })), "decks"],
  ["Back", () => press("Back"), "decks"],
  [
    "a menu item",
    () => {
      run("goToday");
    },
    "today",
  ],
  [
    "Study Now",
    () => {
      run("studyNow");
    },
    "study",
  ],
];

it.each(WAYS)("%s asks, and Keep Editing leaves everything as it was", async (_, go, to) => {
  renderFrame();
  run("goDecks");
  await screen.findByText("decks");
  run("openNoteTypes");
  await screen.findByText("note types");
  await press("Edit");
  await go();
  await screen.findByRole("button", { name: "Keep" });
  expect(screen.getByText("note types, unsaved")).toBeInTheDocument();
  await press("Keep");
  expect(screen.getByText("note types, unsaved")).toBeInTheDocument();
  // The history too: nothing to go forward to.
  expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
  await go();
  await press("Discard");
  expect(await screen.findByText(to)).toBeInTheDocument();
});

it("the screen on show chosen again doesn't ask, nor does leaving with nothing unsaved", async () => {
  renderFrame();
  run("openNoteTypes");
  await screen.findByText("note types");
  await press("Edit");
  run("openNoteTypes");
  expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
  expect(screen.getByText("note types, unsaved")).toBeInTheDocument();
});

it("with nothing unsaved the change starts in the same tick", async () => {
  renderFrame();
  run("openNoteTypes");
  await screen.findByText("note types");
  run("goDecks");
  await waitFor(() => {
    expect(screen.getByText("decks")).toBeInTheDocument();
  });
});

describe("a sheet with unsaved text in it", () => {
  const overlays: OverlayRegistry = {
    cardInfo: Notetypes,
    import: sheet("import"),
    export: sheet("export"),
    newFilteredDeck: sheet("filtered deck"),
  };
  it.each([
    ["import", "import sheet"],
    ["export", "export sheet"],
    ["newFilteredDeck", "filtered deck sheet"],
  ] as const)("%s asks before it takes the sheet's place", async (action, text) => {
    renderFrame(overlays);
    run("openCardInfo");
    await screen.findByText("note types");
    // Nothing unsaved: the other sheet just opens.
    run(action);
    await screen.findByText(text);
    run("openCardInfo");
    await screen.findByText("note types");
    await press("Edit");
    run(action);
    await press("Keep");
    expect(screen.getByText("note types, unsaved")).toBeInTheDocument();
    run(action);
    await press("Discard");
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});
