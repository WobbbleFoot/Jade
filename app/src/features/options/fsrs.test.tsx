import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type AppError } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { OptionsApi } from "./api";
import { DeckOptions } from "./DeckOptions";
import {
  formatParams,
  isValidDate,
  metricValue,
  nearestPoint,
  parseParams,
  SIM_RETENTIONS,
} from "./fsrsLogic";
import { MOCK_OPTIMISED_PARAMS } from "../../ipc/mock/scenarios/options";

const withApi = (over: Partial<OptionsApi>): OptionsApi => ({ ...commands, ...over });
const TODAY = () => Promise.resolve(400);
const ERR: AppError = { kind: "Internal", message: "boom" };

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("fsrs logic", () => {
  it("parses parameter text", () => {
    expect(parseParams("")).toEqual({ ok: true, params: [] });
    const seventeen = Array.from({ length: 17 }, (_, i) => String(i / 10)).join(", ");
    expect(parseParams(seventeen).ok).toBe(true);
    expect(parseParams("1, 2, 3")).toEqual({ ok: false, reason: "count" });
    expect(parseParams("1, x")).toEqual({ ok: false, reason: "number" });
  });

  it("formats parameters", () => {
    expect(formatParams([0.123456, null, 2])).toBe("0.1235, 0, 2");
  });

  it("validates dates", () => {
    expect(isValidDate("")).toBe(true);
    expect(isValidDate("2024-02-29")).toBe(true);
    expect(isValidDate("2023-02-29")).toBe(false);
    expect(isValidDate("24-1-1")).toBe(false);
  });

  it("covers 0.70 to 0.99 and picks the nearest simulated point", () => {
    expect(SIM_RETENTIONS[0]).toBe(0.7);
    expect(SIM_RETENTIONS.at(-1)).toBe(0.99);
    const pts = [
      { desiredRetention: 0.8, reviewsPerDay: 10, minutesPerDay: 2, memorized: 5 },
      { desiredRetention: 0.9, reviewsPerDay: 20, minutesPerDay: 4, memorized: 7 },
    ];
    expect(nearestPoint(pts, 0.88)?.reviewsPerDay).toBe(20);
    expect(nearestPoint([], 0.9)).toBeNull();
    expect(
      metricValue(
        { desiredRetention: 0.9, reviewsPerDay: 20, minutesPerDay: 4, memorized: 7 },
        "minutes",
      ),
    ).toBe(4);
  });
});

describe("FSRS section", { timeout: 20_000 }, () => {
  it("shows the toggle, retention and the workload chart from the simulator", async () => {
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    expect(await screen.findByRole("switch", { name: "Use smart scheduling" })).toBeChecked();
    expect(
      await screen.findByRole("slider", { name: "How much you want to remember" }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/At 90%: about/)).toBeInTheDocument();
  });

  it("explains an unavailable preview instead of leaving a blank", async () => {
    const api = withApi({
      schedulerFsrsSimulate: () => Promise.resolve({ status: "error", error: ERR }),
    });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    expect(
      await screen.findByText(
        "The workload preview isn’t available right now.",
        {},
        { timeout: 5000 },
      ),
    ).toBeVisible();
  });

  it("turning FSRS off hides the controls; on recomputes memory", async () => {
    const user = userEvent.setup();
    const recompute = vi.fn(() =>
      Promise.resolve({ status: "ok" as const, data: { output: 0, changes: {} as never } }),
    );
    const set = vi.fn(() => Promise.resolve({ status: "ok" as const, data: {} as never }));
    const api = withApi({
      schedulerFsrsRecompute: recompute as never,
      configSetBool: set,
    });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    const sw = await screen.findByRole("switch", { name: "Use smart scheduling" });
    await user.click(sw);
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith("fsrs", false);
    });
    expect(await screen.findByText(/Smart scheduling is off/)).toBeVisible();
    expect(screen.queryByRole("slider", { name: "How much you want to remember" })).toBeNull();
    await user.click(screen.getByRole("switch", { name: "Use smart scheduling" }));
    await waitFor(() => {
      expect(recompute).toHaveBeenCalledTimes(1);
    });
  });

  it("optimises, shows old vs new fit, and applies the parameters to the draft", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Tune to my reviews" }));
    expect(await screen.findByText("Result")).toBeVisible();
    expect(screen.getByText("Your new settings fit your history better.")).toBeVisible();
    await user.click(screen.getByText("Details"));
    expect(screen.getByText("0.341")).toBeVisible();
    expect(screen.getByText("0.310")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Use these settings" }));
    const box = screen.getByRole("textbox", { name: "Memory settings (FSRS parameters)" });
    await waitFor(() => {
      expect((box as HTMLTextAreaElement).value).toContain(String(MOCK_OPTIMISED_PARAMS[0]));
    });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("says so when there is not enough data, and offers no Apply", async () => {
    const user = userEvent.setup();
    const api = withApi({
      schedulerFsrsComputeParams: () =>
        Promise.resolve({
          status: "ok",
          data: { params: [], fsrsItems: 3, notEnoughData: true },
        }),
    });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Tune to my reviews" }));
    expect(await screen.findByText(/aren’t enough reviews/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Use these settings" })).toBeNull();
  });

  it("cancels a running optimisation through jobsCancel", async () => {
    const user = userEvent.setup();
    let release: (v: never) => void = () => undefined;
    const cancel = vi.fn(() => Promise.resolve({ status: "ok" as const, data: null }));
    const api = withApi({
      jobsCancel: cancel,
      schedulerFsrsComputeParams: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Tune to my reviews" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    release({ status: "error", error: { kind: "Interrupted", message: "cancelled" } } as never);
    expect(await screen.findByText(/Cancelled\. Nothing was changed/)).toBeVisible();
    expect(screen.queryByText("Result")).toBeNull();
  });

  it("evaluates the current parameters", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Check how well it fits" }));
    expect(await screen.findByText("Evaluation")).toBeVisible();
    expect(screen.getByText("0.341")).toBeVisible();
  });

  it("rejects bad parameters inline and keeps the draft clean", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    const box = await screen.findByRole("textbox", { name: "Memory settings (FSRS parameters)" });
    await user.type(box, "1, 2, 3");
    await user.tab();
    expect(await screen.findByText(/full set of settings/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("flags an invalid ignore-before date and blocks optimising", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    await user.type(
      await screen.findByRole("textbox", { name: "Ignore reviews before" }),
      "2023-02-30",
    );
    expect(await screen.findByText("Enter a date as YYYY-MM-DD.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Tune to my reviews" })).toBeDisabled();
  });

  it("trains on the search when one is set", async () => {
    const user = userEvent.setup();
    const compute = vi.fn(() =>
      Promise.resolve({
        status: "ok" as const,
        data: { params: [], fsrsItems: 0, notEnoughData: true },
      }),
    );
    const api = withApi({ schedulerFsrsComputeParams: compute });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await user.type(
      await screen.findByRole("textbox", { name: "Cards to learn from" }),
      "deck:Med",
    );
    await user.click(screen.getByRole("button", { name: "Tune to my reviews" }));
    await waitFor(() => {
      expect(compute).toHaveBeenCalled();
    });
    const call = compute.mock.calls[0] as unknown as [unknown, unknown, number];
    expect(call[0]).toEqual({ search: "deck:Med" });
    expect(call[1]).toBeNull();
  });

  it("reschedules after Save only when the toggle is on and FSRS inputs changed", async () => {
    const user = userEvent.setup();
    const reschedule = vi.fn(() =>
      Promise.resolve({ status: "ok" as const, data: { output: 0, changes: {} as never } }),
    );
    const api = withApi({ schedulerFsrsReschedule: reschedule as never });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await user.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
    const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
    slider.focus();
    await user.keyboard("{ArrowRight}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(reschedule).toHaveBeenCalledTimes(1);
    });
  });

  it("does not reschedule when the toggle is off", async () => {
    const user = userEvent.setup();
    const reschedule = vi.fn();
    const api = withApi({ schedulerFsrsReschedule: reschedule as never });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
    slider.focus();
    await user.keyboard("{ArrowRight}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    });
    expect(reschedule).not.toHaveBeenCalled();
  });
});
