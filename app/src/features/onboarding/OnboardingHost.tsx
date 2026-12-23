/**
 * Mount once in the main window (master wires it into the frame). Shows the welcome flow on
 * first launch (no `onboardingDone` flag) and whenever `showOnboarding` is dispatched
 * (Help -> "Show welcome again").
 */
import { useEffect, useState } from "react";
import { useActionHandlers } from "../../app-frame/useActionHandlers";
import { defaultApi, ONBOARDING_DONE_KEY, type OnboardingApi } from "./api";
import { OnboardingFlow } from "./OnboardingFlow";

export function OnboardingHost({
  api = defaultApi,
  onSampleCreated,
  onClosed,
}: {
  api?: OnboardingApi;
  onSampleCreated?: (deckId: number) => void;
  /** The welcome was finished or dismissed, or isn't needed after all. */
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    void api
      .configGetJson(ONBOARDING_DONE_KEY)
      .then((r) => {
        if (!live) return;
        if (r.status === "ok" && r.data !== true) setOpen(true);
        else onClosed?.();
      })
      .catch(() => {
        if (live) onClosed?.();
      });
    return () => {
      live = false;
    };
    // `onClosed` only reports: a new one doesn't ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  useActionHandlers({
    showOnboarding: () => {
      setOpen(true);
    },
  });

  return (
    <OnboardingFlow
      open={open}
      api={api}
      onSampleCreated={onSampleCreated}
      onClose={() => {
        setOpen(false);
        onClosed?.();
      }}
    />
  );
}
