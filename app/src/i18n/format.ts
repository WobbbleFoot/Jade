/**
 * ICU MessageFormat subset (P15.05a): `{name}`, `{n, number}`, `{d, date, short|medium|long}`,
 * `{n, plural, =0{…} one{…} other{…}}` (with `#`), `{x, select, a{…} other{…}}`, and `'{'` quoting.
 * Built on `Intl` so no dependency is needed. shortcut: no `selectordinal` or `{n, number, ::skeleton}`;
 * add them when a locale needs them.
 */
export type Params = Readonly<Record<string, string | number | Date>>;

type Node = string | { arg: string; kind?: string; style?: string; cases?: Map<string, Node[]> };

/** Reads a balanced `{…}` body starting after the opening brace; returns the body and the end index. */
function readBraced(src: string, start: number): [string, number] {
  let depth = 1;
  let i = start;
  for (; i < src.length && depth > 0; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") depth--;
  }
  if (depth !== 0) throw new Error(`Unbalanced braces in message: ${src}`);
  return [src.slice(start, i - 1), i];
}

const parseCache = new Map<string, Node[]>();

export function parse(src: string): Node[] {
  const hit = parseCache.get(src);
  if (hit) return hit;
  const out: Node[] = [];
  let text = "";
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (c === "'" && src[i + 1] === "{") {
      // Apostrophe quoting only before a brace, so ordinary apostrophes need no escaping.
      const close = src.indexOf("'", i + 2);
      const end = close === -1 ? src.length : close;
      text += src.slice(i + 1, end);
      i = end + 1;
    } else if (c === "{") {
      const [body, next] = readBraced(src, i + 1);
      if (text) out.push(text);
      text = "";
      out.push(parseArg(body));
      i = next;
    } else {
      text += c ?? "";
      i++;
    }
  }
  if (text) out.push(text);
  parseCache.set(src, out);
  return out;
}

function parseArg(body: string): Node {
  const comma = body.indexOf(",");
  if (comma === -1) return { arg: body.trim() };
  const arg = body.slice(0, comma).trim();
  const rest = body.slice(comma + 1);
  const comma2 = rest.indexOf(",");
  const kind = (comma2 === -1 ? rest : rest.slice(0, comma2)).trim();
  const tail = comma2 === -1 ? "" : rest.slice(comma2 + 1);
  if (kind !== "plural" && kind !== "select") return { arg, kind, style: tail.trim() };
  const cases = new Map<string, Node[]>();
  for (let i = 0; i < tail.length;) {
    while (i < tail.length && /\s/.test(tail[i] ?? "")) i++;
    const open = tail.indexOf("{", i);
    if (open === -1) break;
    const [inner, next] = readBraced(tail, open + 1);
    cases.set(tail.slice(i, open).trim(), parse(inner));
    i = next;
  }
  return { arg, kind, cases };
}

const plurals = new Map<string, Intl.PluralRules>();
const numbers = new Map<string, Intl.NumberFormat>();
/** Western digits in every language (A-I18N-DIGITS). */
const westernNumbers = (l: string) => new Intl.NumberFormat(l, { numberingSystem: "latn" });
function cached<T>(map: Map<string, T>, locale: string, make: (l: string) => T): T {
  let v = map.get(locale);
  if (!v) map.set(locale, (v = make(locale)));
  return v;
}

function render(nodes: Node[], params: Params, locale: string, hash?: string): string {
  return nodes
    .map((n) => {
      if (typeof n === "string") return hash === undefined ? n : n.replaceAll("#", hash);
      const v = params[n.arg];
      if (v === undefined) return `{${n.arg}}`;
      if (n.kind === "plural" && n.cases) {
        const num = Number(v);
        const chosen =
          n.cases.get(`=${num}`) ??
          n.cases.get(cached(plurals, locale, (l) => new Intl.PluralRules(l)).select(num)) ??
          n.cases.get("other");
        return render(
          chosen ?? [],
          params,
          locale,
          cached(numbers, locale, westernNumbers).format(num),
        );
      }
      if (n.kind === "select" && n.cases) {
        return render(n.cases.get(String(v)) ?? n.cases.get("other") ?? [], params, locale, hash);
      }
      if (n.kind === "number") return cached(numbers, locale, westernNumbers).format(Number(v));
      if (n.kind === "date") {
        const style = (n.style === "" ? "medium" : (n.style ?? "medium")) as
          "short" | "medium" | "long";
        return new Intl.DateTimeFormat(locale, {
          numberingSystem: "latn",
          dateStyle: style,
        }).format(v as Date | number);
      }
      return String(v);
    })
    .join("");
}

export function format(message: string, params: Params, locale: string): string {
  return render(parse(message), params, locale);
}
