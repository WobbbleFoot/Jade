/**
 * Field HTML for the editor's display guarantees (SEC-S03): what a field may show in the app
 * window, and that showing it never changes what is stored. Built from parts, in the serializer's
 * own form (lowercase names, double quotes, `&amp;`/`&quot;`), so every entry round-trips
 * byte-for-byte. No DOM here: the e2e specs import it too.
 */

export interface FieldCase {
  name: string;
  html: string;
}

function attrsHtml(attrs: Readonly<Record<string, string>>): string {
  return Object.entries(attrs)
    .map(([name, value]) => ` ${name}="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`)
    .join("");
}

/** `<tag attrs>inner</tag>`. */
export function element(tag: string, attrs: Readonly<Record<string, string>>, inner = ""): string {
  return `<${tag}${attrsHtml(attrs)}>${inner}</${tag}>`;
}

/** A void element (`<img>`, `<br>`). */
export function empty(tag: string, attrs: Readonly<Record<string, string>>): string {
  return `<${tag}${attrsHtml(attrs)}>`;
}

/** A style attribute value from declarations. */
export function css(decls: Readonly<Record<string, string>>): string {
  return Object.entries(decls)
    .map(([prop, value]) => `${prop}: ${value};`)
    .join(" ");
}

/** A page outside the app (answered inside the test browser, never fetched). */
export const ELSEWHERE = "https://example.invalid/page";
/** A page on an app-internal scheme. */
export const APP_PAGE = "app-internal://localhost/page.html";
/** Declarations that would lay an element over the whole window. */
export const WHOLE_WINDOW = css({
  position: "fixed",
  inset: "0",
  "z-index": "2147483647",
  width: "100vw",
  height: "100vh",
});

/** The editor's own bookkeeping attribute (the field may contain one too). */
export const CARRIER = "data-jade-attrs";

/**
 * Fields whose attributes must never reach the app window. `members` are names of the document's
 * own functions (passed in, so this module needs no DOM).
 */
export function untrustedFields(members: readonly string[]): FieldCase[] {
  const [first = "a", second = "b"] = members;
  return [
    {
      name: "a link with navigation, focus and layout attributes",
      html: element(
        "a",
        {
          href: ELSEWHERE,
          target: "_blank",
          contenteditable: "false",
          tabindex: "0",
          id: "field-link",
          name: "field-link",
          class: "fixed inset-0",
          style: WHOLE_WINDOW,
        },
        "Open",
      ),
    },
    { name: "a link to an app page", html: element("a", { href: APP_PAGE }, "Open") },
    {
      name: "images named after document members",
      html: members.map((m) => empty("img", { src: "a.png", name: m, id: m })).join(""),
    },
    {
      name: "blocks and list items named after document members",
      html: element(
        "div",
        { id: first, class: "x" },
        element("ul", { id: second }, element("li", { name: first }, "item")),
      ),
    },
    {
      name: "nested editing switches",
      html: element(
        "div",
        { contenteditable: "false" },
        `${element("span", { contenteditable: "true" }, "inner")} outer`,
      ),
    },
    {
      name: "styles that load resources or cover the window",
      html:
        element("span", { style: css({ "background-image": "url(bg.png)", color: "red" }) }, "s") +
        element("b", { style: WHOLE_WINDOW }, "b") +
        element("span", { style: css({ color: "red !important", "font-size": "40vw" }) }, "t"),
    },
    {
      name: "attributes that move focus, hide text or open overlays",
      html: element(
        "i",
        { popover: "", autofocus: "", accesskey: "k", draggable: "true", hidden: "" },
        "x",
      ),
    },
    {
      name: "event handler and data attributes",
      html: element("u", { onpointerenter: "void 0", "data-state": "1" }, "u"),
    },
    {
      name: "roles and labels",
      html: element("span", { role: "button", "aria-label": "Press", "aria-hidden": "true" }, "r"),
    },
    { name: "line breaks with attributes", html: `a${empty("br", { class: "x", id: "y" })}b` },
    {
      name: "images from other places",
      html:
        empty("img", { src: `${ELSEWHERE}.png` }) +
        empty("img", { src: "//example.invalid/i.png" }) +
        empty("img", { src: "data:text/html,page" }) +
        empty("img", { src: "a.png", srcset: "b.png 2x" }),
    },
    {
      name: "a form with named controls",
      html: element("form", { name: first }, empty("input", { name: second })),
    },
    {
      name: "a field that already holds the editor's bookkeeping attribute",
      html: element("span", { [CARRIER]: '[["href","x"]]', style: "color: red;" }, "c"),
    },
    {
      name: "a drawing with a link and page content inside",
      html: element(
        "svg",
        { viewBox: "0 0 10 10" },
        element("a", { href: ELSEWHERE }, element("text", {}, "d")) +
          element(
            "foreignObject",
            { width: "10", height: "10" },
            element("div", { id: first, style: WHOLE_WINDOW }, "e"),
          ),
      ),
    },
    {
      name: "a formula with a link and page content inside",
      html: element(
        "math",
        {},
        element("mi", { id: second }, "x") +
          element(
            "annotation-xml",
            { encoding: "text/html" },
            element("a", { href: ELSEWHERE, style: WHOLE_WINDOW }, "f"),
          ),
      ),
    },
  ];
}

/** A bookkeeping value as the editor writes it (base64 of its JSON; ASCII attributes only). */
function bookkeeping(type: string, htmlAttrs: readonly (readonly [string, string])[]): string {
  return btoa(JSON.stringify({ n: type, a: { htmlAttrs } }));
}

/**
 * A pasted fragment whose bookkeeping claims more than a paste may keep, and the field HTML a
 * paste of it stores (the paste allowlist applies to what the bookkeeping says).
 */
export const PASTE_WITH_BOOKKEEPING = {
  html:
    element(
      "span",
      {
        [CARRIER]: bookkeeping("span", [
          ["style", WHOLE_WINDOW],
          ["class", "x"],
          ["tabindex", "0"],
        ]),
      },
      "t",
    ) +
    element(
      "a",
      {
        [CARRIER]: bookkeeping("link", [
          ["href", ELSEWHERE],
          ["target", "_blank"],
          ["id", "x"],
        ]),
      },
      "a",
    ) +
    element("i", { [CARRIER]: bookkeeping("italic", [["style", "color: red;"]]) }, "i"),
  stored: `t${element("a", { href: ELSEWHERE }, "a")}${element("i", {}, "i")}`,
};

/** The same kinds of attribute in mixed case (the parser lowercases them; render checks only). */
export const MIXED_CASE_FIELD =
  `<A HREF="${ELSEWHERE}" TARGET="_blank" ContentEditable="false" TabIndex="0" STYLE="${WHOLE_WINDOW}">Open</A>` +
  `<IMG SRC="a.png" NAME="field-image">`;

/** Ordinary note fields as desktop and mobile clients and web pastes store them. */
export const ORDINARY_FIELDS: readonly string[] = [
  element("span", { style: css({ color: "rgb(255, 0, 0)", "font-size": "24px" }) }, "big red"),
  element("font", { color: "#008000", face: "Arial", size: "5" }, "font tag"),
  element("a", { href: "https://example.com/wiki/Dog", target: "_blank", rel: "noopener" }, "Dog"),
  element("div", { style: "text-align: center;" }, element("b", {}, "Centered")),
  element("span", { style: 'font-family: "Times New Roman", serif;' }, "serif"),
  "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>",
  `{{c1::${element("span", { style: "color: rgb(0, 0, 255);" }, "blue")}::hint}}`,
  "\\(\\frac{a}{b}\\) and \\[x^2\\]",
  "word&nbsp;&nbsp;spaced",
  empty("img", { src: "paste-6f1d.jpg", width: "200" }),
  empty("img", { src: "data:image/png;base64,iVBORw0KGgo=", alt: "dot" }),
  element("ol", { start: "3", type: "a" }, element("li", {}, "three")),
  element("div", { dir: "rtl", lang: "ar" }, "مرحبا"),
  element("span", { class: "hint", title: "tip" }, "hover"),
  element("abbr", { title: "HyperText Markup Language" }, "HTML"),
  `<blockquote><div>quoted</div></blockquote>`,
  "<i>a</i><br><br><b>b</b>",
  `x${element("sup", {}, element("a", { href: "#fn1", id: "r1" }, "1"))}`,
  element("span", { style: "font-size: 300px;" }, "huge"),
];
