/**
 * `athena/no-bare-outline-none` (WCAG 2.4.7): a class string that removes the outline
 * (`outline-none`, `outline-0`) must also draw a `focus-visible:` ring, else a keyboard user loses
 * the focus indicator. Popup surfaces and composite items whose focus is shown another way
 * (roving highlight, programmatic focus) opt out with an eslint-disable comment that says why.
 */
const BARE = /(?:^|\s)outline-(?:none|0)(?=\s|$)/;

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      bare: "outline removed without a `focus-visible:` ring in the same class string (WCAG 2.4.7). Add a focus-visible ring, or disable this line with the reason focus is shown another way.",
    },
  },
  create(context) {
    /** @param {import("estree").Node} node @param {string} text */
    const check = (node, text) => {
      if (BARE.test(text) && !text.includes("focus-visible:")) {
        context.report({ node, messageId: "bare" });
      }
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};

export default { rules: { "no-bare-outline-none": rule } };
