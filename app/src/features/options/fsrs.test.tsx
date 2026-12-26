import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, events, type AppError, type Progress } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { type OptionsApi, useDeckOptions } from "./api";
import { DeckOptions } from "./DeckOptions";
import {
  formatParams,
  isValidDate,
  metricValue,
  nearestPoint,
  parseParams,
  SIM_RETENTIONS,
} from "./fsrsLogic";
import { normalOf } from "./logic";
import { FSRS_RECOMPUTE_JOB_ID } from "./useFsrsRecompute";
import { MOCK_OPTIMISED_PARAMS } from "../../ipc/mock/scenarios/options";

const withApi = (over: Partial<OptionsApi>): OptionsApi => ({ ...commands, ...over });
const TODAY = () => Promise.resolve(400);
/** What is on screen, not the same words said to a screen reader. */
const SHOWN = { ignore: '[role="status"]' };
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

  // A-I18N-DIGITS
  it("reads parameters typed in Arabic-Indic, Persian and Bengali digits", () => {
    for (const one of ["٠.٢٥", "۰.۲۵", "০.২৫", "٠٫٢٥", "۰٫۲۵"])
      expect(parseParams(Array.from({ length: 17 }, () => one).join(", "))).toEqual({
        ok: true,
        params: Array.from({ length: 17 }, () => 0.25),
      });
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
    const api = { ...withApi({ configSetBool: set }), schedulerFsrsRecompute: recompute as never };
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
      expect(set).toHaveBeenLastCalledWith("fsrs", true);
    });
    expect(
      await screen.findByRole("slider", { name: "How much you want to remember" }),
    ).toBeVisible();
    // The command itself updates every card (A-HOOK-FSRS): no second pass over this preset's.
    expect(recompute).not.toHaveBeenCalled();
  });

  /** FSRS off in the mock collection, with the switch on screen. */
  const openWithFsrsOff = async (over: Partial<OptionsApi>) => {
    await commands.configSetBool("fsrs", false);
    renderThemed(<DeckOptions deckId={1} api={withApi(over)} today={TODAY} />);
    const sw = await screen.findByRole("switch", { name: "Use smart scheduling" });
    await waitFor(() => {
      expect(sw).toBeEnabled();
    });
    expect(sw).not.toBeChecked();
    return userEvent.setup();
  };
  const smartSwitch = () => screen.getByRole("switch", { name: "Use smart scheduling" });

  /** `configSetBool` as core runs it: the switch is written, then the cards are updated as a job. */
  const slowUpdate = (failing = false) => {
    let end: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    const configSetBool: OptionsApi["configSetBool"] = async (key, value) => {
      const r = await commands.configSetBool(key, value);
      if (!value) return r;
      await ended;
      // A cancelled update is no error to core: the switch was saved.
      return failing ? { status: "error", error: ERR } : r;
    };
    return { configSetBool, end };
  };
  const report = (current: number, jobId = FSRS_RECOMPUTE_JOB_ID) =>
    act(() =>
      events.progress.emit({
        jobId,
        progress: { label: "progress.fsrsRecomputing", current, total: 900 },
      }),
    );

  it("turning it on shows how far the update is, and Cancel stops that job (A-HOOK-FSRS)", async () => {
    const { configSetBool, end } = slowUpdate();
    const cancel = vi.fn(() => Promise.resolve({ status: "ok" as const, data: null }));
    const user = await openWithFsrsOff({ configSetBool, jobsCancel: cancel });
    await user.click(smartSwitch());
    await report(5, 7); // another job
    expect(screen.queryByRole("progressbar")).toBeNull();
    await report(300);
    const bar = await screen.findByRole("progressbar", { name: /300 of 900/ });
    expect(bar).toHaveAttribute("aria-valuenow", "300");
    // On from the press, and not to be pressed again meanwhile.
    expect(smartSwitch()).toBeChecked();
    expect(smartSwitch()).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel.mock.calls).toEqual([[FSRS_RECOMPUTE_JOB_ID]]);
    expect(await screen.findByRole("button", { name: "Cancelling…" })).toBeDisabled();
    end();
    expect(await screen.findByText(/^Cancelled\. Smart scheduling is on/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
    expect(smartSwitch()).toBeEnabled();
  });

  it("an update that a Save runs shows its bar and Cancel too (ANSWERS-UI-r1)", async () => {
    let end: () => void = () => undefined;
    const cancel = vi.fn(() => Promise.resolve({ status: "ok" as const, data: null }));
    const decksSaveOptions: OptionsApi["decksSaveOptions"] = async (...args) => {
      const r = await commands.decksSaveOptions(...args);
      await new Promise<void>((resolve) => {
        end = resolve;
      });
      return r;
    };
    const user = userEvent.setup();
    renderThemed(
      <DeckOptions
        deckId={1}
        api={withApi({ decksSaveOptions, jobsCancel: cancel })}
        today={TODAY}
      />,
    );
    (await screen.findByRole("slider", { name: "How much you want to remember" })).focus();
    await user.keyboard("{ArrowRight}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await report(300);
    expect(await screen.findByRole("progressbar", { name: /300 of 900/ })).toBeVisible();
    expect(smartSwitch()).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel.mock.calls).toEqual([[FSRS_RECOMPUTE_JOB_ID]]);
    end();
    expect(await screen.findByText(/^Cancelled\. Smart scheduling is on/)).toBeVisible();
  });

  it("an update that ends by itself leaves nothing behind (A-HOOK-FSRS)", async () => {
    const { configSetBool, end } = slowUpdate();
    const user = await openWithFsrsOff({ configSetBool });
    await user.click(smartSwitch());
    await report(900);
    expect(await screen.findByRole("progressbar", { name: /900 of 900/ })).toBeVisible();
    end();
    await waitFor(() => {
      expect(screen.queryByRole("progressbar", { name: /900 of 900/ })).toBeNull();
    });
    expect(screen.queryByText(/^Cancelled/)).toBeNull();
    // The same job run by another window's save is not this switch's.
    await report(100);
    expect(screen.queryByRole("progressbar", { name: /100 of 900/ })).toBeNull();
  });

  it.each([
    ["cancelled", false, /^Cancelled\. Smart scheduling is on/, "status"],
    ["failed", true, /^Card memory couldn’t be updated\. Smart scheduling is on/, "alert"],
  ] as const)(
    "a %s memory update says that smart scheduling is on (G26)",
    async (_, failing, text, role) => {
      const { configSetBool, end } = slowUpdate(failing);
      const user = await openWithFsrsOff({ configSetBool });
      await user.click(smartSwitch());
      await report(1);
      if (!failing) await user.click(await screen.findByRole("button", { name: "Cancel" }));
      end();
      const said = await screen.findByText(text);
      expect(said).toHaveAttribute("role", role);
      expect(smartSwitch()).toBeChecked();
      expect(screen.queryByText(/Nothing was changed|options are unchanged/)).toBeNull();
      // Turned off again, the sentence would no longer be true.
      await user.click(smartSwitch());
      expect(await screen.findByText(/Smart scheduling is off/)).toBeVisible();
      expect(screen.queryByText(text)).toBeNull();
    },
  );

  it("says so when smart scheduling can't be turned on (G26)", async () => {
    const user = await openWithFsrsOff({
      configSetBool: () => Promise.resolve({ status: "error", error: ERR }),
    });
    await user.click(smartSwitch());
    expect(await screen.findByRole("alert")).toHaveTextContent("That setting couldn’t be changed.");
    expect(smartSwitch()).not.toBeChecked();
  });

  it("an error after the switch was written doesn't say it couldn't be changed (G26)", async () => {
    // The command writes the switch, then updates the cards; only the second part failed.
    const user = await openWithFsrsOff({
      configSetBool: async (key, value) => {
        await commands.configSetBool(key, value);
        return { status: "error", error: ERR };
      },
    });
    await user.click(smartSwitch());
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Card memory couldn’t be updated/);
    expect(smartSwitch()).toBeChecked();
    expect(screen.queryByText("That setting couldn’t be changed.")).toBeNull();
  });

  it("a switch refused for another collection stays off, whatever is stored there", async () => {
    let refused = false;
    const error: AppError = {
      kind: "Conflict",
      message: "x",
      details: { reason: "anotherCollection" },
    };
    const user = await openWithFsrsOff({
      configSetBool: () => {
        refused = true;
        return Promise.resolve({ status: "error", error });
      },
      // It is on in the other one.
      configGetBool: (key) =>
        refused ? Promise.resolve({ status: "ok", data: true }) : commands.configGetBool(key),
    });
    await user.click(smartSwitch());
    expect(await screen.findByRole("alert")).toHaveTextContent("That setting couldn’t be changed.");
    expect(smartSwitch()).not.toBeChecked();
  });

  it("shows and checks parameters from an older Anki, which core puts in the preset (G7)", async () => {
    const user = userEvent.setup();
    const older = Array.from({ length: 19 }, () => 0.5);
    const presets = await commands.decksConfigAll();
    if (presets.status !== "ok") throw new Error("mock");
    const evaluate = vi.fn<OptionsApi["schedulerFsrsEvaluate"]>(commands.schedulerFsrsEvaluate);
    const api = withApi({
      schedulerFsrsEvaluate: evaluate,
      decksConfigAll: () =>
        Promise.resolve({
          status: "ok",
          data: presets.data.map((p) => ({
            ...p,
            config: {
              ...p.config,
              inner: { ...p.config.inner, fsrsParams5: older, fsrsParams6: older },
            },
          })),
        }),
    });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    expect(
      await screen.findByRole("textbox", { name: "Memory settings (FSRS parameters)" }),
    ).toHaveValue(formatParams(older));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Check How Well It Fits" }));
    expect(await screen.findByText("Evaluation")).toBeVisible();
    expect(evaluate).toHaveBeenCalledWith(expect.anything(), older, expect.any(Number));
  });

  it("optimises, shows old vs new fit, and applies the parameters to the draft", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    expect(await screen.findByText("Result")).toBeVisible();
    expect(screen.getByText("Your new settings fit your history better.", SHOWN)).toBeVisible();
    await user.click(screen.getByText("Details"));
    expect(screen.getByText("0.341")).toBeVisible();
    expect(screen.getByText("0.310")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Use These Settings" }));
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
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    expect(await screen.findByText(/aren’t enough reviews/, SHOWN)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Use These Settings" })).toBeNull();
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
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    release({ status: "error", error: { kind: "Interrupted", message: "cancelled" } } as never);
    expect(await screen.findByText(/Cancelled\. Nothing was changed/)).toBeVisible();
    expect(screen.queryByText("Result")).toBeNull();
  });

  it("evaluates the current parameters", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Check How Well It Fits" }));
    expect(await screen.findByText("Evaluation")).toBeVisible();
    expect(screen.getByText("0.341")).toBeVisible();
  });

  describe("the end of a Tune or Check run (G35)", () => {
    const TUNE = "Tune to My Reviews";
    const CHECK = "Check How Well It Fits";
    const finish = async (run: string, ending: string) => {
      const user = userEvent.setup();
      renderThemed(<DeckOptions deckId={1} today={TODAY} />);
      await user.click(await screen.findByRole("button", { name: run }));
      return { user, end: await screen.findByRole("button", { name: ending }) };
    };
    const said = (text: string) =>
      screen.queryAllByRole("status").filter((el) => el.textContent === text);

    it.each([
      [TUNE, "Use These Settings"],
      [TUNE, "Discard"],
      [CHECK, "Dismiss"],
    ])("%s, then %s: the focus goes back to the button that started it", async (run, ending) => {
      const { user, end } = await finish(run, ending);
      act(() => {
        end.focus();
      });
      await user.keyboard("{Enter}");
      expect(end).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: run })).toHaveFocus();
    });

    it("the focus stays on another control that has it", async () => {
      const { end } = await finish(TUNE, "Discard");
      const other = screen.getByRole("textbox", { name: "Ignore reviews before" });
      act(() => {
        other.focus();
      });
      fireEvent.click(end);
      expect(end).not.toBeInTheDocument();
      expect(other).toHaveFocus();
    });

    it.each([
      [TUNE, "Discard", "Your new settings fit your history better."],
      [CHECK, "Dismiss", "The check is done. The result is below."],
    ])("%s: a region that was already there says it is over", async (run, ending, text) => {
      const user = userEvent.setup();
      renderThemed(<DeckOptions deckId={1} today={TODAY} />);
      const button = await screen.findByRole("button", { name: run });
      const region = button.parentElement?.querySelector('[role="status"]');
      expect(region).toBeEmptyDOMElement();
      await user.click(button);
      const end = await screen.findByRole("button", { name: ending });
      expect(said(text)).toEqual([region]);
      await user.click(end);
      expect(region).toBeEmptyDOMElement();
    });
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
    expect(screen.getByRole("button", { name: "Tune to My Reviews" })).toBeDisabled();
  });

  // A-I18N-DIGITS: core reads the date as text, so it must get (and store) Western digits.
  it.each(["٢٠٢٣-٠٢-٢٠", "۲۰۲۳-۰۲-۲۰", "২০২৩-০২-২০"])(
    "an ignore-before date typed as %s is the same date, kept in Western digits",
    async (typed) => {
      const user = userEvent.setup();
      const compute = vi.fn<OptionsApi["schedulerFsrsComputeParams"]>(
        commands.schedulerFsrsComputeParams,
      );
      const api = withApi({ schedulerFsrsComputeParams: compute });
      renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
      const box = await screen.findByRole("textbox", { name: "Ignore reviews before" });
      await user.type(box, typed);
      expect(box).toHaveValue("2023-02-20");
      expect(screen.queryByText("Enter a date as YYYY-MM-DD.")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Tune to My Reviews" }));
      await waitFor(() => {
        expect(compute).toHaveBeenCalledWith(
          expect.objectContaining({ ignoreBefore: "2023-02-20" }),
          expect.any(Number),
        );
      });
    },
  );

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
    await user.click(screen.getByRole("button", { name: "Tune to My Reviews" }));
    await waitFor(() => {
      expect(compute).toHaveBeenCalled();
    });
    const call = compute.mock.calls[0] as unknown as [unknown, number];
    expect(call[0]).toEqual({
      presetId: 1,
      search: "deck:Med",
      ignoreBefore: "",
      relearnSteps: [10],
    });
  });

  it("tunes and checks on what the screen shows, before any Save (FSRS-MEMORY)", async () => {
    const user = userEvent.setup();
    const compute = vi.fn<OptionsApi["schedulerFsrsComputeParams"]>(
      commands.schedulerFsrsComputeParams,
    );
    const evaluate = vi.fn<OptionsApi["schedulerFsrsEvaluate"]>(commands.schedulerFsrsEvaluate);
    const api = withApi({
      schedulerFsrsComputeParams: compute,
      schedulerFsrsEvaluate: evaluate,
    });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await user.type(
      await screen.findByRole("textbox", { name: "Ignore reviews before" }),
      "2023-02-20",
    );
    await user.click(screen.getByRole("button", { name: "Tune to My Reviews" }));
    expect(await screen.findByText("Result")).toBeVisible();
    const shown: unknown = expect.objectContaining({
      presetId: 1,
      search: "",
      ignoreBefore: "2023-02-20",
    });
    expect(compute).toHaveBeenCalledWith(shown, expect.any(Number));
    // Both checks read the history the training read.
    expect(evaluate).toHaveBeenCalledTimes(2);
    for (const call of evaluate.mock.calls) expect(call[0]).toEqual(shown);
  });

  it("waits for a Save when another preset was picked: core still reads the old one's cards (FSRS-MEMORY)", async () => {
    const user = userEvent.setup();
    const added = await commands.decksConfigAdd("Second");
    const second = added.status === "ok" ? added.data.output : -1;
    const compute = vi.fn<OptionsApi["schedulerFsrsComputeParams"]>(
      commands.schedulerFsrsComputeParams,
    );
    const api = withApi({ schedulerFsrsComputeParams: compute });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    const tune = () => screen.getByRole("button", { name: "Tune to My Reviews" });
    const check = () => screen.getByRole("button", { name: "Check How Well It Fits" });
    const note = /Save your changes first/;
    const pick = async (name: string) => {
      await user.click(screen.getByRole("combobox", { name: "Preset" }));
      await user.click(await screen.findByRole("option", { name }));
    };

    expect(await screen.findByRole("button", { name: "Tune to My Reviews" })).toBeEnabled();
    expect(screen.queryByText(note)).toBeNull();
    await pick("Second");
    expect(tune()).toBeDisabled();
    expect(check()).toBeDisabled();
    expect(screen.getByText(note)).toBeVisible();
    expect(tune()).toHaveAccessibleDescription(note);
    // Back on the deck's own preset there is nothing to wait for.
    await pick("Default");
    expect(tune()).toBeEnabled();
    expect(screen.queryByText(note)).toBeNull();

    await pick("Second");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(tune()).toBeEnabled();
    });
    expect(check()).toBeEnabled();
    expect(screen.queryByText(note)).toBeNull();
    await user.click(tune());
    expect(await screen.findByText("Result")).toBeVisible();
    expect(compute).toHaveBeenCalledWith(
      expect.objectContaining({ presetId: second }),
      expect.any(Number),
    );
  });

  /** An Evaluate that answers `before` for every parameter set but the trained one. */
  const evaluateWith = (before: AppError): OptionsApi["schedulerFsrsEvaluate"] =>
    vi.fn<OptionsApi["schedulerFsrsEvaluate"]>((history, params, id) =>
      params[0] === MOCK_OPTIMISED_PARAMS[0]
        ? commands.schedulerFsrsEvaluate(history, params, id)
        : Promise.resolve({ status: "error", error: before }),
    );

  it("offers the tuned settings when the current ones can't be checked (FSRS-MEMORY)", async () => {
    const user = userEvent.setup();
    const evaluate = evaluateWith({ kind: "InvalidInput", message: "got 5" });
    renderThemed(
      <DeckOptions deckId={1} api={withApi({ schedulerFsrsEvaluate: evaluate })} today={TODAY} />,
    );
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    expect(await screen.findByText("Result")).toBeVisible();
    // Nothing to compare with, so no verdict: a missing value is not a perfect fit.
    expect(screen.getByText(/can’t be compared/, SHOWN)).toBeVisible();
    expect(screen.queryByText(/fit your history (better|about|slightly)/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByText("Details"));
    expect(screen.getByText("0.310")).toBeVisible();
    expect(screen.getAllByText("—")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Use These Settings" }));
    const box = screen.getByRole("textbox", { name: "Memory settings (FSRS parameters)" });
    await waitFor(() => {
      expect((box as HTMLTextAreaElement).value).toContain(String(MOCK_OPTIMISED_PARAMS[0]));
    });
  });

  it("cancelling the check of the current settings shows no result (FSRS-MEMORY)", async () => {
    const user = userEvent.setup();
    const evaluate = evaluateWith({ kind: "Interrupted", message: "cancelled" });
    renderThemed(
      <DeckOptions deckId={1} api={withApi({ schedulerFsrsEvaluate: evaluate })} today={TODAY} />,
    );
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    expect(await screen.findByText(/Cancelled\. Nothing was changed/)).toBeVisible();
    expect(screen.queryByText("Result")).toBeNull();
    expect(evaluate).toHaveBeenCalledTimes(1);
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

describe("Update due dates to match, and what a Save writes (OPTIONS-WINDOW-d)", () => {
  /** The loaded controller of deck 1 with due dates on, plus the order its commands ran in. */
  async function controller(over: Partial<OptionsApi> = {}) {
    const order: string[] = [];
    const traced = <A extends unknown[], R>(name: string, fn: (...args: A) => R) =>
      vi.fn((...args: A) => {
        order.push(name);
        return fn(...args);
      });
    const inputs = traced("inputs", over.schedulerFsrsInputs ?? commands.schedulerFsrsInputs);
    const deckSave = traced("save", commands.decksSaveOptions);
    const reschedule = traced("reschedule", commands.schedulerFsrsReschedule);
    const api = withApi({
      ...over,
      schedulerFsrsInputs: inputs,
      decksSaveOptions: deckSave,
      schedulerFsrsReschedule: reschedule,
    });
    const { result } = renderHook(() => useDeckOptions(api, 1, TODAY));
    await waitFor(() => {
      expect(result.current.loaded).not.toBeNull();
    });
    act(() => {
      result.current.setRescheduleOnSave(true);
    });
    return { result, order, reschedule };
  }
  const readInputs = async () => {
    const r = await commands.schedulerFsrsInputs();
    return r.status === "ok" ? r.data : [];
  };
  const deckOne = async () => {
    const r = await commands.decksGet(1);
    if (r.status !== "ok" || r.data === null) throw new Error("mock");
    return r.data;
  };

  it("a deck's own retention, with no preset edited, reschedules from what was read first", async () => {
    const before = await readInputs();
    const { result, order, reschedule } = await controller();
    act(() => {
      result.current.editDeck({ desiredRetention: 0.81 });
    });
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    expect(order).toEqual(["inputs", "save", "reschedule"]);
    expect(reschedule).toHaveBeenCalledWith(before, expect.any(Number));
    expect(await readInputs()).not.toEqual(before);
  });

  it("writes nothing and keeps the edits when the inputs can't be read", async () => {
    const { result, order } = await controller({
      schedulerFsrsInputs: () => Promise.resolve({ status: "error", error: ERR }),
    });
    act(() => {
      result.current.editDeck({ desiredRetention: 0.81 });
    });
    await act(async () => {
      expect(await result.current.save()).toBe(false);
    });
    expect(order).toEqual(["inputs"]);
    expect(result.current.dirty).toBe(true);
    expect(result.current.error).toEqual(ERR);
  });

  it("a Save keeps a rename made while the options were open", async () => {
    const { result } = await controller();
    act(() => {
      result.current.editDeck({ newLimit: 7 });
    });
    await commands.decksRename(1, "Renamed");
    // A re-read in between (Add Preset) must not leave the old name in the draft either.
    await act(async () => {
      await result.current.add("Exam");
    });
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    const now = await deckOne();
    expect(now.name).toBe("Renamed");
    expect(normalOf(now)?.newLimit).toBe(7);
    expect(normalOf(now)?.configId).toBe(result.current.preset?.id);
    expect(result.current.preset?.name).toBe("Exam");
  });

  it("a description written elsewhere survives a re-read and a Save", async () => {
    const { result } = await controller();
    act(() => {
      result.current.editDeck({ newLimit: 7 });
    });
    const base = await deckOne();
    const normal = normalOf(base);
    if (!normal) throw new Error("mock");
    const other = { ...base, kind: { normal: { ...normal, description: "Elsewhere" } } };
    await commands.decksUpdate(other, base);
    await act(async () => {
      await result.current.add("Exam");
    });
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    expect(normalOf(await deckOne())).toMatchObject({ description: "Elsewhere", newLimit: 7 });
  });
});

describe("FSRS options in the new look (AW-WORK-a2, §5.6)", { timeout: 20_000 }, () => {
  const OLD_TYPE =
    /\b(text-body|text-callout|text-footnote|text-headline|text-subheadline|text-title-\d|text-large-title|shadow-raised)\b/;
  const fsrsGroup = () => screen.getByRole("group", { name: "Smart scheduling (FSRS)" });
  const oldTypeIn = (root: HTMLElement) =>
    [root, ...root.querySelectorAll<HTMLElement>("*")]
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => OLD_TYPE.test(c));

  // §2.2 map: a headline under a caption header is reading semibold, not a 21 px tile title.
  const READING_HEADING = ["text-reading", "font-semibold", "text-label"];

  it("uses only the new type scale: reading-semibold headings, tabular figures, no old tokens", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    expect(await screen.findByText(/At 90%: about/, {}, { timeout: 5000 })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Tune to My Reviews" }));
    expect(await screen.findByText("Result")).toBeVisible();
    await user.click(screen.getByText("Details"));
    const group = fsrsGroup();
    for (const name of ["Workload and retention", "Result"]) {
      const h = screen.getByRole("heading", { level: 2, name });
      expect(h).toHaveClass(...READING_HEADING);
      expect(h).not.toHaveClass("text-tile-title");
    }
    expect(screen.getByText("0.341").closest("table")).toHaveClass("tabular-nums");
    expect(oldTypeIn(group)).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Check How Well It Fits" }));
    expect(await screen.findByText("Evaluation")).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Evaluation" })).toHaveClass(
      ...READING_HEADING,
    );
    expect(oldTypeIn(fsrsGroup())).toEqual([]);
  });

  it("has no primary pill: Save is the screen's one primary (§5.6)", async () => {
    const user = userEvent.setup();
    renderThemed(<DeckOptions deckId={1} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    expect(await screen.findByRole("button", { name: "Use These Settings" })).toBeVisible();
    const group = fsrsGroup();
    expect(group.querySelectorAll('[data-variant="primary"]')).toHaveLength(0);
    for (const name of ["Tune to My Reviews", "Use These Settings"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("data-variant", "secondary");
    }
  });
});

describe(
  "FSRS simulate and reschedule show job progress (FSRS-JOBBAR-SIM-RESCHED)",
  {
    timeout: 20_000,
  },
  () => {
    it("while the workload simulates, the chart area shows a progress bar with the simulate label", async () => {
      const api = withApi({ schedulerFsrsSimulate: () => new Promise(() => undefined) });
      renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
      const group = await screen.findByRole("group", { name: "Smart scheduling (FSRS)" });
      const bar = await screen.findByRole("progressbar", { name: "Estimating your workload…" });
      expect(group).toContainElement(bar);
      expect(screen.queryByText("Simulating your workload…")).toBeNull();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    /** Captures the progress listeners so the test can push events for a job id. */
    function captureProgress() {
      const listeners = new Set<(e: { payload: { jobId: number; progress: Progress } }) => void>();
      vi.spyOn(events.progress, "listen").mockImplementation(((cb: never) => {
        listeners.add(cb);
        return Promise.resolve(() => {
          listeners.delete(cb);
        });
      }) as never);
      return (jobId: number, progress: Progress) => {
        act(() => {
          for (const cb of listeners) cb({ payload: { jobId, progress } });
        });
      };
    }

    it("reschedule progress events for its own job id move the bar; another id's don't", async () => {
      const user = userEvent.setup();
      const push = captureProgress();
      const reschedule = vi.fn<OptionsApi["schedulerFsrsReschedule"]>(
        () => new Promise(() => undefined),
      );
      const api = withApi({ schedulerFsrsReschedule: reschedule });
      renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
      await user.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
      const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
      slider.focus();
      await user.keyboard("{ArrowRight}");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(reschedule).toHaveBeenCalledTimes(1);
      });
      const id = reschedule.mock.calls[0]?.[1] ?? -1;
      const label = "progress.fsrsRescheduling";
      push(id, { label, current: 3, total: 10 });
      expect(await screen.findByText("Rescheduling your cards… 3 of 10")).toBeVisible();
      expect(
        screen.getByRole("progressbar", { name: "Rescheduling your cards… 3 of 10" }),
      ).toHaveAttribute("aria-valuenow", "3");
      push(id + 1, { label, current: 7, total: 10 });
      expect(screen.getByText("Rescheduling your cards… 3 of 10")).toBeVisible();
      expect(screen.queryByText(/7 of 10/)).toBeNull();
    });

    it("cancelling a simulation that never started or already finished is a no-op", async () => {
      const cancel = vi.fn<OptionsApi["jobsCancel"]>(() =>
        Promise.resolve({ status: "ok", data: null }),
      );
      const simulate = vi.fn(commands.schedulerFsrsSimulate);
      const api = withApi({ jobsCancel: cancel, schedulerFsrsSimulate: simulate });
      // Never started: unmounted inside the 250 ms debounce, so the cleanup cancels nothing.
      renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />).unmount();
      // Already finished: the chart shows its readout, then the cleanup runs on unmount.
      const view = renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
      expect(await screen.findByText(/At 90%: about/, {}, { timeout: 5000 })).toBeVisible();
      expect(simulate).toHaveBeenCalledTimes(1);
      expect(() => {
        view.unmount();
      }).not.toThrow();
      await new Promise((r) => setTimeout(r, 50));
      expect(cancel).not.toHaveBeenCalled();
    });

    it("while rescheduling after Save, a progress bar with the reschedule label shows, once", async () => {
      const user = userEvent.setup();
      const api = withApi({ schedulerFsrsReschedule: () => new Promise(() => undefined) });
      renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
      await user.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
      const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
      slider.focus();
      await user.keyboard("{ArrowRight}");
      await user.click(screen.getByRole("button", { name: "Save" }));
      expect(
        await screen.findByRole("progressbar", { name: "Rescheduling your cards…" }),
      ).toBeInTheDocument();
      expect(screen.getAllByText("Rescheduling your cards…")).toHaveLength(1);
      expect(screen.queryByText("Rescheduling cards…")).toBeNull();
    });
  },
);

describe("FSRS job ids come from the core (JOBID-UI)", { timeout: 20_000 }, () => {
  const issued = (...ids: number[]) => {
    const queue = [...ids];
    return vi.fn<OptionsApi["jobsNewId"]>(() =>
      Promise.resolve({ status: "ok", data: queue.shift() ?? 4_242_424 }),
    );
  };
  const refused = () =>
    vi.fn<OptionsApi["jobsNewId"]>(() => Promise.reject(new TypeError("bridge gone")));

  it("each workload simulation runs under its own issued id, never 0 (T6)", async () => {
    const simulate = vi.fn(commands.schedulerFsrsSimulate);
    const api = withApi({ schedulerFsrsSimulate: simulate });
    const first = renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await waitFor(
      () => {
        expect(simulate).toHaveBeenCalledTimes(1);
      },
      { timeout: 5000 },
    );
    first.unmount();
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await waitFor(
      () => {
        expect(simulate).toHaveBeenCalledTimes(2);
      },
      { timeout: 5000 },
    );
    const ids = simulate.mock.calls.map((c) => c[1]);
    expect(ids.every((id) => id >= 2 ** 20)).toBe(true);
    expect(new Set(ids).size).toBe(2);
  });

  it("a failed id request leaves the chart in its error state; nothing simulated (T3)", async () => {
    const simulate = vi.fn(commands.schedulerFsrsSimulate);
    const api = withApi({ schedulerFsrsSimulate: simulate, jobsNewId: refused() });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    expect(
      await screen.findByText(
        "The workload preview isn’t available right now.",
        {},
        { timeout: 5000 },
      ),
    ).toBeVisible();
    expect(simulate).not.toHaveBeenCalled();
  });

  it("reveals bug: a simulation that went stale while its id was on the way never runs (JOBID-UI-r1)", async () => {
    const held: (() => void)[] = [];
    const jobsNewId = vi.fn<OptionsApi["jobsNewId"]>(
      () =>
        new Promise((resolve) => {
          held.push(() => {
            resolve({ status: "ok", data: 1_048_900 + held.length });
          });
        }),
    );
    const simulate = vi.fn(commands.schedulerFsrsSimulate);
    const api = withApi({ jobsNewId, schedulerFsrsSimulate: simulate });
    const view = renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await waitFor(
      () => {
        expect(jobsNewId).toHaveBeenCalled();
      },
      { timeout: 5000 },
    );
    view.unmount();
    for (const issue of held) issue();
    await new Promise((r) => setTimeout(r, 50));
    expect(simulate).not.toHaveBeenCalled();
  });

  it("optimising runs and cancels under the issued id (T5)", async () => {
    const user = userEvent.setup();
    let release: (v: never) => void = () => undefined;
    const cancel = vi.fn(() => Promise.resolve({ status: "ok" as const, data: null }));
    const compute = vi.fn<OptionsApi["schedulerFsrsComputeParams"]>(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    // The chart's simulation asks for an id too, so either issued id may be the optimisation's.
    const api = withApi({
      jobsCancel: cancel,
      jobsNewId: issued(1_048_801, 1_048_802),
      schedulerFsrsComputeParams: compute,
    });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    await waitFor(() => {
      expect(compute).toHaveBeenCalledTimes(1);
    });
    const id = compute.mock.calls[0]?.[1];
    expect([1_048_801, 1_048_802]).toContain(id);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledWith(id);
    release({ status: "error", error: { kind: "Interrupted", message: "cancelled" } } as never);
    expect(await screen.findByText(/Cancelled\. Nothing was changed/)).toBeVisible();
  });

  it("a failed id request is an error and nothing is optimised (T3)", async () => {
    const user = userEvent.setup();
    const compute = vi.fn(commands.schedulerFsrsComputeParams);
    const api = withApi({ jobsNewId: refused(), schedulerFsrsComputeParams: compute });
    renderThemed(<DeckOptions deckId={1} api={api} today={TODAY} />);
    await user.click(await screen.findByRole("button", { name: "Tune to My Reviews" }));
    // Two alerts: the optimisation's own failure, and the workload chart's, which asks for its id
    // only after a 250 ms debounce. Wait for each one by its text: under load the debounced one
    // came after the default second and the count below saw only one (FLAKE-VITEST-LOAD).
    expect(
      await screen.findByText("That didn’t finish. Your options are unchanged."),
    ).toBeVisible();
    expect(
      await screen.findByText(
        "The workload preview isn’t available right now.",
        {},
        { timeout: 5000 },
      ),
    ).toBeVisible();
    await waitFor(() => {
      expect(screen.getAllByRole("alert").length).toBeGreaterThan(1);
    });
    expect(compute).not.toHaveBeenCalled();
  });

  it("rescheduling after Save runs under an issued id (C3)", async () => {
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
    const id = (reschedule.mock.calls[0] as unknown as [number, number])[1];
    expect(id).toBeGreaterThanOrEqual(2 ** 20);
  });
});
