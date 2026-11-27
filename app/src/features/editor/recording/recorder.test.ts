import { pickFormat, recordingFilename, startRecording, type RecorderEnv } from "./recorder";

class FakeRecorder {
  static isTypeSupported = (t: string) => t.startsWith("audio/ogg");
  state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])]) });
    this.onstop?.();
  }
}

const track = () => ({ stop: vi.fn() });
const env = (over: Partial<RecorderEnv> = {}): RecorderEnv => {
  const t = track();
  let n = 1_700_000_000_000;
  return {
    getUserMedia: () => Promise.resolve({ getTracks: () => [t] } as unknown as MediaStream),
    MediaRecorder: FakeRecorder as unknown as RecorderEnv["MediaRecorder"],
    now: () => (n += 1500),
    ...over,
  };
};
const reject = (name: string) => () => Promise.reject(Object.assign(new Error(name), { name }));

describe("recorder", () => {
  it("names files rec-<ts>.<ext>", () => {
    expect(recordingFilename(Date.UTC(2026, 0, 2, 3, 4, 5), "webm")).toBe(
      "rec-20260102-030405.webm",
    );
  });

  it("picks the first supported container", () => {
    expect(pickFormat(env())).toEqual({ mime: "audio/ogg;codecs=opus", ext: "ogg" });
    expect(pickFormat(env({ MediaRecorder: undefined }))).toBeNull();
  });

  it("maps permission and device errors to states", async () => {
    expect(await startRecording(env({ getUserMedia: reject("NotAllowedError") }))).toEqual({
      status: "denied",
    });
    expect(await startRecording(env({ getUserMedia: reject("NotFoundError") }))).toEqual({
      status: "unavailable",
    });
    expect(await startRecording(env({ getUserMedia: reject("AbortError") }))).toEqual({
      status: "error",
    });
    expect(await startRecording(env({ getUserMedia: undefined }))).toEqual({
      status: "unavailable",
    });
  });

  it("records, reports level 0 without an analyser, and returns bytes", async () => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    const r = await startRecording(env());
    if (r.status !== "started") throw new Error("not started");
    expect(r.session.level()).toBe(0);
    const rec = await r.session.stop();
    expect(rec.filename).toMatch(/^rec-\d{8}-\d{6}\.ogg$/);
    expect([...rec.bytes]).toEqual([1, 2, 3]);
    expect(rec.durationMs).toBe(1500);
  });

  it("cancel releases the microphone", async () => {
    const t = track();
    const r = await startRecording(
      env({
        getUserMedia: () => Promise.resolve({ getTracks: () => [t] } as unknown as MediaStream),
      }),
    );
    if (r.status !== "started") throw new Error("not started");
    r.session.cancel();
    expect(t.stop).toHaveBeenCalled();
  });
});
