// Colour checks for the mix page (d.html): contrast under the background tint, and how far
// each button-colour candidate sits from the answer and count colours, also for colour-blind eyes.
// It reads the values out of shared.css and d.html, so the page and this check cannot drift apart.
// Usage: node colors.cjs <prototype dir>
// No browser and no dependency. Not app code.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const dir = process.argv[2] || path.resolve(__dirname, "..");
const PAGE_CSS = fs.readFileSync(path.join(dir, "d.html"), "utf8");

// --- reading the tokens -------------------------------------------------------------------
// Every ":root…{…}" rule, in file order, with the attributes its selector asks for.
function rules(css) {
  const out = [];
  for (const m of css.matchAll(/(:root[^{,]*)\{([^}]*)\}/g)) {
    const need = Object.fromEntries([...m[1].matchAll(/\[data-(\w+)="(\w+)"\]/g)].map((a) => [a[1], a[2]]));
    const vars = Object.fromEntries([...m[2].matchAll(/--([\w-]+):\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()]));
    out.push({ need, vars });
  }
  return out;
}
const RULES = [...rules(fs.readFileSync(path.join(dir, "shared.css"), "utf8")), ...rules(PAGE_CSS)];
// A tiny cascade: among the rules whose selector matches the state, the most specific wins, and
// the later one among equals (every rule is on :root).
function tok(name, state) {
  let v;
  let score = -1;
  for (const r of RULES) {
    if (!(name in r.vars)) continue;
    const keys = Object.keys(r.need);
    if (!keys.every((k) => state[k] === r.need[k])) continue;
    if (keys.length >= score) {
      v = r.vars[name];
      score = keys.length;
    }
  }
  assert(v !== undefined, `no value for --${name} in ${JSON.stringify(state)}`);
  return v;
}

// --- colour maths -------------------------------------------------------------------------
function parse(s) {
  let m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = s.match(/^rgba?\(([^)]+)\)$/);
  assert(m, `cannot read colour "${s}"`);
  const p = m[1].split(",").map(Number);
  return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
}
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const unlin = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
function contrast(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function oklab(c) {
  const [r, g, b] = c.slice(0, 3).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
// Distance in OKLab, times 100: about 2 is the smallest step a careful eye sees side by side.
const dist = (a, b) => 100 * Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));
// Colour-blindness, simulated: Machado, Oliveira and Fernandes (2009), severity 1.0, applied in
// linear RGB. The numbers are written from memory of the published tables; the self-check below
// only proves each keeps white white. Read the result as an indication, not as a test with people.
const CVD = {
  normal: null,
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
function see(c, kind) {
  const m = CVD[kind];
  if (!m) return c;
  const v = c.slice(0, 3).map(lin);
  return m.map((row) => unlin(Math.min(1, Math.max(0, row[0] * v[0] + row[1] * v[1] + row[2] * v[2])))).concat(1);
}

// --- the tint, as the page draws it -------------------------------------------------------
// Three radial gradients on one layer (top to bottom as in the CSS), the layer at opacity k.
const LAYERS = [
  { name: "glaukos", at: [0, 0], r: [0.9, 0.75], css: "90% 75% at 0% 0%" },
  { name: "gold", at: [1, 0], r: [0.7, 0.6], css: "70% 60% at 100% 0%" },
  { name: "olive", at: [0.55, 1], r: [1, 0.7], css: "100% 70% at 55% 100%" },
];
const STOPS = [
  [0, 1],
  [0.25, 0.62],
  [0.45, 0.3],
  [0.62, 0.09],
  [0.76, 0],
];
// The geometry above is a copy of the page's; fail loudly if the page changes without it.
const flat = PAGE_CSS.replace(/\s+/g, " ");
for (const l of LAYERS) assert(flat.includes(`radial-gradient( ${l.css},`), `d.html no longer has the gradient "${l.css}"`);
for (const frag of ["62%, transparent) 25%", "30%, transparent) 45%", "9%, transparent) 62%", "transparent 76% )"])
  assert(flat.split(frag).length - 1 === 3, `d.html: expected the stop "${frag}" three times`);
function alphaAt(t) {
  for (let i = 1; i < STOPS.length; i++) {
    const [t0, a0] = STOPS[i - 1];
    const [t1, a1] = STOPS[i];
    if (t <= t1) return a0 + ((a1 - a0) * (t - t0)) / (t1 - t0);
  }
  return 0;
}
// Every background colour the tint produces, on a grid over the window.
function backgrounds(theme, aura) {
  const page = parse(tok("page", { theme }));
  const k = Number(tok("aura-k", { theme, aura }));
  const cols = LAYERS.map((l) => parse(tok("aura-" + l.name, { theme })));
  const out = [];
  for (let y = 0; y <= 50; y++)
    for (let x = 0; x <= 80; x++) {
      let C = [0, 0, 0];
      let A = 0;
      for (let i = LAYERS.length - 1; i >= 0; i--) {
        const l = LAYERS[i];
        const a = alphaAt(Math.hypot((x / 80 - l.at[0]) / l.r[0], (y / 50 - l.at[1]) / l.r[1]));
        C = C.map((v, j) => cols[i][j] * a + v * (1 - a));
        A = a + A * (1 - a);
      }
      out.push(C.map((v, j) => v * k + page[j] * (1 - A * k)).concat(1));
    }
  return out;
}
// The lowest contrast a text colour reaches anywhere on the tinted page.
const worst = (text, bgs) => bgs.reduce((m, bg) => Math.min(m, contrast(over(text, bg), bg)), Infinity);

// Self-check: the maths before the answers.
assert(Math.abs(contrast([0, 0, 0, 1], [255, 255, 255, 1]) - 21) < 1e-9, "black on white is 21:1");
assert(Math.abs(oklab([255, 255, 255, 1])[0] - 1) < 1e-3, "white has OKLab lightness 1");
assert(dist([255, 0, 0, 1], [255, 0, 0, 1]) === 0, "a colour is at distance 0 from itself");
for (const k of ["protan", "deutan", "tritan"]) {
  const w = see([255, 255, 255, 1], k);
  assert(w.every((v, i) => i === 3 || Math.abs(v - 255) < 1), `${k} keeps white white`);
}
assert(Math.abs(over([0, 0, 0, 0.5], [255, 255, 255, 1])[0] - 127.5) < 1e-9, "half black over white is mid grey");
assert(alphaAt(0) === 1 && alphaAt(0.76) === 0 && alphaAt(2) === 0 && Math.abs(alphaAt(0.35) - 0.46) < 1e-9, "the gradient's stops");
assert(backgrounds("light", "off").every((c) => c[0] === 245 && c[1] === 245 && c[2] === 247), 'tint "off" leaves the page as it is');

// --- the checks ---------------------------------------------------------------------------
const hex = (c) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const f = (n) => n.toFixed(2).padStart(5);
let bad = 0;
const flag = (ok) => (ok ? "  " : (bad++, " ✗"));

for (const theme of ["light", "dark"]) {
  const base = { theme };
  const page = parse(tok("page", base));
  const tile = parse(tok("tile", base));
  console.log(`\n================ ${theme.toUpperCase()} ================`);

  // 1. Text on the page, at the worst point of the tint. A value counts as failing only if the
  //    tint is what pushes it under the line.
  for (const aura of ["whisper", "soft"]) {
    const bgs = backgrounds(theme, aura);
    const far = bgs.reduce((m, bg) => (dist(bg, page) > dist(m, page) ? bg : m), page);
    const lums = bgs.map(lum);
    console.log(
      `\nTint "${aura}" (layer opacity ${tok("aura-k", { theme, aura })}). Page ${hex(page)}; furthest colour from it ${hex(far)}, ${dist(far, page).toFixed(1)} away. ` +
        `Luminance ${Math.min(...lums).toFixed(4)} to ${Math.max(...lums).toFixed(4)} (plain page ${lum(page).toFixed(4)}).`,
    );
    console.log("  text            plain page   worst tinted   (4.5:1 needed)");
    for (const t of ["label", "label-2", "label-3", "blue-text", "red-text", "orange-text", "green-text"]) {
      const c = parse(tok(t, base));
      const plain = contrast(over(c, page), page);
      const w = worst(c, bgs);
      console.log(`  ${t.padEnd(14)} ${f(plain)}        ${f(w)}${flag(w >= 4.5 || plain < 4.5)}`);
    }
  }

  // 2. Each button colour: the reading tests, on the page (plain and under the whisper tint) and on a tile.
  const whisper = backgrounds(theme, "whisper");
  for (const accent of ["blue", "gold", "owl"]) {
    const st = accent === "blue" ? base : { theme, accent };
    const fill = parse(tok("accent", st));
    const fg = parse(tok("accent-fg", st));
    const text = parse(tok("accent-text", st));
    console.log(`\nButton colour "${accent}": fill ${hex(fill)}, writing ${hex(fg)}, link ${hex(text)}`);
    const rows = [
      ["writing on the pill", contrast(fg, fill), 4.5],
      ["link on the page", contrast(text, page), 4.5],
      ["link on the tinted page (worst point)", worst(text, whisper), 4.5],
      ["link on a tile", contrast(text, tile), 4.5],
      ["focus ring against the page", contrast(text, page), 3],
      ["focus ring against a tile", contrast(text, tile), 3],
      ["pill against the page (not required)", contrast(fill, page), 0],
      ["pill against a tile (not required)", contrast(fill, tile), 0],
    ];
    for (const [name, v, min] of rows) console.log(`  ${name.padEnd(38)} ${f(v)}${min ? flag(v >= min) : ""}`);

    // 3. Distance from the answer and count colours. Reference: the closest two of those four
    //    colours to each other, in the same kind of vision. A candidate should not sit much
    //    closer to any of them than they already sit to one another.
    for (const [what, mine, pick] of [
      ["pill against the dots and bars", fill, (n) => parse(tok(n, base))],
      ["link against the coloured counts", text, (n) => parse(tok(n + "-text", base))],
    ]) {
      console.log(`  ${what}:`);
      for (const kind of Object.keys(CVD)) {
        const cols = ["blue", "red", "orange", "green"].map((n) => [n, see(pick(n), kind)]);
        let ref = Infinity;
        for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) ref = Math.min(ref, dist(cols[i][1], cols[j][1]));
        const ds = cols.map(([n, c]) => [n, dist(see(mine, kind), c)]);
        const near = ds.reduce((a, b) => (b[1] < a[1] ? b : a));
        console.log(
          `    ${kind.padEnd(7)} ${ds.map(([n, d]) => `${n} ${d.toFixed(1).padStart(5)}`).join("  ")}   nearest: ${near[0]} ${near[1].toFixed(1)} = ${(near[1] / ref).toFixed(2)} × the closest pair among the four (${ref.toFixed(1)})`,
        );
      }
    }
  }
}
console.log(`\n${bad ? bad + " required value(s) under the line, marked ✗" : "every required value is over its line"}`);
