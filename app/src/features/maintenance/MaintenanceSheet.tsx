/** The maintenance tools in a sheet over the main window. Loaded on first use. */
import { Sheet } from "../../design/primitives/Dialog";
import { defaultApi, type MaintenanceApi } from "./api";
import { MaintenanceWindow, type MaintenanceTool } from "./MaintenanceWindow";
import { STRINGS } from "./strings";

export default function MaintenanceSheet({
  api = defaultApi,
  tool,
  nonce,
  onClose,
}: {
  api?: MaintenanceApi | undefined;
  tool: MaintenanceTool;
  /** A new value re-targets the open sheet: the tools remount on `tool` and start afresh. */
  nonce: number;
  onClose: () => void;
}) {
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={STRINGS.window.title}
      size="lg"
      dismissible
    >
      <div className="flex h-[70dvh] min-h-0 flex-col">
        <MaintenanceWindow key={nonce} api={api} initialTool={tool} autoStart />
      </div>
    </Sheet>
  );
}
