/**
 * Gallery entries for the welcome flow (P11.17, AW-READ-b4). `onboarding` is the opener the
 * keyboard flow uses (e2e/a11y/keyboard.flows.spec.ts); the others draw each slide and the start
 * choices open, so they are in the visual baselines (DESIGN_SYSTEM §5.10). An open modal covers
 * the page, so those are `isolated` (`?section=onboarding-slide-1`).
 */
import { useState } from "react";
import { Button } from "../../design/primitives";
import type { GallerySection } from "../dev-gallery/layout";
import { OnboardingFlow } from "./OnboardingFlow";

function Demo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        Open: welcome
      </Button>
      <OnboardingFlow
        open={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/** One step, open from the first frame. Finishing closes it, as in the app. */
function Step({ step }: { step: number }) {
  const [open, setOpen] = useState(true);
  return (
    <OnboardingFlow
      open={open}
      initialStep={step}
      onClose={() => {
        setOpen(false);
      }}
    />
  );
}

const step = (id: string, title: string, index: number): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  isolated: true,
  render: () => <Step step={index} />,
});

export const ONBOARDING_SECTIONS: GallerySection[] = [
  {
    id: "onboarding",
    title: "Onboarding - welcome",
    group: "Frame",
    covers: [],
    render: () => <Demo />,
  },
  step("onboarding-slide-1", "Onboarding - slide 1", 0),
  step("onboarding-slide-2", "Onboarding - slide 2", 1),
  step("onboarding-slide-3", "Onboarding - slide 3", 2),
  step("onboarding-choices", "Onboarding - start choices", 3),
];
