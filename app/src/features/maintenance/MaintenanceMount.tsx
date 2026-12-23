/**
 * Tools > Check Database / Check Media / Empty Cards (MAINTENANCE-MOUNT). The three menu actions
 * open the maintenance tools in a sheet over the main window, each on its own tab (a separate
 * window kind would change the IPC contract; the Profiles sheet works the same way). Choosing a
 * second tool while the sheet is open re-targets it. The sheet's code loads on the first action.
 */
import { lazy, Suspense, useRef, useState } from "react";
import { useActionHandlers } from "../../app-frame/useActionHandlers";
import { useCollectionEpoch } from "../../ipc/collection-epoch";
import type { MaintenanceApi } from "./api";
import type { MaintenanceTool } from "./MaintenanceWindow";

const MaintenanceSheet = lazy(() => import("./MaintenanceSheet"));

export default function MaintenanceMount({ api }: { api?: MaintenanceApi | undefined }) {
  const [open, setOpen] = useState<{ tool: MaintenanceTool; nonce: number } | null>(null);
  // Another profile or a restore closes the tool: its report names cards of the closed collection.
  const epoch = useCollectionEpoch();
  const [seenEpoch, setSeenEpoch] = useState(epoch);
  if (seenEpoch !== epoch) {
    setSeenEpoch(epoch);
    setOpen(null);
  }
  const counter = useRef(0);
  const show = (tool: MaintenanceTool) => {
    setOpen({ tool, nonce: ++counter.current });
  };
  useActionHandlers({
    checkDatabase: () => {
      show("checkDatabase");
    },
    checkMedia: () => {
      show("checkMedia");
    },
    emptyCards: () => {
      show("emptyCards");
    },
  });
  if (open === null) return null;
  return (
    <Suspense fallback={null}>
      <MaintenanceSheet
        api={api}
        tool={open.tool}
        nonce={open.nonce}
        onClose={() => {
          setOpen(null);
        }}
      />
    </Suspense>
  );
}
