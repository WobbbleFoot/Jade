/**
 * Gallery entries for the maintenance tools (P12.07b). Registration in
 * `dev-gallery/registry.ts` is master-owned: add `...MAINTENANCE_SECTIONS` there.
 * Uses the mock backend; the error/worst-case variants inject a custom api.
 */
import type { GallerySection } from "../dev-gallery/layout";
import { commands } from "../../ipc/bindings";
import type { MaintenanceApi } from "./api";
import { MaintenanceWindow } from "./MaintenanceWindow";

const failing: MaintenanceApi = new Proxy<MaintenanceApi>(commands, {
  get: () => () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
});

const many = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i));
const worstCase: MaintenanceApi = {
  ...commands,
  mediaCheck: () =>
    Promise.resolve({
      status: "ok",
      data: {
        missing: many(2000, (i) => `a-very-long-file-name-from-an-old-shared-deck-${i}.jpg`),
        unused: many(300, (i) => `unused-${i}.mp3`),
        renamed: [["bad:name.png", "bad_name.png"]],
        missingMediaNotes: many(500, (i) => String(i)).map(Number),
        trashCount: 42,
      },
    }),
};

const frame = (node: React.ReactNode) => (
  <div className="flex h-[32rem] w-full max-w-3xl overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

export const MAINTENANCE_SECTIONS: GallerySection[] = [
  {
    id: "maintenance",
    title: "Maintenance tools",
    group: "Frame",
    covers: [],
    render: () => frame(<MaintenanceWindow />),
  },
  {
    id: "maintenance-tags",
    title: "Maintenance — tag manager",
    group: "Frame",
    covers: [],
    render: () => frame(<MaintenanceWindow initialTool="tags" />),
  },
  {
    id: "maintenance-media-worst",
    title: "Maintenance — media worst case",
    group: "Frame",
    covers: [],
    render: () => frame(<MaintenanceWindow api={worstCase} initialTool="checkMedia" />),
  },
  {
    id: "maintenance-error",
    title: "Maintenance — errors",
    group: "Frame",
    covers: [],
    render: () => frame(<MaintenanceWindow api={failing} initialTool="emptyCards" />),
  },
];
