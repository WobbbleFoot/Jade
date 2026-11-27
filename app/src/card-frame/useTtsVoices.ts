/**
 * Installed TTS voices grouped by language, for the Settings voice list (P12.05). Updates when
 * the platform reports new voices (`voiceschanged`). Empty when there is no synthesiser.
 */
import { useEffect, useState } from "react";
import { type SynthLike, systemSynth, type VoiceLike, voicesByLanguage } from "./tts";

export function useTtsVoices(synth: SynthLike | null = systemSynth()): Map<string, VoiceLike[]> {
  const [voices, setVoices] = useState<Map<string, VoiceLike[]>>(() =>
    voicesByLanguage(synth?.getVoices() ?? []),
  );
  useEffect(() => {
    if (!synth?.addEventListener) return;
    const update = () => {
      setVoices(voicesByLanguage(synth.getVoices()));
    };
    synth.addEventListener("voiceschanged", update);
    return () => {
      synth.removeEventListener?.("voiceschanged", update);
    };
  }, [synth]);
  return voices;
}
