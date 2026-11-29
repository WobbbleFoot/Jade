/**
 * RTL-DS: user text (deck and tag names) next to interface text must be isolated, so a name in one
 * direction cannot reorder the text around it in the other (Unicode bidi; TRANSLATING.md).
 * jsdom has no layout, so the check is the isolation itself: the name sits alone inside a <bdi>.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandPalette } from "../app-frame/CommandPalette";
import { SearchField, Sidebar } from "./primitives";
import { renderThemed } from "./testing";

const ARABIC = "مفردات الطب";
const LATIN = "Biology (2024)";

function expectIsolated(el: HTMLElement, name: string) {
  const node = [...el.querySelectorAll("bdi")].find((b) => b.textContent === name);
  expect(node, `"${name}" is wrapped in <bdi>`).toBeDefined();
}

describe("mixed-direction user text", () => {
  it("isolates deck names in the sidebar, in both directions", () => {
    renderThemed(
      <Sidebar
        label="Library"
        selectedId={null}
        onSelect={() => undefined}
        defaultExpanded={["decks"]}
        nodes={[
          {
            id: "decks",
            label: ARABIC,
            section: true,
            children: [
              { id: "bio", label: LATIN },
              { id: "ar", label: ARABIC },
            ],
          },
        ]}
      />,
    );
    const tree = screen.getByRole("tree", { name: "Library" });
    expectIsolated(tree, ARABIC);
    expectIsolated(tree, LATIN);
    // Every label (the section header and both rows) is isolated, not only these two.
    expect(tree.querySelectorAll("bdi")).toHaveLength(3);
  });

  it("isolates search recents", async () => {
    const user = userEvent.setup();
    renderThemed(
      <SearchField
        aria-label="Search"
        clearLabel="Clear"
        onSearch={() => undefined}
        recents={[`tag:${ARABIC}`]}
        recentsLabel="Recent searches"
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Search" }));
    const list = await screen.findByRole("listbox", { name: "Recent searches" });
    expectIsolated(list, `tag:${ARABIC}`);
  });

  it("isolates palette item titles", () => {
    render(
      <CommandPalette
        open
        onOpenChange={() => undefined}
        recentsStorage={null}
        getItems={() => [
          { id: "go:a", title: `Go to ${ARABIC}`, group: "navigation", run: () => undefined },
          { id: "go:b", title: ARABIC, group: "navigation", run: () => undefined },
        ]}
      />,
    );
    const list = screen.getByRole("listbox");
    expectIsolated(list, `Go to ${ARABIC}`);
    expectIsolated(list, ARABIC);
  });
});
