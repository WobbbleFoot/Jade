import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
/** Tests, the gallery (its own warm-up) and the generated IPC bindings are not app code paths. */
const SKIP = /^(test|features\/dev-gallery)\/|\.(test|d)\.tsx?$|(^|\/)bindings\.ts$/;
const IMPORT_CALL = /\bimport\(\s*["'](\.[^"']+)["']\s*\)/g;
const GLOB_ARRAY = /import\.meta\.glob[^(]*\(\s*\[([^\]]*)\]/g;

function resolveModule(from: string, spec: string): string {
  const base = resolve(dirname(from), spec);
  const hit = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]
    .map((suffix) => base + suffix)
    .find((file) => /\.tsx?$/.test(file) && existsSync(file));
  if (!hit) throw new Error(`lazy-modules: ${from} imports ${spec}, which does not exist`);
  return hit;
}

/**
 * Every module the app loads on demand (`import("./x")` and the literal paths of `import.meta.glob`
 * arrays), as dev-server URLs. global-setup imports them all once so the server has compiled each
 * before a test touches it (WARMUP-SCREENS, R33). A path that resolves to nothing throws: the glob
 * silently skips a missing file, the warm-up must not.
 */
export function lazyModuleUrls(root: string = SRC): string[] {
  const urls = new Set<string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name);
    if (!entry.isFile() || !/\.tsx?$/.test(file) || SKIP.test(relative(root, file))) continue;
    const code = readFileSync(file, "utf8");
    const specs = [...code.matchAll(IMPORT_CALL)].map((m) => m[1] ?? "");
    for (const array of code.matchAll(GLOB_ARRAY)) {
      specs.push(...[...(array[1] ?? "").matchAll(/["'](\.[^"'*]+)["']/g)].map((m) => m[1] ?? ""));
    }
    for (const spec of specs) urls.add(`/src/${relative(root, resolveModule(file, spec))}`);
  }
  return [...urls].sort();
}
