import { render, screen } from "@testing-library/react";
import { Tile, TILE, TILE_ON_SHEET, TILE_PADDING, TILE_SURFACE } from "./Tile";

describe("Tile (DESIGN_SYSTEM §3)", () => {
  it("is a flat surface on the page: tile colour, the tile radius, no border and no shadow", () => {
    render(<Tile>content</Tile>);
    const tile = screen.getByText("content");
    expect(tile).toHaveAttribute("data-tile", "");
    expect(tile).toHaveClass("rounded-xl", "bg-content", "p-6");
    expect(tile.className).not.toMatch(/\bshadow-|\bborder\b/);
  });

  it("is the tile radius on the shared surface, which has no radius of its own", () => {
    expect(TILE).toBe(`rounded-xl ${TILE_SURFACE}`);
    expect(TILE_SURFACE.split(" ")).toContain("bg-content");
    expect(TILE_SURFACE).not.toMatch(/\brounded-/);
  });

  it("on a sheet or dialog takes the quiet fill, same radius, flat, hairline only under contrast", () => {
    const parts = TILE_ON_SHEET.split(" ");
    expect(parts).toContain("rounded-xl");
    expect(parts).toContain("bg-fill-3");
    expect(parts).not.toContain("bg-content");
    expect(TILE_ON_SHEET).not.toMatch(/\bshadow-/);
    for (const c of parts.filter((c) => /ring|border|outline/.test(c)))
      expect(c.startsWith("contrast-more:")).toBe(true);
  });

  it("gains a hairline only under increased contrast (§2.3, §7)", () => {
    // Every outline class is behind the contrast-more variant: at rest there is none.
    const edge = TILE.split(" ").filter((c) => /ring|border|outline/.test(c));
    expect(edge.length).toBeGreaterThan(0);
    for (const c of edge) expect(c.startsWith("contrast-more:")).toBe(true);
  });

  it("has 24 px padding, 32 px for a hero tile, or none for a list that pads its own rows", () => {
    expect(TILE_PADDING).toEqual({ none: "", md: "p-6", lg: "p-8" });
    const { rerender } = render(<Tile padding="lg">hero</Tile>);
    expect(screen.getByText("hero")).toHaveClass("p-8");
    rerender(<Tile padding="none">list</Tile>);
    expect(screen.getByText("list").className).not.toMatch(/\bp-\d/);
  });

  it("renders the element it is asked to be and passes ARIA and classes through", () => {
    render(
      <Tile as="section" aria-label="Summary" className="flex gap-3">
        x
      </Tile>,
    );
    const region = screen.getByRole("region", { name: "Summary" });
    expect(region.tagName).toBe("SECTION");
    expect(region).toHaveClass("flex", "gap-3", "rounded-xl");
  });
});
