/**
 * Says that automatic backups fail (DAMAGED-WAY-OUT E): one message that stays until they work
 * again or another profile is open. Closed by the user it stays away until backups work and fail
 * once more, or until the next launch. Main window only (HeadlessMounts.tsx).
 */
import { useEffect, useState } from "react";
import { toast } from "../design/primitives/toast-store";
import { STRINGS } from "../features/profiles/strings";
import type { BackupCause } from "../ipc/bindings";
import { followHealth } from "./collection-health";
import { useCommandBus } from "./useActionHandlers";

const s = STRINGS.backupNotice;
const ID = "backup-trouble";

export default function BackupNotice() {
  const bus = useCommandBus();
  const [cause, setCause] = useState<BackupCause | null>(null);
  const [closed, setClosed] = useState(false);
  useEffect(
    () =>
      followHealth(({ backupTrouble }) => {
        setCause(backupTrouble?.cause ?? null);
        if (backupTrouble === null) setClosed(false);
      }),
    [],
  );
  useEffect(() => {
    if (cause === null || closed) return undefined;
    toast.show({
      id: ID,
      title: s.title,
      description: s.body[cause],
      kind: "error",
      duration: Infinity,
      // It can't free disk space.
      action:
        cause === "data"
          ? {
              label: s.checkDatabase,
              onAction: () => {
                bus.dispatch("checkDatabase", "program");
              },
            }
          : undefined,
      onDismiss: (reason) => {
        if (reason !== "programmatic") setClosed(true);
      },
    });
    return () => {
      toast.dismiss(ID);
    };
  }, [cause, closed, bus]);
  return null;
}
