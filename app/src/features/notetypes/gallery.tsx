/**
 * Gallery entries for the note types manager (P11.13). Registration in `dev-gallery/registry.ts`
 * is master-owned: add `...NOTETYPES_SECTIONS` there. Uses the mock backend; error and worst-case
 * variants inject a custom api.
 */
import { commands } from "../../ipc/bindings";
import type { GallerySection } from "../dev-gallery/layout";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";

const failing: NotetypesApi = new Proxy<NotetypesApi>(commands, {
  get: () => () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
});

/** 60 note types with long names and large counts. */
const worstCase: NotetypesApi = {
  ...commands,
  notetypesNames: async () => {
    const r = await commands.notetypesNames();
    if (r.status !== "ok") return r;
    const extra = Array.from({ length: 60 }, (_, i) => ({
      id: 9_000_000 + i,
      name: `Japanese vocabulary with pitch accent, audio and example sentences (v${i})`,
      useCount: 123_456 + i,
    }));
    return { status: "ok", data: [...r.data, ...extra] };
  },
};

const frame = (node: React.ReactNode) => (
  <div className="flex h-[40rem] w-full overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

export const NOTETYPES_SECTIONS: GallerySection[] = [
  {
    id: "notetypes",
    title: "Note types manager",
    group: "Frame",
    covers: [],
    render: () => frame(<NotetypesManager />),
  },
  {
    id: "notetypes-worst",
    title: "Note types — worst case",
    group: "Frame",
    covers: [],
    render: () => frame(<NotetypesManager api={worstCase} />),
  },
  {
    id: "notetypes-error",
    title: "Note types — error",
    group: "Frame",
    covers: [],
    render: () => frame(<NotetypesManager api={failing} />),
  },
];
