import { render, screen } from "@testing-library/react";
import { expectLinear, filled, samples } from "../../test/linear";
import {
  DESCRIPTION_LIMIT,
  Description,
  descriptionBlocks,
  linksAsText,
  parseInline,
  parseMarkdown,
} from "./markdown";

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

describe("a long imported description (DESC-CAP)", () => {
  it.each([
    ["open brackets", (n: number) => filled("[", n)],
    ["links without an end", (n: number) => filled("[a](", n)],
    ["closing brackets", (n: number) => filled("]", n)],
    ["stars", (n: number) => filled("*a", n)],
    ["backticks", (n: number) => filled("`*", n)],
  ])("reads %s in linear time", (_, text) => {
    expectLinear(text, parseInline);
  });

  it.each([
    ["heading", "#"],
    ["list item", "-"],
  ])("reads a %s with a wide gap in linear time", (_, mark) => {
    expectLinear((n) => `${mark}${" ".repeat(n)}x\u2028y`, parseMarkdown);
  });

  it("reads plain text with a wide gap in linear time", () => {
    expectLinear(
      (n) => `a${" ".repeat(n)}b`,
      (text) => descriptionBlocks(text, false),
      // Below the limit at both sizes, so this times the pattern and not the cut.
      DESCRIPTION_LIMIT / 10,
    );
  });

  it.each([
    ["on its own", (i: number) => `<b id=${String(i)}><p>`],
    // The break and the closing tag become line ends, which leaves a real tag behind.
    ["around a break", (i: number) => `<b<br>id=${String(i)}><p>`],
    ["around a closing tag", (i: number) => `<b</p>id=${String(i)}><p>`],
  ])("reads formatting that is never closed in linear time (%s)", (_, unit) => {
    const text = (n: number) => {
      let html = "";
      for (let i = 0; html.length < n; i += 1) html += unit(i);
      return html;
    };
    expectLinear(text, (html) => descriptionBlocks(html, false), 1_000);
  });

  it("shows the same text of formatted HTML as a plain parse does", () => {
    const pieces = ["<b>", "</b>", '<a href="x>y">', "</a>", "<I class=c>", "</I>", "<p>", "</p>"];
    pieces.push("<div>", "</div>", "<br>", "<strong>", "</strong>", "<font color=red>", "</font>");
    pieces.push("one", " two ", "&amp;", "a < b", "<li>", "<ul>", "</ul>", "\n", " \n ", "<h2>");
    for (const html of samples(pieces, 2_000, 14)) {
      // What `htmlToPlainBlocks` did before, without the safe names and the linear gap pattern.
      const breaks = html
        .replace(/<\s*br\s*\/?>/gi, "\n")
        .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, "\n\n");
      const plain = new DOMParser().parseFromString(breaks, "text/html").body.textContent;
      const wanted = plain
        .split(/\n{2,}/)
        .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
        .filter((p) => p !== "");
      const shown = descriptionBlocks(html, false).flatMap((b) =>
        b.kind === "p" ? b.inline.map((i) => i.text) : [],
      );
      expect(shown, html).toEqual(wanted);
    }
  });

  it("shows links exactly as the simple pattern did", () => {
    const simple = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    for (const text of samples(["[", "]", "(", ")", "](", " ", "a", "b"], 20_000, 16)) {
      expect(linksAsText(text), text).toBe(text.replace(simple, "$1 ($2)"));
    }
  });

  it.each([true, false])("shows the start of an endless description (Markdown: %s)", (markdown) => {
    const shown = (text: string) =>
      descriptionBlocks(text, markdown)
        .flatMap((b) => (b.kind === "ul" ? b.items.flat() : b.inline))
        .map((i) => i.text)
        .join("");
    const full = filled("word ", DESCRIPTION_LIMIT - 1) + ".";
    expect(shown(full)).toBe(full);
    expect(shown(`${full}more`)).toBe(`${full}…`);
  });

  it("cuts a long HTML description at a half tag, not at a plain less-than sign", () => {
    const shown = (html: string) =>
      descriptionBlocks(html, false)
        .flatMap((b) => (b.kind === "ul" ? [] : b.inline.map((i) => i.text)))
        .join("");
    const plain = "If a < b then keep going. ";
    const words = plain + filled("word ", DESCRIPTION_LIMIT - plain.length - 1) + ".";
    expect(shown(`${words}more`)).toBe(`${words}…`);
    const start = filled("word ", DESCRIPTION_LIMIT - 5) + ".";
    expect(shown(`${start}<a href="x">more</a>`)).toBe(`${start}…`);
    expect(shown(`${start}</strong>more`)).toBe(`${start}…`);
  });

  it("shows the text after a large picture inside the description", () => {
    const picture = `<img src="data:image/png;base64,${"A".repeat(DESCRIPTION_LIMIT)}">`;
    expect(descriptionBlocks(`Before ${picture}after`, false)).toEqual([
      { kind: "p", inline: [{ kind: "text", text: "Before after" }] },
    ]);
  });
});
