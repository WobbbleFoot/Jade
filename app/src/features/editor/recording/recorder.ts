/**
 * Microphone recording (P12.06), independent of React. Wraps `getUserMedia` + `MediaRecorder` +
 * an `AnalyserNode` level meter behind an injectable environment so every state (granted,
 * denied, no microphone, unsupported) is testable. The recorded bytes are never written here:
 * callers store them through the core media command (`insertMediaFile` → `media_add_file`).
 * No network is involved.
 */

export interface RecorderEnv {
  getUserMedia?: ((c: MediaStreamConstraints) => Promise<MediaStream>) | undefined;
  MediaRecorder?: (typeof MediaRecorder & { isTypeSupported?: (t: string) => boolean }) | undefined;
  AudioContext?: (new () => AudioContext) | undefined;
  now: () => number;
}

export function browserRecorderEnv(): RecorderEnv {
  const g = globalThis as unknown as {
    navigator?: { mediaDevices?: MediaDevices };
    MediaRecorder?: RecorderEnv["MediaRecorder"];
    AudioContext?: RecorderEnv["AudioContext"];
  };
  const md = g.navigator?.mediaDevices;
  return {
    getUserMedia: md ? (c) => md.getUserMedia(c) : undefined,
    MediaRecorder: g.MediaRecorder,
    AudioContext: g.AudioContext,
    now: () => Date.now(),
  };
}

const MIME_CANDIDATES = [
  ["audio/webm;codecs=opus", "webm"],
  ["audio/ogg;codecs=opus", "ogg"],
  ["audio/mp4", "m4a"],
] as const;

/** First container the webview can record, with the file extension field HTML will use. */
export function pickFormat(env: RecorderEnv): { mime: string; ext: string } | null {
  const MR = env.MediaRecorder;
  if (!MR) return null;
  for (const [mime, ext] of MIME_CANDIDATES) {
    if (typeof MR.isTypeSupported !== "function" || MR.isTypeSupported(mime)) return { mime, ext };
  }
  return null;
}

/** `rec-<ts>.<ext>` (timestamp: UTC, `YYYYMMDD-HHMMSS`). */
export function recordingFilename(ms: number, ext: string): string {
  const d = new Date(ms).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `rec-${d}.${ext}`;
}

export interface Recording {
  bytes: Uint8Array;
  mime: string;
  filename: string;
  durationMs: number;
  /** Object URL for playback before insertion; revoke with `URL.revokeObjectURL`. */
  url: string;
}

export interface RecorderSession {
  /** Current input level, 0..1 (RMS of the latest samples). */
  level(): number;
  stop(): Promise<Recording>;
  cancel(): void;
}

export type StartResult =
  { status: "started"; session: RecorderSession } | { status: "denied" | "unavailable" | "error" };

export async function startRecording(env: RecorderEnv): Promise<StartResult> {
  const fmt = pickFormat(env);
  if (!env.getUserMedia || !fmt || !env.MediaRecorder) return { status: "unavailable" };
  let stream: MediaStream;
  try {
    stream = await env.getUserMedia({ audio: true });
  } catch (e) {
    const name = (e as { name?: string }).name ?? "";
    if (name === "NotAllowedError" || name === "SecurityError") return { status: "denied" };
    if (name === "NotFoundError" || name === "OverconstrainedError" || name === "NotReadableError")
      return { status: "unavailable" };
    return { status: "error" };
  }
  const stopTracks = () => {
    for (const t of stream.getTracks()) t.stop();
  };
  try {
    const recorder = new env.MediaRecorder(stream, { mimeType: fmt.mime });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    let ctx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    if (env.AudioContext) {
      ctx = new env.AudioContext();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
    }
    const samples = new Uint8Array(analyser?.fftSize ?? 0);
    const startedAt = env.now();
    let finished = false;
    const teardown = () => {
      finished = true;
      stopTracks();
      if (ctx) void ctx.close().catch(() => undefined);
    };
    recorder.start();
    return {
      status: "started",
      session: {
        level() {
          if (!analyser || finished) return 0;
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const v of samples) sum += ((v - 128) / 128) ** 2;
          return Math.min(1, Math.sqrt(sum / samples.length) * 2.5);
        },
        stop() {
          return new Promise<Recording>((resolve, reject) => {
            recorder.onstop = () => {
              teardown();
              const blob = new Blob(chunks, { type: fmt.mime });
              blob
                .arrayBuffer()
                .then((buf) => {
                  resolve({
                    bytes: new Uint8Array(buf),
                    mime: fmt.mime,
                    filename: recordingFilename(startedAt, fmt.ext),
                    durationMs: Math.max(0, env.now() - startedAt),
                    url: URL.createObjectURL(blob),
                  });
                })
                .catch(reject);
            };
            recorder.onerror = () => {
              teardown();
              reject(new Error("recorder error"));
            };
            recorder.stop();
          });
        },
        cancel() {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          if (recorder.state !== "inactive") recorder.stop();
          teardown();
        },
      },
    };
  } catch {
    stopTracks();
    return { status: "error" };
  }
}
