/**
 * Gallery entries for the Browser (P11.09). Registration in `dev-gallery/registry.ts` is
 * master-owned: add `...BROWSER_SECTIONS` there. Uses the mock backend; the 200k, error and empty
 * variants inject a custom api (cells generated on demand, as core would page them).
 */
import type { ReactNode } from "react";
import type { GallerySection } from "../dev-gallery/layout";
import { commands } from "../../ipc/bindings";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";

const HUGE = 200_000;
const hugeIds = Array.from({ length: HUGE }, (_, i) => i + 1);

/** 200k rows with long, mixed-script cells and every row state. */
export const hugeApi: BrowserApi = {
  ...commands,
  browserSearch: () => Promise.resolve({ status: "ok", data: hugeIds }),
  browserRows: (ids, _mode, columns) =>
    Promise.resolve({
      status: "ok",
      data: ids.map((id) => ({
        id,
        cells: columns.map((c) => ({
          value:
            c === "sortField"
              ? {
                  kind: "text",
                  value: `Card ${id.toLocaleString("en")} — a deliberately long front field that must truncate cleanly 日本語`,
                }
              : c === "deck"
                ? { kind: "text", value: "Medicine::Pharmacology::Antibiotics::Beta-lactams" }
                : c === "due"
                  ? id % 5 === 0
                    ? { kind: "new", value: { position: id } }
                    : { kind: "due", value: { date: "2026-12-01", hidden: id % 11 === 0 } }
                  : c === "interval"
                    ? { kind: "interval", value: { days: id % 97 } }
                    : { kind: "text", value: `${c} ${String(id % 97)}` },
          isRtl: false,
        })),
        state:
          id % 11 === 0
            ? "suspended"
            : id % 7 === 0
              ? { flagged: "blue" }
              : id % 13 === 0
                ? "marked"
                : "default",
      })),
    }),
};

const failing: BrowserApi = {
  ...commands,
  browserSearch: () =>
    Promise.resolve({ status: "error", error: { kind: "InvalidInput", message: "gallery" } }),
};

const empty: BrowserApi = {
  ...commands,
  browserSearch: () => Promise.resolve({ status: "ok", data: [] }),
};

const frame = (node: ReactNode) => (
  <div className="flex h-[36rem] w-full overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

const section = (id: string, title: string, render: () => ReactNode): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render,
});

export const BROWSER_SECTIONS: GallerySection[] = [
  section("browser", "Browser", () => frame(<Browser />)),
  section("browser-200k", "Browser — 200k rows", () => frame(<Browser api={hugeApi} />)),
  section("browser-empty", "Browser — no results", () =>
    frame(<Browser api={empty} initialSearch="zzz" />),
  ),
  section("browser-invalid", "Browser — invalid search", () =>
    frame(<Browser api={failing} initialSearch="(dog" />),
  ),
];
