import { render, screen } from "@testing-library/react";
import { Description, descriptionBlocks, parseMarkdown } from "./markdown";

describe("deck description", () => {
  it("parses headings, lists, emphasis and code", () => {
    expect(parseMarkdown("# Title\n\nHello **bold** and *it*\n\n- a\n- b")).toEqual([
      { kind: "h", inline: [{ kind: "text", text: "Title" }] },
      {
        kind: "p",
        inline: [
          { kind: "text", text: "Hello " },
          { kind: "strong", text: "bold" },
          { kind: "text", text: " and " },
          { kind: "em", text: "it" },
        ],
      },
      { kind: "ul", items: [[{ kind: "text", text: "a" }], [{ kind: "text", text: "b" }]] },
    ]);
  });

  it("never renders HTML from markdown, and shows links as text", () => {
    const { container } = render(
      <Description
        blocks={descriptionBlocks("<img src=x onerror=alert(1)> [site](https://a.b)", true)}
      />,
    );
    expect(container.querySelector("img,a,script")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(container.textContent).toContain("site (https://a.b)");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("reduces legacy HTML to inert plain text", () => {
    const blocks = descriptionBlocks(
      '<div>One &amp; two<br>three</div><script>alert(1)</script><p style="x">Four</p>',
      false,
    );
    const { container } = render(<Description blocks={blocks} />);
    expect(container.querySelector("script,[style]")).toBeNull();
    expect(container.textContent).toBe("One & two threeFour");
  });
});
