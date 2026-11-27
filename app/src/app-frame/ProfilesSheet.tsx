/** The Profiles and Backups sheet. Loaded on first use (kept out of the startup chunk). */
import { Sheet } from "../design/primitives/Dialog";
import { ProfilesWindow, type ProfilesTab } from "../features/profiles/ProfilesWindow";
import { defaultApi, type ProfilesApi } from "../features/profiles/api";
import { announceRestore } from "./restore";
import { STRINGS } from "./strings";

export default function ProfilesSheet({
  api,
  tab,
  onClose,
}: {
  api: ProfilesApi | undefined;
  tab: ProfilesTab;
  onClose: () => void;
}) {
  const resolved = api ?? defaultApi;
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={STRINGS.profiles.title}
      size="lg"
      dismissible
    >
      <div className="flex h-[70dvh] min-h-0 flex-col">
        <ProfilesWindow
          api={resolved}
          initialTab={tab}
          onRestored={() => {
            void announceRestore(resolved);
          }}
        />
      </div>
    </Sheet>
  );
}
