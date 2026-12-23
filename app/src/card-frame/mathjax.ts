/**
 * MathJax 3 for formulas on cards (MATHJAX), as the reference reviewer sets it up (tools/parity,
 * ts/mathjax/index.ts, ts/reviewer/index.ts:29-47). One 2.3 MB file with its glyphs inside (the SVG
 * build), so it needs no font request; it loads on the first card that has a formula, never before.
 */

export interface MathJaxLike {
  /** Synchronous; throws MathJax's "retry" error when a formula needs an asynchronous step. */
  typeset: (elements?: Element[]) => void;
  typesetPromise: (elements?: Element[]) => Promise<unknown>;
  typesetClear: () => void;
  /** Forgets equation labels, so the same card can be typeset again. */
  texReset: () => void;
}

export interface MathLoader {
  /** MathJax once it is loaded and ready, else undefined. */
  api: () => MathJaxLike | undefined;
  /** Loads it once. Always resolves: after a failure `api()` stays undefined. */
  load: () => Promise<void>;
}

/** Relative to this module, never to the document: `<base>` points at the media folder. */
const MATHJAX_URL = new URL("mathjax/es5/tex-svg-full.js", import.meta.url).href;

/** Extensions in the file that a formula may `\require`. Any other would be a network request. */
const REQUIRABLE =
  "action ams amscd bbox boldsymbol braket bussproofs cancel cases centernot color colortbl colorv2 " +
  "empheq enclose extpfeil gensymb html mathtools mhchem newcommand noerrors noundefined physics " +
  "textcomp textmacros unicode upgreek verb";

/** The longest a card waits for the file before it shows the TeX source instead. */
const LOAD_MS = 5000;

export function createMathLoader(doc: Document, url = MATHJAX_URL): MathLoader {
  let api: MathJaxLike | undefined;
  let loading: Promise<void> | null = null;

  const start = () =>
    new Promise<void>((resolve) => {
      const win = doc.defaultView as unknown as { MathJax: unknown };
      win.MathJax = {
        tex: {
          displayMath: [["\\[", "\\]"]],
          processEscapes: false,
          processEnvironments: false,
          processRefs: false,
          // The full build already has the reference's noerrors and mathtools.
          packages: { "[-]": ["textmacros"] },
          require: {
            defaultAllow: false,
            allow: Object.fromEntries(REQUIRABLE.split(" ").map((name) => [name, true])),
          },
        },
        options: { enableMenu: false },
        startup: {
          typeset: false,
          ready: () => {
            const mathJax = win.MathJax as MathJaxLike & { startup: { defaultReady: () => void } };
            mathJax.startup.defaultReady();
            api = mathJax;
            resolve();
          },
        },
      };
      const script = doc.createElement("script");
      script.src = url;
      script.onerror = () => {
        resolve();
      };
      setTimeout(resolve, LOAD_MS);
      doc.head.appendChild(script);
    });

  return { api: () => api, load: () => (loading ??= start()) };
}
