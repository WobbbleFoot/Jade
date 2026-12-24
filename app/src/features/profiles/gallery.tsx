/** Gallery entries for Profiles and Backups (P12.09). Master registers `...PROFILES_SECTIONS`. */
import type { GallerySection } from "../dev-gallery/layout";
import { commands, type OpenProblem } from "../../ipc/bindings";
import type { ProfilesApi } from "./api";
import { ProfilesWindow } from "./ProfilesWindow";
import { RecoveryMessage } from "./RecoveryScreen";
import { RestoreSheet } from "./RestoreSheet";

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

const problem = (reason: OpenProblem["reason"], backups: number): OpenProblem => ({
  profile: "User 1",
  reason,
  folder: "/profiles/User 1/collection.db",
  backups: Array.from({ length: backups }, (_, i) => ({
    path: `/backups/backup-${String(i)}.colpkg`,
    created: 1_795_000_000 - i * 86_400,
    sizeBytes: 1_482_112 - i * 9_000,
  })),
});
const PROBLEMS = [
  problem("damaged", 3),
  problem("missing", 3),
  problem("damaged", 0),
  problem("missing", 0),
  problem("inUse", 3),
  problem("newer", 3),
  problem("unreadable", 3),
];
const nothing = () => undefined;
const nowhere = {
  restore: nothing,
  tryAgain: nothing,
  openAnother: nothing,
  showFolder: nothing,
};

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
  {
    id: "recovery-states",
    title: "Recovery — every reason a profile can’t be opened",
    group: "Frame",
    covers: [],
    render: () => (
      <div className="flex w-full max-w-3xl flex-col divide-y divide-separator">
        {PROBLEMS.map((p, i) => (
          <RecoveryMessage key={i} problem={p} run={nowhere} />
        ))}
      </div>
    ),
  },
  {
    id: "recovery-restore",
    title: "Recovery — the backups to restore",
    group: "Frame",
    covers: [],
    isolated: true,
    render: () => (
      <RestoreSheet
        problem={problem("damaged", 30)}
        api={commands}
        reveal={nothing}
        onClose={nothing}
        onOpened={nothing}
        onStillClosed={nothing}
      />
    ),
  },
];
