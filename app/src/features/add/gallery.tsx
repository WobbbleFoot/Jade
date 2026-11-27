/**
 * Gallery entries for the Add window (P11.07). Registration in `dev-gallery/registry.ts` is
 * master-owned: add `...ADD_SECTIONS` there. Uses the mock backend.
 */
import type { ReactNode } from "react";
import type { GallerySection } from "../dev-gallery/layout";
import { commands } from "../../ipc/bindings";
import type { AddApi } from "./api";
import { AddWindow } from "./AddWindow";

const failing: AddApi = {
  ...commands,
  notetypesNames: () =>
    Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
};

const never: AddApi = { ...commands, notetypesNames: () => new Promise(() => undefined) };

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

export const ADD_SECTIONS: GallerySection[] = [
  section("add-window", "Add window", () =>
    frame(<AddWindow onEdit={() => undefined} onShowDuplicates={() => undefined} />),
  ),
  section("add-window-loading", "Add window — loading", () => frame(<AddWindow api={never} />)),
  section("add-window-error", "Add window — error", () => frame(<AddWindow api={failing} />)),
];
