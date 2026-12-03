/**
 * Gallery entries for the sync UI (P13.07). Registration in `dev-gallery/registry.ts` and
 * `section-ids.ts` is master-owned: add `...SYNC_SECTIONS` (ids below) there.
 * Every state is driven by a fake `SyncApi`, so no backend is needed.
 */
import { useEffect } from "react";
import type { GallerySection } from "../dev-gallery/layout";
import { Variant } from "../dev-gallery/layout";
import type { AppError, Progress, SyncOutcome, SyncStatus } from "../../ipc/bindings";
import { noop, type SyncApi } from "./api";
import { AccountSheet } from "./AccountSheet";
import { CloseSyncOverlay } from "./CloseSyncOverlay";
import { FullSyncDialog } from "./FullSyncDialog";
import { SyncButton, type SyncButtonState } from "./SyncButton";
import { SyncPanel } from "./SyncPanel";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const fail = (error: AppError) => Promise.resolve({ status: "error" as const, error });
const never = <T,>() => new Promise<T>(noop);

function fake(over: Partial<SyncApi> = {}, status: SyncStatus = "idle"): SyncApi {
  return {
    syncLogin: () => ok(null),
    syncLogout: () => ok(null),
    syncStatus: () => ok(status),
    syncWhoami: () => ok({ serverUrl: "https://sync.example.com", username: "ada" }),
    syncRegister: () => ok(null),
    syncFullSyncSummary: () =>
      ok({
        local: { notes: 1240, cards: 2310, revlog: 18400 },
        server: { notes: 980, cards: 1760, revlog: 15200 },
        localLastSync: null,
        localModified: 1_760_000_000_000,
        serverModified: 1_759_000_000_000,
      }),
    syncCollection: () => ok<SyncOutcome>("success"),
    syncFull: () => ok(null),
    syncMedia: () => ok(null),
    jobsCancel: () => ok(null),
    jobsNewId: () => ok(1 << 20),
    listenProgress: () => Promise.resolve(noop),
    listenState: () => Promise.resolve(noop),
    ...over,
  };
}

const signedOut = fake({ syncStatus: () => fail({ kind: "SyncAuth", message: "gallery" }) });

const bus: { emit: ((j: number, p: Progress) => void) | null } = { emit: null };

/** Starts a sync on mount, then (optionally) reports progress for the running job. */
function Auto({ api, progress }: { api: SyncApi; progress?: Progress }) {
  useEffect(() => {
    const t = setTimeout(() => {
      const buttons = document.querySelectorAll<HTMLButtonElement>("[data-auto-sync-root] button");
      for (const b of buttons) if (b.textContent === "Sync now") b.click();
    }, 50);
    return () => {
      clearTimeout(t);
    };
  }, []);
  const driven: SyncApi = {
    ...api,
    listenProgress: (cb) => {
      bus.emit = cb;
      return Promise.resolve(noop);
    },
    syncCollection: (id) => {
      if (progress) setTimeout(() => bus.emit?.(id, progress), 20);
      return api.syncCollection(id);
    },
  };
  return (
    <div data-auto-sync-root className="max-w-xl">
      <SyncPanel api={driven} />
    </div>
  );
}

const frame = (node: React.ReactNode) => (
  <div className="w-full max-w-xl rounded-lg border border-separator bg-window">{node}</div>
);

const BUTTON_STATES: SyncButtonState[] = ["idle", "syncing", "error", "needsFullSync", "signedOut"];

export const SYNC_SECTIONS: GallerySection[] = [
  {
    id: "sync-button",
    title: "Sync — toolbar button",
    group: "Controls",
    covers: [],
    render: () => (
      <div className="flex flex-wrap gap-6">
        {BUTTON_STATES.map((s) => (
          <Variant key={s} label={s}>
            <SyncButton state={s} onClick={noop} />
          </Variant>
        ))}
      </div>
    ),
  },
  {
    id: "sync-panel",
    title: "Sync — settings (signed in)",
    group: "Frame",
    covers: [],
    render: () => frame(<SyncPanel api={fake()} />),
  },
  {
    id: "sync-panel-signed-out",
    title: "Sync — settings (signed out)",
    group: "Frame",
    covers: [],
    render: () => frame(<SyncPanel api={signedOut} />),
  },
  {
    id: "sync-panel-syncing",
    title: "Sync — progress and cancel",
    group: "Frame",
    covers: [],
    render: () =>
      frame(
        <Auto
          api={fake({ syncCollection: () => never() })}
          progress={{ label: "sync-download-chunk", current: 3, total: 8 }}
        />,
      ),
  },
  {
    id: "sync-panel-network-error",
    title: "Sync — network error",
    group: "Frame",
    covers: [],
    render: () =>
      frame(
        <Auto api={fake({ syncCollection: () => fail({ kind: "Io", message: "gallery" }) })} />,
      ),
  },
  {
    id: "sync-panel-server-old",
    title: "Sync — server too old",
    group: "Frame",
    covers: [],
    render: () =>
      frame(
        <Auto
          api={fake({
            syncCollection: () =>
              fail({
                kind: "InvalidInput",
                message: "gallery",
                details: { reason: "serverTooOld" },
              }),
          })}
        />,
      ),
  },
  {
    id: "sync-account-sheet",
    title: "Sync — sign in sheet",
    group: "Overlays",
    covers: [],
    isolated: true,
    render: () => <AccountSheet open onOpenChange={noop} onSignIn={() => Promise.resolve(null)} />,
  },
  {
    id: "sync-full-dialog",
    title: "Sync — full sync choice",
    group: "Overlays",
    covers: [],
    isolated: true,
    render: () => (
      <FullSyncDialog
        open
        reason="firstSync"
        onOpenChange={noop}
        onChoose={noop}
        loadSummary={() =>
          fake()
            .syncFullSyncSummary()
            .then((r) => (r.status === "ok" ? r.data : null))
        }
      />
    ),
  },
  {
    id: "sync-close-overlay",
    title: "Sync — syncing before closing",
    group: "Overlays",
    covers: [],
    isolated: true,
    render: () => (
      <CloseSyncOverlay
        phase="syncing"
        fullRunning={false}
        progress={{ label: "sync-upload-chunk", current: 1, total: 3 }}
        closeNow={noop}
        confirmAbandon={noop}
        keepWaiting={noop}
      />
    ),
  },
  {
    id: "sync-close-full",
    title: "Sync — closing during a full sync",
    group: "Overlays",
    covers: [],
    isolated: true,
    render: () => (
      <CloseSyncOverlay
        phase="confirmAbandon"
        fullRunning
        progress={{ label: "sync-full-upload", current: 0, total: null }}
        closeNow={noop}
        confirmAbandon={noop}
        keepWaiting={noop}
      />
    ),
  },
];
