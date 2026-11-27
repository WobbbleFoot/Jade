/**
 * Gallery entry for the welcome flow (P11.17). Registration in `dev-gallery/registry.ts` and
 * `section-ids.ts` is master-owned: add `...ONBOARDING_SECTIONS`.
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

export const ONBOARDING_SECTIONS: GallerySection[] = [
  {
    id: "onboarding",
    title: "Onboarding - welcome",
    group: "Frame",
    covers: [],
    render: () => <Demo />,
  },
];
