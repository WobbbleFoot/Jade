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
}: {
  api?: OnboardingApi;
  onSampleCreated?: (deckId: number) => void;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    void api
      .configGetJson(ONBOARDING_DONE_KEY)
      .then((r) => {
        if (live && r.status === "ok" && r.data !== true) setOpen(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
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
      }}
    />
  );
}
