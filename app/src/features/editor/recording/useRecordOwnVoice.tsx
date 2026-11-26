/**
 * "Record own voice" for the reviewer (V, P12.06). The reviewer owns no recording logic: it calls
 * `start()` from its `recordVoice` action handler and renders `dialog` once.
 *
 *   const voice = useRecordOwnVoice({ onPlayCard: () => frame.current?.replayAudio() });
 *   recordVoice: () => voice.start(),
 *   …
 *   {voice.dialog}
 *
 * Nothing is stored: the take lives in memory for comparison and is discarded on close.
 */
import { type ReactNode, useState } from "react";
import { RecorderDialog } from "./RecorderDialog";
import type { RecorderEnv } from "./recorder";

export interface RecordOwnVoiceOptions {
  onPlayCard?: () => void;
  env?: RecorderEnv;
}

export function useRecordOwnVoice(opts: RecordOwnVoiceOptions = {}): {
  start: () => void;
  dialog: ReactNode;
} {
  const [open, setOpen] = useState(false);
  return {
    start: () => {
      setOpen(true);
    },
    dialog: (
      <RecorderDialog
        open={open}
        onOpenChange={setOpen}
        mode="compare"
        {...(opts.onPlayCard ? { onPlayCard: opts.onPlayCard } : {})}
        {...(opts.env ? { env: opts.env } : {})}
      />
    ),
  };
}
