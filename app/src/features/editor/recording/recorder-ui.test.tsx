import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../../design/testing";
import { RecorderDialog } from "./RecorderDialog";
import type { RecorderEnv } from "./recorder";
import { useRecordOwnVoice } from "./useRecordOwnVoice";

class FakeRecorder {
  static isTypeSupported = () => true;
  state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([9, 8])]) });
    this.onstop?.();
  }
}

let tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
const okEnv = (): RecorderEnv => {
  let n = 1_700_000_000_000;
  tracks = [{ stop: vi.fn() }];
  return {
    getUserMedia: () => Promise.resolve({ getTracks: () => tracks } as unknown as MediaStream),
    MediaRecorder: FakeRecorder as unknown as RecorderEnv["MediaRecorder"],
    now: () => (n += 1000),
  };
};
const failing = (name: string): RecorderEnv => ({
  ...okEnv(),
  getUserMedia: () => Promise.reject(Object.assign(new Error(name), { name })),
});
const noop = (): void => undefined;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:rec");
  URL.revokeObjectURL = vi.fn();
});

describe("RecorderDialog", () => {
  it("records, plays back, then inserts and closes", async () => {
    const onInsert = vi.fn<(rec: { filename: string }) => Promise<boolean>>(() =>
      Promise.resolve(true),
    );
    const onOpenChange = vi.fn();
    renderThemed(
      <RecorderDialog open onOpenChange={onOpenChange} env={okEnv()} onInsert={onInsert} />,
    );
    expect(await screen.findByRole("meter", { name: "Microphone level" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByLabelText("Recording playback")).toBeInTheDocument();
    expect(tracks[0]?.stop).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    await waitFor(() => {
      expect(onInsert).toHaveBeenCalledOnce();
    });
    expect(onInsert.mock.calls[0]?.[0].filename).toMatch(/^rec-.*\.webm$/);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("cancel releases the microphone and closes", async () => {
    const onOpenChange = vi.fn();
    renderThemed(<RecorderDialog open onOpenChange={onOpenChange} env={okEnv()} />);
    await screen.findByRole("meter");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(tracks[0]?.stop).toHaveBeenCalled();
  });

  it("keeps the take and shows an error when saving fails", async () => {
    renderThemed(
      <RecorderDialog
        open
        onOpenChange={noop}
        env={okEnv()}
        onInsert={() => Promise.resolve(false)}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await userEvent.click(await screen.findByRole("button", { name: "Insert" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(screen.getByLabelText("Recording playback")).toBeInTheDocument();
  });

  it("explains a denied microphone and offers a retry", async () => {
    renderThemed(<RecorderDialog open onOpenChange={noop} env={failing("NotAllowedError")} />);
    expect(await screen.findByText("Microphone access is off")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });

  it("explains a missing microphone without a retry", async () => {
    renderThemed(<RecorderDialog open onOpenChange={noop} env={failing("NotFoundError")} />);
    expect(await screen.findByText("No microphone available")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });

  it("compare mode offers card audio and stores nothing", async () => {
    const onPlayCard = vi.fn();
    renderThemed(
      <RecorderDialog
        open
        onOpenChange={noop}
        mode="compare"
        env={okEnv()}
        onPlayCard={onPlayCard}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await userEvent.click(await screen.findByRole("button", { name: "Play Card Audio" }));
    expect(onPlayCard).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Insert" })).toBeNull();
  });
});

describe("useRecordOwnVoice", () => {
  it("opens the dialog from start()", async () => {
    let start = noop;
    function Host() {
      const v = useRecordOwnVoice({ env: okEnv() });
      start = v.start;
      return v.dialog;
    }
    renderThemed(<Host />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      start();
    });
    expect(await screen.findByRole("dialog", { name: "Record Your Voice" })).toBeInTheDocument();
  });
});
