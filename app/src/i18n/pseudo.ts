/**
 * Pseudo-locale `en-XA` (P15.05b): a development aid generated from the English catalogue, never a
 * second hand-written one. Letters are accented (so un-translated or hard-coded text stands out),
 * vowels are doubled (about +30 % length, the usual growth of a German or French string), and the
 * message is wrapped in `[` `]` so a clipped label shows it lost its end bracket. ICU syntax passes
 * through untouched: argument names, `plural`/`select` keywords and case selectors are kept and
 * only the text inside the cases is transformed; `'{'` quoted literals are left alone.
 */
const ACCENTS: Readonly<Record<string, string>> = {
  a: "á",
  e: "é",
  i: "í",
  o: "ó",
  u: "ú",
  y: "ý",
  c: "ç",
  n: "ñ",
  s: "š",
  A: "Å",
  E: "É",
  I: "Í",
  O: "Ó",
  U: "Ú",
  Y: "Ý",
  C: "Ç",
  N: "Ñ",
  S: "Š",
};
const VOWELS = "aeiouAEIOU";

function accent(text: string): string {
  let out = "";
  for (const ch of text) {
    const mapped = ACCENTS[ch] ?? ch;
    out += VOWELS.includes(ch) ? mapped + mapped : mapped;
  }
  return out;
}

/** Index just past the `}` matching the `{` at `open`. */
function closing(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return i + 1;
  }
  return src.length;
}

/** Transforms the text of one message body, leaving every ICU construct intact. */
function transform(src: string): string {
  let out = "";
  let text = "";
  const flush = () => {
    out += accent(text);
    text = "";
  };
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === "'" && src[i + 1] === "{") {
      // Quoted literal, same rule as the formatter: copy it through verbatim.
      const close = src.indexOf("'", i + 2);
      const end = close === -1 ? src.length : close + 1;
      flush();
      out += src.slice(i, end);
      i = end;
    } else if (c === "{") {
      const end = closing(src, i);
      flush();
      out += transformArgument(src.slice(i + 1, end - 1));
      i = end;
    } else {
      text += c ?? "";
      i++;
    }
  }
  flush();
  return out;
}

/** `{…}` body: plain and `number`/`date` arguments are kept; plural and select cases are recursed. */
function transformArgument(body: string): string {
  const parts = /^([^,]*),\s*(plural|select)\s*,/.exec(body);
  if (!parts) return `{${body}}`;
  const head = parts[0];
  const cases = body.slice(head.length);
  let out = "";
  for (let i = 0; i < cases.length;) {
    const open = cases.indexOf("{", i);
    if (open === -1) {
      out += cases.slice(i);
      break;
    }
    const end = closing(cases, open);
    out += `${cases.slice(i, open)}{${transform(cases.slice(open + 1, end - 1))}}`;
    i = end;
  }
  return `{${head}${out}}`;
}

/** The pseudo-localised form of one ICU message. */
export function pseudoMessage(message: string): string {
  return `[${transform(message)}]`;
}

/**
 * The `ar-XB` bidi pseudo-locale: the English message inside a right-to-left embedding (RLE ...
 * PDF) and brackets, so the surrounding UI mirrors and a clipped or unmirrored label shows. The
 * text is not accented (letters stay readable); ICU syntax is untouched, the marks sit outside it.
 */
export function bidiMessage(message: string): string {
  return `\u202B[${message}]\u202C`;
}
