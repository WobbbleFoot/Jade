/** Gallery entries for Profiles and Backups (P12.09). Master registers `...PROFILES_SECTIONS`. */
import type { GallerySection } from "../dev-gallery/layout";
import { commands } from "../../ipc/bindings";
import type { ProfilesApi } from "./api";
import { ProfilesWindow } from "./ProfilesWindow";

const failing: ProfilesApi = new Proxy<ProfilesApi>(commands, {
  get: () => () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
});
const many: ProfilesApi = {
  ...commands,
  profilesList: () =>
    Promise.resolve({
      status: "ok",
      data: Array.from({ length: 12 }, (_, i) => ({
        name:
          i === 3
            ? "A profile with a really quite extraordinarily long name indeed"
            : `Profile ${i + 1}`,
        lastOpened: i % 4 === 0 ? null : 1_790_000_000 - i * 86_400,
      })),
    }),
  profilesCurrent: () => Promise.resolve({ status: "ok", data: "Profile 1" }),
};
const noop = () => Promise.resolve();
const frame = (node: React.ReactNode) => (
  <div className="flex h-[32rem] w-full max-w-3xl overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

export const PROFILES_SECTIONS: GallerySection[] = [
  {
    id: "profiles",
    title: "Profiles",
    group: "Frame",
    covers: [],
    render: () => frame(<ProfilesWindow reveal={noop} />),
  },
  {
    id: "profiles-many",
    title: "Profiles — worst case",
    group: "Frame",
    covers: [],
    render: () => frame(<ProfilesWindow api={many} reveal={noop} />),
  },
  {
    id: "profiles-backups",
    title: "Backups",
    group: "Frame",
    covers: [],
    render: () => frame(<ProfilesWindow initialTab="backups" reveal={noop} />),
  },
  {
    id: "profiles-error",
    title: "Profiles — errors",
    group: "Frame",
    covers: [],
    render: () => frame(<ProfilesWindow api={failing} reveal={noop} />),
  },
];
