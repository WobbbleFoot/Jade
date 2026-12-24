/**
 * What the main window shows instead of the app when a profile's collection can't be opened
 * (DAMAGED-WAY-OUT D): why, and the ways on. Loaded only then, by `app-frame/RecoveryGate.tsx`.
 *
 * Which ways on depends on the reason: a backup is offered only when the collection file is
 * damaged or missing. In every other case the collection may be fine, and replacing it would lose
 * what isn't in the backup. Nothing is replaced from the first press: Restore Backup… opens the
 * list, and that asks once more.
 */
import { type Ref, useEffect, useRef, useState } from "react";
import { useActionHandlers } from "../../app-frame/useActionHandlers";
import { SrH1 } from "../../app-frame/SrH1";
import { STRINGS as FRAME } from "../../app-frame/strings";
import { Button } from "../../design/primitives/Button";
import { Sheet } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ToastViewport } from "../../design/primitives/Toast";
import { detectPlatform, isTauriRuntime, useOptionalAppearance } from "../../design/theme";
import type { OpenProblem } from "../../ipc/bindings";
import { defaultApi, defaultReveal, type ProfilesApi, type Reveal } from "./api";
import { ProfilesPanel } from "./ProfilesPanel";
import { describe, type Way } from "./recovery";
import { RestoreSheet } from "./RestoreSheet";
import { STRINGS } from "./strings";

const s = STRINGS.recovery;

export interface RecoveryScreenProps {
  problem: OpenProblem;
  /** A profile is open now. */
  onOpened: () => void;
  api?: ProfilesApi | undefined;
  reveal?: Reveal | undefined;
  /** Whether the app runs in Tauri (default: detected); on macOS the title bar is then ours. */
  tauri?: boolean | undefined;
}

export default function RecoveryScreen({
  problem,
  onOpened,
  api = defaultApi,
  reveal = defaultReveal,
  tauri,
}: RecoveryScreenProps) {
  const [sheet, setSheet] = useState<"restore" | "profiles" | null>(null);
  const [trying, setTrying] = useState(false);
  /** What came of the last press, under the buttons. */
  const [note, setNote] = useState("");
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    primary.current?.focus();
  }, []);
  // Another reason has other buttons, so the pressed one may be gone.
  useEffect(() => {
    if (document.activeElement === document.body) primary.current?.focus();
  }, [problem]);
  // Nor may a backup be put in place any more, if it isn't the damage or the missing file now.
  if (sheet === "restore" && !describe(problem).canRestore) setSheet(null);
  const appearance = useOptionalAppearance();
  const platform = appearance?.resolved.platform ?? detectPlatform();
  const showFile = (path: string) => {
    reveal(path).catch(() => {
      setNote(STRINGS.backups.showFailed);
    });
  };
  const openAnother = () => {
    setSheet("profiles");
  };
  // The menu bar still works: its Switch Profile… is this.
  useActionHandlers({ switchProfile: openAnother });

  const run: Record<Way, () => void> = {
    restore: () => {
      setSheet("restore");
    },
    openAnother,
    tryAgain: () => {
      setTrying(true);
      setNote("");
      void api.profilesOpen(problem.profile).then((r) => {
        if (r.status === "ok") {
          onOpened();
          return;
        }
        setTrying(false);
        setNote(s.stillFails);
      });
    },
    showFolder: () => {
      setNote("");
      showFile(problem.folder);
    },
  };

  return (
    <main className="flex h-dvh flex-col bg-window">
      {(tauri ?? isTauriRuntime()) && platform === "mac" && (
        <div data-tauri-drag-region="" className="h-12 shrink-0" />
      )}
      <SrH1>{describe(problem).title}</SrH1>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <RecoveryMessage problem={problem} trying={trying} note={note} run={run} first={primary} />
      </div>
      {sheet === "restore" && (
        <RestoreSheet
          problem={problem}
          api={api}
          onClose={() => {
            setSheet(null);
          }}
          reveal={showFile}
          onOpened={onOpened}
          onStillClosed={() => {
            setSheet(null);
            setNote(s.stillFails);
          }}
        />
      )}
      {sheet === "profiles" && (
        <Sheet
          open
          dismissible
          size="lg"
          title={STRINGS.tabs.profiles}
          onOpenChange={(open) => {
            if (!open) setSheet(null);
          }}
        >
          <div className="flex h-[70dvh] min-h-0 flex-col">
            <ProfilesPanel
              api={api}
              reveal={reveal}
              failed={problem.profile}
              onSwitched={onOpened}
            />
          </div>
        </Sheet>
      )}
      <ToastViewport label={FRAME.toast.region} closeLabel={FRAME.toast.close} />
    </main>
  );
}

/** Why, and the ways on. The page around it is the caller's (the gallery shows every reason). */
export function RecoveryMessage({
  problem,
  trying = false,
  note = "",
  run,
  first,
}: {
  problem: OpenProblem;
  trying?: boolean;
  /** What came of the last press. */
  note?: string;
  run: Readonly<Record<Way, () => void>>;
  /** The primary button. */
  first?: Ref<HTMLButtonElement>;
}) {
  const { title, body, primary, others } = describe(problem);
  const button = (way: Way) => ({
    loading: way === "tryAgain" && trying,
    onClick: run[way],
    children: s.ways[way],
  });
  return (
    <div className="my-auto flex flex-col items-center py-12">
      <div role="alert">
        <EmptyState
          className="min-h-0! py-0!"
          title={title}
          description={body}
          action={<Button ref={first} variant="primary" {...button(primary)} />}
          secondaryAction={
            <div className="flex flex-wrap justify-center gap-2">
              {others.map((way) => (
                <Button key={way} variant="plain" {...button(way)} />
              ))}
            </div>
          }
        />
      </div>
      {/* Always there, so what appears in it is announced; it never moves the buttons. */}
      <p role="status" className="mt-3 min-h-6 px-8 text-center text-ui text-label-2">
        {note}
      </p>
    </div>
  );
}
