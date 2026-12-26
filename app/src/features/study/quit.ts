/** Closing the window waits for the answers given in Study (QUIT-KEEPS, `platform/leave.ts`). */
import { toast } from "../../design/primitives/toast-store";
import { closeAfter } from "../../platform/leave";
import { STUDY_STRINGS } from "./strings";

export function closeAfterAnswer(written: Promise<boolean>): void {
  let told: string | null = null;
  closeAfter(written, () => {
    told = toast.show({
      title: STUDY_STRINGS.quit.title,
      description: STUDY_STRINGS.quit.body,
      kind: "error",
      duration: Infinity,
    });
  });
  // This very answer is written after all: it only took long.
  void written.then((ok) => {
    if (ok && told !== null) toast.dismiss(told);
  });
}
