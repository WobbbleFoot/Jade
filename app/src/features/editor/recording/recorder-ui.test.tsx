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

// AW-WORK-c3 (DESIGN_SYSTEM §2.2, §3): new type map, grouped content on the sheet tile, and one
// filled primary pill per state that has a main action.
const OLD_TYPE =
  /(^|\s)(text-(body|callout|footnote|headline|subheadline|title-\d|large-title|numeral-xl)|shadow-raised|text-\[\d+(\.\d+)?px\])(\s|$)/;

function oldTokenClasses(): string[] {
  return Array.from(document.body.querySelectorAll("*"))
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TYPE.test(c));
}
const primaries = () =>
  screen.getByRole("dialog").querySelectorAll('button[data-variant="primary"]');

describe("RecorderDialog look (AW-WORK-c3)", () => {
  it("recording: no old token, the level sits on a sheet tile, Stop is the one primary", async () => {
    renderThemed(<RecorderDialog open onOpenChange={noop} env={okEnv()} />);
    const meter = await screen.findByRole("meter");
    expect(oldTokenClasses()).toEqual([]);
    expect(meter.closest("[data-tile]")).toHaveClass("bg-fill-3");
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]).toHaveTextContent("Stop");
  });

  it("review (insert): playback on a sheet tile, Insert is the one primary, also after a failed save", async () => {
    renderThemed(
      <RecorderDialog
        open
        onOpenChange={noop}
        env={okEnv()}
        onInsert={() => Promise.resolve(false)}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    const audio = await screen.findByLabelText("Recording playback");
    expect(audio.closest("[data-tile]")).toHaveClass("bg-fill-3");
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]).toHaveTextContent("Insert");
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    await screen.findByRole("alert");
    expect(oldTokenClasses()).toEqual([]);
  });

  it("review (compare): Close is the one primary", async () => {
    renderThemed(
      <RecorderDialog open onOpenChange={noop} mode="compare" env={okEnv()} onPlayCard={noop} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await screen.findByLabelText("Recording playback");
    expect(oldTokenClasses()).toEqual([]);
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]).toHaveTextContent("Close");
  });

  it("notices: no old token and one primary (Try Again, or Close with no retry)", async () => {
    const { unmount } = renderThemed(
      <RecorderDialog open onOpenChange={noop} env={failing("NotAllowedError")} />,
    );
    await screen.findByText("Microphone access is off");
    expect(oldTokenClasses()).toEqual([]);
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]).toHaveTextContent("Try Again");
    unmount();
    renderThemed(<RecorderDialog open onOpenChange={noop} env={failing("NotFoundError")} />);
    await screen.findByText("No microphone available");
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]).toHaveTextContent("Close");
  });
});
