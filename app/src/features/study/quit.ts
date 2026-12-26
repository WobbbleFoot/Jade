/** Closing the window waits for the answers given in Study (QUIT-KEEPS, `platform/leave.ts`). */
import { toast } from "../../design/primitives/toast-store";
import { closeAfter } from "../../platform/leave";
import { STUDY_STRINGS } from "./strings";

export function closeAfterAnswer(written: Promise<boolean>): void {
  closeAfter(written, () => {
    toast.show({
      id: "answer-not-saved",
      title: STUDY_STRINGS.quit.title,
      description: STUDY_STRINGS.quit.body,
      kind: "error",
      duration: Infinity,
    });
  });
}
