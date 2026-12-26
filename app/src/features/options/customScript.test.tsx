import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type AppError, commands, type Deck } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { type OptionsApi, UNKNOWN_TODAY, useDeckOptions } from "./api";
import { DeckOptions } from "./DeckOptions";
import { OPTIONS_SECTIONS } from "./gallery";
import { SCRIPT_LIMIT_BYTES, scriptBytes, scriptKb, scriptUsage } from "./logic";
import { STRINGS } from "./strings";

const ERR: AppError = { kind: "Db", message: "boom" };
const fail = (error: AppError = ERR) => Promise.resolve({ status: "error" as const, error });
const withApi = (over: Partial<OptionsApi>): OptionsApi => ({ ...commands, ...over });

async function firstDeck(): Promise<Deck> {
  const r = await commands.decksGetAll();
  if (r.status !== "ok") throw new Error("mock");
  const deck = r.data.find((d) => "normal" in d.kind);
  if (!deck) throw new Error("no deck");
  return deck;
}

/** Renders the screen and returns the script field once it has loaded. */
async function open(api: OptionsApi = commands) {
  const deck = await firstDeck();
  const view = renderThemed(<DeckOptions deckId={deck.id} api={api} onClose={() => undefined} />);
  const field = await screen.findByRole("textbox", { name: "Scheduling script" });
  return { ...view, field: field as HTMLTextAreaElement };
}

const type = (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } });
};
const unsaved = () =>
  screen.queryAllByRole("status").filter((el) => el.textContent === "Unsaved changes");

/** A pattern that matches `text` anywhere, literally. */
const contains = (text: string): RegExp =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`));

/** The screen's save bar: the alert that sits outside the script section. */
const saveBar = () =>
  screen.queryAllByRole("alert").find((el) => el.closest("[role='group']") === null);

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("script size helpers", () => {
  it("counts UTF-8 bytes, not characters", () => {
    expect(scriptBytes("abc")).toBe(3);
    expect(scriptBytes("é")).toBe(2);
    expect(scriptBytes("日本")).toBe(6);
    expect(scriptBytes("😀")).toBe(4);
  });

  it("shows the counter from 80 percent and flags only what is above the cap", () => {
    expect(scriptUsage("x".repeat(SCRIPT_LIMIT_BYTES * 0.8 - 1)).show).toBe(false);
    expect(scriptUsage("x".repeat(SCRIPT_LIMIT_BYTES * 0.8)).show).toBe(true);
    expect(scriptUsage("x".repeat(SCRIPT_LIMIT_BYTES)).over).toBe(false);
    expect(scriptUsage("x".repeat(SCRIPT_LIMIT_BYTES + 1)).over).toBe(true);
    // A multi-byte character crosses the cap earlier than its character count suggests.
    expect(scriptUsage("é".repeat(SCRIPT_LIMIT_BYTES / 2 + 1)).over).toBe(true);
  });

  it("formats kilobytes with Western digits and never rounds up past the cap", () => {
    expect(scriptKb(0)).toBe("0.0");
    expect(scriptKb(81_920)).toBe("80.0");
    expect(scriptKb(SCRIPT_LIMIT_BYTES)).toBe("100.0");
    expect(scriptKb(SCRIPT_LIMIT_BYTES + 1)).toBe("100.0");
    expect(scriptKb(SCRIPT_LIMIT_BYTES + 1024)).toBe("101.0");
  });
});

describe("mock script cap", () => {
  it("rejects an over-cap script with InvalidInput like core and keeps the old one", async () => {
    await commands.schedulerCustomScriptSet("ok();");
    const r = await commands.schedulerCustomScriptSet("x".repeat(SCRIPT_LIMIT_BYTES + 1));
    expect(r.status === "error" && r.error.kind).toBe("InvalidInput");
    expect(await commands.schedulerCustomScriptGet()).toEqual({ status: "ok", data: "ok();" });
  });
});

describe("Custom scheduling section", { timeout: 20_000 }, () => {
  it("sits in its own section with a monospace field, an explanation and a warning", async () => {
    const { field } = await open();
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    expect(within(group).getByRole("textbox", { name: "Scheduling script" })).toBe(field);
    // The primitive's technical text size (`text="ui"`), in the monospace face.
    expect(field).toHaveClass("font-mono", "text-ui");
    expect(field).toHaveAttribute("spellcheck", "false");
    expect(field).toHaveAttribute("wrap", "off");
    expect(within(group).getByText(STRINGS.script.explain)).toBeInTheDocument();
    const note = within(group).getByRole("note");
    expect(note).toHaveTextContent("applies to your whole collection");
    expect(note).toHaveTextContent("isolated sandbox");
    expect(field.getAttribute("aria-describedby") ?? "").toContain(note.id);
    expect(group).toHaveAccessibleDescription(STRINGS.script.footer);
  });

  it("shows the placeholder when there is no script and loads a stored one", async () => {
    const first = await open();
    expect(first.field).toHaveValue("");
    expect(first.field).toHaveAttribute("placeholder", "No script. Cards use the normal schedule.");
    first.unmount();
    await commands.schedulerCustomScriptSet("states.good.scheduledDays = 4;\n");
    const second = await open();
    expect(second.field).toHaveValue("states.good.scheduledDays = 4;\n");
  });

  it("is busy and read-only while the script loads", async () => {
    const deck = await firstDeck();
    let release: (v: Awaited<ReturnType<typeof commands.schedulerCustomScriptGet>>) => void = () =>
      undefined;
    const api = withApi({
      schedulerCustomScriptGet: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    renderThemed(<DeckOptions deckId={deck.id} api={api} />);
    const group = await screen.findByRole("group", { name: "Custom scheduling" });
    const field = within(group).getByRole("textbox", { name: "Scheduling script" });
    expect(field).toBeDisabled();
    expect(group.querySelector("[aria-busy='true']")).not.toBeNull();
    release({ status: "ok", data: "x = 1;" });
    await waitFor(() => {
      expect(field).toBeEnabled();
    });
    expect(field).toHaveValue("x = 1;");
    expect(group.querySelector("[aria-busy='true']")).toBeNull();
  });

  it("typing makes the screen dirty and Save writes the exact text once, untrimmed", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    const text = "\n\tconst α = '日本 😀';\nstates.easy.scheduledDays += 1;\n\n";
    type(field, text);
    expect(unsaved()).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledTimes(1);
    });
    expect(set).toHaveBeenCalledWith(text);
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(field).toHaveValue(text);
    // The collection holds it now.
    expect(await commands.schedulerCustomScriptGet()).toEqual({ status: "ok", data: text });
  });

  it("saves with the keyboard shortcut and does not save when only a preset changed", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const update = vi.fn(commands.decksSaveOptions);
    const { field } = await open(
      withApi({ schedulerCustomScriptSet: set, decksSaveOptions: update }),
    );
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(set).not.toHaveBeenCalled();
    type(field, "a = 1;");
    field.focus();
    await userEvent.keyboard("{Control>}s{/Control}");
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith("a = 1;");
    });
  });

  it("keeps the draft when the preset changes and drops it on Don't Save", async () => {
    const onClose = vi.fn();
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} onClose={onClose} />);
    const field = await screen.findByRole("textbox", { name: "Scheduling script" });
    type(field, "keep();");
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).not.toHaveTextContent("Default");
    });
    expect(screen.getByRole("textbox", { name: "Scheduling script" })).toHaveValue("keep();");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const guard = await screen.findByRole("dialog", { name: "Save changes to these options?" });
    await userEvent.click(within(guard).getByRole("button", { name: "Don’t Save" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect((await commands.schedulerCustomScriptGet()).status).toBe("ok");
    expect(await commands.schedulerCustomScriptGet()).toEqual({ status: "ok", data: "" });
  });

  it("keeps the draft and the unsaved state when saving fails", async () => {
    const { field } = await open(withApi({ schedulerCustomScriptSet: () => fail() }));
    type(field, "lost = false;");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(field).toHaveValue("lost = false;");
    expect(unsaved()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("names the cause when core rejects the script as too long", async () => {
    const { field } = await open(
      withApi({
        schedulerCustomScriptSet: () => fail({ kind: "InvalidInput", message: "too long" }),
      }),
    );
    type(field, "x();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    expect(await within(group).findByText(STRINGS.script.saveTooLong)).toBeInTheDocument();
    expect(field).toHaveValue("x();");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  it("explains a failed load, offers Try Again and leaves the script alone on a preset save", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const update = vi.fn(commands.decksSaveOptions);
    let calls = 0;
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        api={withApi({
          // The first read and the re-read after the preset save fail; Try Again then works.
          schedulerCustomScriptGet: () =>
            ++calls <= 2 ? fail() : commands.schedulerCustomScriptGet(),
          schedulerCustomScriptSet: set,
          decksSaveOptions: update,
        })}
      />,
    );
    const group = await screen.findByRole("group", { name: "Custom scheduling" });
    expect(await within(group).findByText(STRINGS.script.loadFailed)).toBeInTheDocument();
    expect(within(group).queryByRole("textbox")).not.toBeInTheDocument();
    // The rest of the screen works, and saving a preset leaves the script alone.
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(set).not.toHaveBeenCalled();
    await userEvent.click(within(group).getByRole("button", { name: "Try Again" }));
    expect(await within(group).findByRole("textbox", { name: "Scheduling script" })).toBeEnabled();
    expect(within(group).queryByText(STRINGS.script.loadFailed)).not.toBeInTheDocument();
  });

  it("shows the counter near the cap and blocks Save over it", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    type(field, "x".repeat(1000));
    expect(within(group).queryByText(/of 100 KB/)).not.toBeInTheDocument();
    type(field, "x".repeat(SCRIPT_LIMIT_BYTES * 0.9));
    expect(within(group).getByText("90.0 of 100 KB")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    type(field, "x".repeat(SCRIPT_LIMIT_BYTES + 1));
    expect(within(group).getByText(STRINGS.script.tooLong)).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    field.focus();
    expect(field).toHaveFocus();
    await userEvent.keyboard("{Control>}s{/Control}");
    expect(set).not.toHaveBeenCalled();
    // Said in words, not just a disabled button: the save bar names the cause.
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/Nothing was saved because the script is too long/);
    });
    // Back under the cap: the error goes and Save works again.
    type(field, "x".repeat(SCRIPT_LIMIT_BYTES));
    expect(within(group).queryByText(STRINGS.script.tooLong)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("counts bytes: a script of two-byte characters is over the cap at half the length", async () => {
    const { field } = await open();
    type(field, "é".repeat(SCRIPT_LIMIT_BYTES / 2 + 1));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("handles the worst case: 100 KB of very long lines saves intact", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    const line = `// ${"ünbroken-".repeat(2000)}\n`;
    let text = "";
    while (scriptBytes(text + line) <= SCRIPT_LIMIT_BYTES) text += line;
    expect(scriptBytes(text)).toBeLessThanOrEqual(SCRIPT_LIMIT_BYTES);
    type(field, text);
    expect(field).toHaveAttribute("wrap", "off");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith(text);
    });
  });

  it("Clear script empties the field, marks it unsaved, saves an empty script and keeps focus", async () => {
    await commands.schedulerCustomScriptSet("old();");
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    expect(screen.getByRole("button", { name: "Clear Script" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Clear Script" }));
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(unsaved()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Clear Script" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith("");
    });
  });

  it("Escape inside the field does not discard the text", async () => {
    const { field } = await open();
    type(field, "draft();");
    field.focus();
    await userEvent.keyboard("{Escape}");
    expect(field).toHaveValue("draft();");
    expect(unsaved()).toHaveLength(1);
  });

  it("tabs from the field to Clear script, in that order", async () => {
    const { field } = await open();
    type(field, "a;");
    field.focus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Clear Script" })).toHaveFocus();
  });

  it("is read-only while saving so the text stays selectable", async () => {
    let release: () => void = () => undefined;
    const slow = (script: string) =>
      new Promise<Awaited<ReturnType<typeof commands.schedulerCustomScriptSet>>>((resolve) => {
        release = () => {
          void commands.schedulerCustomScriptSet(script).then(resolve);
        };
      });
    const { field } = await open(withApi({ schedulerCustomScriptSet: slow }));
    type(field, "s();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(field).toHaveAttribute("readonly");
    });
    expect(field).toBeEnabled();
    release();
    await waitFor(() => {
      expect(field).not.toHaveAttribute("readonly");
    });
  });

  it("shows script text and messages as text only: markup creates no element", async () => {
    const hostile = [
      "<img src=x onerror=alert(1)>",
      "</textarea><script>window.pwned = 1</script>",
      "<iframe srcdoc='<b>x</b>'></iframe>",
    ].join("\n");
    await commands.schedulerCustomScriptSet(hostile);
    const { field, unmount } = await open();
    // The group holds the one script textarea; the rest of the screen has its own fields.
    const container = screen.getByRole("group", { name: "Custom scheduling" });
    // Stored markup comes back byte for byte, as the value of the one textarea.
    expect(field).toHaveValue(hostile);
    expect(container.querySelectorAll("img, script, iframe, b")).toHaveLength(0);
    expect(container.querySelectorAll("textarea")).toHaveLength(1);
    expect(field.children).toHaveLength(0); // its content is a text node only
    // Typed markup behaves the same.
    type(field, "</textarea><img src=x onerror=alert(2)>");
    expect(container.querySelectorAll("img, script, iframe")).toHaveLength(0);
    expect(container.querySelectorAll("textarea")).toHaveLength(1);
    expect(container.querySelector("[onerror]")).toBeNull();
    // A core error whose message carries markup never reaches the page: the save bar prints a
    // fixed sentence. A page that printed the message as text or as HTML turns this red.
    unmount();
    const evil = "<img src=x onerror=alert(3)>";
    const second = await open(
      withApi({ schedulerCustomScriptSet: () => fail({ kind: "Db", message: evil }) }),
    );
    type(second.field, "y();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const bar = await screen.findByText(STRINGS.window.saveFailed);
    expect(bar).toBeVisible();
    expect(document.body.textContent).not.toContain("onerror");
    expect(document.body.textContent).not.toContain("alert(3)");
    expect(document.querySelectorAll("img, script, iframe")).toHaveLength(0);
    expect(document.querySelector("[onerror]")).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it("uses no HTML rendering for script content (source scan)", () => {
    const src = readFileSync(join(import.meta.dirname, "CustomScript.tsx"), "utf8");
    expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML|eval\(|new Function|<iframe|srcDoc/);
  });
});

describe("controller guards", { timeout: 20_000 }, () => {
  it("never writes a script that did not load, even if a draft is pushed in", async () => {
    const deck = await firstDeck();
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const api = withApi({ schedulerCustomScriptGet: () => fail(), schedulerCustomScriptSet: set });
    const { result } = renderHook(() => useDeckOptions(api, deck.id, UNKNOWN_TODAY));
    await waitFor(() => {
      expect(result.current.script.load.state).toBe("error");
      expect(result.current.loaded).not.toBeNull();
    });
    act(() => {
      result.current.script.edit("overwrite();");
    });
    expect(result.current.script.dirty).toBe(false);
    expect(result.current.dirty).toBe(false);
    await act(async () => {
      await result.current.save();
    });
    expect(set).not.toHaveBeenCalled();
  });
});

describe("Custom scheduling section, review round 1", { timeout: 20_000 }, () => {
  const over = () => "x".repeat(SCRIPT_LIMIT_BYTES + 1);

  // Finding 1 and 7.
  it("lists the warning, the explanation and the over-limit error in the field's description", async () => {
    const { field } = await open();
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    expect(field).toHaveAccessibleDescription(contains(STRINGS.script.warning));
    expect(field).toHaveAccessibleDescription(contains(STRINGS.script.explain));
    expect(field).not.toHaveAccessibleDescription(contains(STRINGS.script.tooLong));
    type(field, over());
    for (const text of [STRINGS.script.warning, STRINGS.script.explain, STRINGS.script.tooLong]) {
      expect(field).toHaveAccessibleDescription(contains(text));
    }
    // The error is announced when it appears.
    expect(within(group).getByRole("alert")).toHaveTextContent(STRINGS.script.tooLong);
  });

  it("describes the field by the counter without announcing every keystroke", async () => {
    const { field } = await open();
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    type(field, "x".repeat(SCRIPT_LIMIT_BYTES * 0.9));
    const counter = within(group).getByText("90.0 of 100 KB");
    expect(counter).not.toHaveAttribute("role");
    expect(counter.closest("[aria-live], [role='status'], [role='alert']")).toBeNull();
    expect(field).toHaveAccessibleDescription(contains("90.0 of 100 KB"));
  });

  // Finding 2.
  it("Save to All Subdecks over the cap writes no script and says why", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    type(field, over());
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Save to All Subdecks" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/too long/);
    });
    expect(set).not.toHaveBeenCalled();
    expect(field).toHaveValue(over());
  });

  it("the unsaved-changes guard's Save over the cap writes no script, says why and stays open", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const onClose = vi.fn();
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        api={withApi({ schedulerCustomScriptSet: set })}
        onClose={onClose}
      />,
    );
    const field = await screen.findByRole("textbox", { name: "Scheduling script" });
    type(field, over());
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const guard = await screen.findByRole("dialog", { name: "Save changes to these options?" });
    await userEvent.click(within(guard).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/too long/);
    });
    expect(set).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Scheduling script" })).toHaveValue(over());
  });

  // Finding 3.
  it("a rejected script after a preset save says the options were saved and does not write them twice", async () => {
    const update = vi.fn(commands.decksSaveOptions);
    const set = vi.fn(() => fail());
    const { field } = await open(
      withApi({ decksSaveOptions: update, schedulerCustomScriptSet: set }),
    );
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    type(field, "s();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/Your other changes were saved, but the script wasn.t/);
    });
    expect(update).toHaveBeenCalledTimes(1);
    // The saved options are clean again; only the script is still unsaved.
    const again = await screen.findByRole("textbox", { name: "Scheduling script" });
    expect(again).toHaveValue("s();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledTimes(2);
    });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("a Save that failed saved nothing: the next one sends all of it again", async () => {
    await commands.decksConfigAdd("Second");
    let failing = true;
    const save = vi.fn<OptionsApi["decksSaveOptions"]>((sent) =>
      failing ? fail() : commands.decksSaveOptions(sent),
    );
    await open(withApi({ decksSaveOptions: save }));
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    await userEvent.click(screen.getByRole("combobox", { name: "Preset" }));
    await userEvent.click(await screen.findByRole("option", { name: "Second" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/couldn.t be saved/);
    });
    expect(save).toHaveBeenCalledTimes(1);
    failing = false;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
    expect(save.mock.calls[0]?.[0].presets).toHaveLength(1);
  });

  // Finding 4.
  it("does not write over a script that changed elsewhere, and says so", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    await commands.schedulerCustomScriptSet("newer();"); // an undo or a sync in another window
    type(field, "mine();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/changed somewhere else/);
    });
    expect(set).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Scheduling script" })).toHaveValue("mine();");
    expect(await commands.schedulerCustomScriptGet()).toEqual({ status: "ok", data: "newer();" });
    // Told once, the user may save again, knowing it replaces the newer script.
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith("mine();");
    });
  });

  it("shows the newer script after a save when the user has no edit of their own", async () => {
    await open();
    await commands.schedulerCustomScriptSet("newer();");
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Scheduling script" })).toHaveValue("newer();");
    });
  });

  // Finding 5.
  it("a stored script already over the cap blocks only the script write", async () => {
    const stored = "y".repeat(150 * 1024);
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const update = vi.fn(commands.decksSaveOptions);
    const { field } = await open(
      withApi({
        schedulerCustomScriptGet: () => Promise.resolve({ status: "ok", data: stored }),
        schedulerCustomScriptSet: set,
        decksSaveOptions: update,
      }),
    );
    expect(field).toHaveValue(stored);
    type(field, `${stored}z`);
    // Only the script is unsaved and too long: nothing can be written, and the field says why.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    // A preset edit is still saved; the script is left alone, said in words.
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/Your other changes were saved, but the script wasn.t/);
    });
    expect(set).not.toHaveBeenCalled();
    expect(await screen.findByRole("textbox", { name: "Scheduling script" })).toHaveValue(
      `${stored}z`,
    );
  });

  // Finding 6.
  it("keeps the same textarea when the preset changes", async () => {
    await commands.decksConfigAdd("Second");
    const { field } = await open();
    type(field, "keep();");
    field.focus();
    await userEvent.click(screen.getByRole("combobox", { name: "Preset" }));
    await userEvent.click(await screen.findByRole("option", { name: "Second" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).toHaveTextContent("Second");
    });
    const after = screen.getByRole("textbox", { name: "Scheduling script" });
    expect(after).toBe(field);
    expect(field.isConnected).toBe(true);
    expect(field).toHaveValue("keep();");
  });

  // Finding 8.
  it("gives the empty field a sensible height of its own", async () => {
    const { field } = await open();
    // TextArea turns `rows` into its minimum height (`--rows`), also when it grows.
    expect(field).toHaveAttribute("rows", "8");
    expect(field.style.getPropertyValue("--rows")).toBe("8");
  });

  // Finding 9.
  it("puts focus on the field after Try Again", async () => {
    let calls = 0;
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        api={withApi({
          schedulerCustomScriptGet: () =>
            ++calls === 1 ? fail() : commands.schedulerCustomScriptGet(),
        })}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    const field = await screen.findByRole("textbox", { name: "Scheduling script" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
  });

  it("puts focus back on Try Again when the retry fails too", async () => {
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions deckId={deck.id} api={withApi({ schedulerCustomScriptGet: () => fail() })} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
    });
  });

  // Finding 12, reworded for A-CUSTOM-SCRIPT-LIVE: a saved script reaches an open session.
  it("says a saved script applies right away, also in a session that is already open", async () => {
    await open();
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    expect(group).toHaveTextContent(/applies right away/);
    expect(group).toHaveTextContent(/already open/);
    expect(group).not.toHaveTextContent(/next study session/);
  });
});

/** Deck-load calls that can be held, so a screen that falls back to "Loading" is seen doing it. */
function holdLoads() {
  let held = false;
  let reads = 0;
  const waiting: (() => void)[] = [];
  type All = Awaited<ReturnType<typeof commands.decksGetAll>>;
  const decksGetAll: OptionsApi["decksGetAll"] = () => {
    if (!held) return commands.decksGetAll();
    reads++;
    return new Promise<All>((resolve) => {
      waiting.push(() => {
        void commands.decksGetAll().then(resolve);
      });
    });
  };
  return {
    decksGetAll,
    hold: () => {
      held = true;
    },
    reads: () => reads,
    release: () => {
      held = false;
      for (const go of waiting.splice(0)) go();
    },
  };
}

const okReschedule = () =>
  Promise.resolve({ status: "ok" as const, data: { output: 0, changes: {} as never } });

describe("Custom scheduling section, review round 2", { timeout: 20_000 }, () => {
  const over = () => "x".repeat(SCRIPT_LIMIT_BYTES + 1);
  const ctrlS = () => userEvent.keyboard("{Control>}s{/Control}");
  const scriptField = () => screen.getByRole("textbox", { name: "Scheduling script" });

  // Finding 1 (and 2: the "cannot be compared first" row).
  describe.each<
    [string, (set: OptionsApi["schedulerCustomScriptSet"]) => Partial<OptionsApi>, string, boolean]
  >([
    [
      "is over the cap, nothing else changed",
      (set) => ({ schedulerCustomScriptSet: set }),
      over(),
      false,
    ],
    [
      "is rejected by core",
      () => ({ schedulerCustomScriptSet: () => fail({ kind: "InvalidInput", message: "long" }) }),
      "r();",
      false,
    ],
    ["fails to save", () => ({ schedulerCustomScriptSet: () => fail() }), "f();", false],
    [
      "cannot be compared with the stored one first",
      () => {
        let n = 0;
        return {
          schedulerCustomScriptGet: () =>
            ++n === 1 ? commands.schedulerCustomScriptGet() : fail(),
        };
      },
      "p();",
      false,
    ],
    [
      "is over the cap while another change is saved",
      (set) => ({ schedulerCustomScriptSet: set }),
      over(),
      true,
    ],
  ])("when the script %s", (_name, make, text, withOther) => {
    it("keeps the same field, its value and its focus; the screen never shows Loading", async () => {
      const set = vi.fn(commands.schedulerCustomScriptSet);
      const h = holdLoads();
      const { field } = await open(withApi({ decksGetAll: h.decksGetAll, ...make(set) }));
      type(field, text);
      if (withOther) {
        await userEvent.click(screen.getByRole("switch", { name: /Show answer timer/ }));
      }
      h.hold();
      field.focus();
      await ctrlS();
      await waitFor(() => {
        expect(h.reads() > 0 || saveBar() !== undefined).toBe(true);
      });
      // While a reload is still pending (or when none is needed at all):
      expect(scriptField()).toBe(field);
      expect(field.isConnected).toBe(true);
      expect(field).toHaveFocus();
      expect(field).toHaveValue(text);
      h.release();
      await waitFor(() => {
        expect(saveBar()).toBeDefined();
      });
      expect(scriptField()).toBe(field);
      expect(field).toHaveFocus();
      expect(field).toHaveValue(text);
      expect(set).not.toHaveBeenCalledWith(over());
    });
  });

  it("when the script changed elsewhere: same field and focus, nothing written", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const h = holdLoads();
    const { field } = await open(
      withApi({ decksGetAll: h.decksGetAll, schedulerCustomScriptSet: set }),
    );
    await commands.schedulerCustomScriptSet("newer();");
    type(field, "mine();");
    h.hold();
    field.focus();
    await ctrlS();
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/changed somewhere else/);
    });
    expect(scriptField()).toBe(field);
    expect(field).toHaveFocus();
    expect(field).toHaveValue("mine();");
    expect(h.reads()).toBe(0);
    expect(set).not.toHaveBeenCalled();
  });

  // Finding 2.
  it.each([
    ["an error", () => fail()],
    ["a thrown error", () => Promise.reject(new Error("offline"))],
  ])("writes nothing when the check against a newer script fails with %s", async (_n, failing) => {
    let reads = 0;
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(
      withApi({
        schedulerCustomScriptGet: () =>
          ++reads === 1 ? commands.schedulerCustomScriptGet() : failing(),
        schedulerCustomScriptSet: set,
      }),
    );
    type(field, "mine();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(STRINGS.window.saveFailed);
    });
    expect(set).not.toHaveBeenCalled();
    expect(field).toHaveValue("mine();");
    expect(unsaved()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    // Once the read works again, the user can retry and it is written.
    reads = 0;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith("mine();");
    });
  });

  // Finding 3.
  it("a Save that fails reschedules nothing; the next one starts from the same inputs", async () => {
    const added = await commands.decksConfigAdd("Second");
    const secondId = added.status === "ok" ? added.data.output : 0;
    const deck = await firstDeck();
    const reschedule = vi.fn(okReschedule);
    let failing = true;
    const save = vi.fn<OptionsApi["decksSaveOptions"]>((sent) =>
      failing ? fail() : commands.decksSaveOptions(sent),
    );
    const api = withApi({
      decksSaveOptions: save,
      schedulerFsrsReschedule: reschedule as never,
    });
    const { result } = renderHook(() => useDeckOptions(api, deck.id, UNKNOWN_TODAY));
    await waitFor(() => {
      expect(result.current.loaded).not.toBeNull();
    });
    const firstId = result.current.preset?.id ?? 0;
    const read = await commands.schedulerFsrsInputs();
    const inputs = read.status === "ok" ? read.data : [];
    expect(inputs.length).toBeGreaterThan(0);
    act(() => {
      result.current.setRescheduleOnSave(true);
      result.current.editInner({ desiredRetention: 0.77 });
    });
    act(() => {
      result.current.select(secondId);
    });
    act(() => {
      result.current.rename("Second, renamed");
    });
    await act(async () => {
      expect(await result.current.save()).toBe(false);
    });
    expect(reschedule).not.toHaveBeenCalled();
    expect(result.current.saveNote).toBeNull();
    expect(result.current.dirty).toBe(true);
    failing = false;
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    const sent = save.mock.calls.map(([s]) => s.presets.map((p) => p.config.id));
    expect(sent).toEqual([
      [firstId, secondId],
      [firstId, secondId],
    ]);
    // Core gets what FSRS read before the write and finds the changed decks itself.
    expect(reschedule.mock.calls).toEqual([[inputs, expect.any(Number)]]);
  });

  // Finding 4.
  it("a script note does not label a later failed Add Preset", async () => {
    const { field } = await open(withApi({ decksConfigAdd: () => fail() }));
    type(field, over());
    field.focus();
    await ctrlS();
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(/script is too long/);
    });
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(STRINGS.window.saveFailed);
    });
    expect(saveBar()).not.toHaveTextContent(/script/);
  });

  // Finding 5.
  describe("when the stored script changes under a draft", () => {
    async function draftOverChange() {
      await commands.schedulerCustomScriptSet("A");
      const deck = await firstDeck();
      const view = renderHook(() => useDeckOptions(commands, deck.id, UNKNOWN_TODAY));
      await waitFor(() => {
        expect(view.result.current.loaded).not.toBeNull();
        expect(view.result.current.script.load.state).toBe("ok");
      });
      act(() => {
        view.result.current.script.edit("B");
      });
      await commands.schedulerCustomScriptSet("C"); // another window
      await act(async () => {
        await view.result.current.reload();
      });
      return view.result;
    }

    it("keeps the draft and flags it at once", async () => {
      const result = await draftOverChange();
      expect(result.current.script.text).toBe("B");
      expect(result.current.script.dirty).toBe(true);
      expect(result.current.script.changedElsewhere).toBe(true);
    });

    it("judges 'no change' against the current stored text, not the old one", async () => {
      const result = await draftOverChange();
      // Back to what the user first saw: still their text, still a draft.
      act(() => {
        result.current.script.edit("A");
      });
      expect(result.current.script.text).toBe("A");
      expect(result.current.script.dirty).toBe(true);
      // Typing what is stored now is no change, so there is nothing to flag.
      act(() => {
        result.current.script.edit("C");
      });
      expect(result.current.script.text).toBe("C");
      expect(result.current.script.dirty).toBe(false);
      expect(result.current.script.changedElsewhere).toBe(false);
    });

    it("says so beside the field while the user is typing, and the field keeps their text", async () => {
      const { field } = await open();
      type(field, "B");
      await commands.schedulerCustomScriptSet("C");
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
      const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
      await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
      const group = screen.getByRole("group", { name: "Custom scheduling" });
      expect(await within(group).findByText(STRINGS.script.changedElsewhere)).toBeInTheDocument();
      expect(scriptField()).toBe(field);
      expect(field).toHaveValue("B");
      expect(field).toHaveAccessibleDescription(contains(STRINGS.script.changedElsewhere));
    });
  });

  // Finding 6.
  it("a late silent re-read does not overwrite what Try Again loaded", async () => {
    await commands.schedulerCustomScriptSet("retried();");
    let reads = 0;
    let lateRead: (v: Awaited<ReturnType<typeof commands.schedulerCustomScriptGet>>) => void = () =>
      undefined;
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        api={withApi({
          schedulerCustomScriptGet: () => {
            reads++;
            if (reads === 1) return fail(); // the first load fails
            if (reads === 2) {
              // the re-read after the preset save: slow
              return new Promise((resolve) => {
                lateRead = resolve;
              });
            }
            return commands.schedulerCustomScriptGet(); // Try Again
          },
        })}
      />,
    );
    const retry = await screen.findByRole("button", { name: "Try Again" });
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(reads).toBe(2);
    });
    await userEvent.click(retry);
    expect(await screen.findByRole("textbox", { name: "Scheduling script" })).toHaveValue(
      "retried();",
    );
    lateRead({ status: "ok", data: "stale();" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    });
    expect(scriptField()).toHaveValue("retried();");
  });

  // Finding 7.
  it("says the options weren't saved when the save fails, and doesn't write the script", async () => {
    await commands.decksConfigAdd("Second");
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(
      withApi({ decksSaveOptions: () => fail(), schedulerCustomScriptSet: set }),
    );
    type(field, "s();");
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    await userEvent.click(screen.getByRole("combobox", { name: "Preset" }));
    await userEvent.click(await screen.findByRole("option", { name: "Second" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(STRINGS.window.saveFailed);
    });
    expect(set).not.toHaveBeenCalled();
    expect(unsaved()).toHaveLength(1);
  });

  // Finding 8.
  it("announces a refusal by core once: the field describes it, only the save bar is an alert", async () => {
    const { field } = await open(
      withApi({ schedulerCustomScriptSet: () => fail({ kind: "InvalidInput", message: "long" }) }),
    );
    type(field, "x();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    expect(await within(group).findByText(STRINGS.script.saveTooLong)).toBeInTheDocument();
    expect(field).toHaveAccessibleDescription(contains(STRINGS.script.saveTooLong));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(saveBar()).toBeDefined();
  });

  it("does not pull focus back to the field after Try Again if the user moved on", async () => {
    let calls = 0;
    let answer: (v: Awaited<ReturnType<typeof commands.schedulerCustomScriptGet>>) => void = () =>
      undefined;
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        api={withApi({
          schedulerCustomScriptGet: () => {
            if (++calls === 1) return fail();
            return new Promise((resolve) => {
              answer = resolve;
            });
          },
        })}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    const other = await screen.findByRole("switch", { name: /Show answer timer/ });
    other.focus();
    answer({ status: "ok", data: "" });
    const field = await screen.findByRole("textbox", { name: "Scheduling script" });
    await waitFor(() => {
      expect(field).toBeEnabled();
    });
    expect(other).toHaveFocus();
  });

  it("words the limit from one number: no literal cap in the sentences", () => {
    const json = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../i18n/locales/en/options.json"), "utf8"),
    ) as Record<string, string>;
    for (const [key, text] of Object.entries(json)) {
      if (!key.startsWith("options.script.") && !key.startsWith("options.window.save")) continue;
      expect(text, key).not.toMatch(/\b100\b/);
    }
    expect(STRINGS.script.tooLong).toContain("100 KB");
    expect(STRINGS.script.counter("90.0")).toBe("90.0 of 100 KB");
  });
});

describe("Custom scheduling section, port onto main", { timeout: 20_000 }, () => {
  const over = () => "x".repeat(SCRIPT_LIMIT_BYTES + 1);
  const scriptField = () => screen.getByRole("textbox", { name: "Scheduling script" });

  it("a script-only Save never shows Loading and keeps the same textarea node", async () => {
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const h = holdLoads();
    const { field } = await open(
      withApi({ decksGetAll: h.decksGetAll, schedulerCustomScriptSet: set }),
    );
    type(field, "only();");
    h.hold();
    field.focus();
    await userEvent.keyboard("{Control>}s{/Control}");
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(set).toHaveBeenCalledExactlyOnceWith("only();");
    // Nothing but the script was written, so the presets are not re-read at all.
    expect(h.reads()).toBe(0);
    expect(screen.queryByRole("progressbar", { name: "Loading options…" })).not.toBeInTheDocument();
    expect(scriptField()).toBe(field);
    expect(field).toHaveFocus();
    expect(field).toHaveValue("only();");
    h.release();
  });

  it("Save writes the script as an undoable config op, the change an open study session follows", async () => {
    const results: Awaited<ReturnType<typeof commands.schedulerCustomScriptSet>>[] = [];
    const set: OptionsApi["schedulerCustomScriptSet"] = async (script) => {
      const r = await commands.schedulerCustomScriptSet(script);
      results.push(r);
      return r;
    };
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    type(field, "live();");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(results).toHaveLength(1);
    });
    const [r] = results;
    expect(r?.status).toBe("ok");
    if (r?.status !== "ok") return;
    expect(r.data.op).toBe("updateConfig");
    expect(r.data.changes.config).toBe(true);
  });

  it("the guard's Save writes a script-only change and closes the window", async () => {
    const onClose = vi.fn();
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} onClose={onClose} />);
    const field = await screen.findByRole("textbox", { name: "Scheduling script" });
    type(field, "closing();");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const guard = await screen.findByRole("dialog", { name: "Save changes to these options?" });
    await userEvent.click(within(guard).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(await commands.schedulerCustomScriptGet()).toEqual({ status: "ok", data: "closing();" });
  });

  /** Renders with FSRS rescheduling on and the retention nudged, so Save reschedules. */
  async function retentionChanged(api: OptionsApi) {
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} today={() => Promise.resolve(400)} api={api} />);
    await userEvent.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
    const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
    slider.focus();
    await userEvent.keyboard("{ArrowRight}");
  }

  it("a failed reschedule after a landed save says the options were saved", async () => {
    const reschedule = vi.fn(() => fail());
    await retentionChanged(withApi({ schedulerFsrsReschedule: reschedule }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(STRINGS.window.rescheduleFailed);
    });
    expect(reschedule).toHaveBeenCalledOnce();
    expect(saveBar()).not.toHaveTextContent(/couldn.t be saved/);
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
  });

  it("a failed reschedule beside a script note says both, the script first", async () => {
    await retentionChanged(withApi({ schedulerFsrsReschedule: () => fail() }));
    type(scriptField(), over());
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveBar()).toHaveTextContent(STRINGS.window.rescheduleAlso);
    });
    expect(saveBar()).toHaveTextContent(STRINGS.window.notes.skipped);
    expect(saveBar()?.textContent.indexOf(STRINGS.window.notes.skipped)).toBe(0);
  });

  it("uses no HTML rendering or code evaluation in the options api (source scan)", () => {
    for (const file of ["CustomScript.tsx", "api.ts"]) {
      const src = readFileSync(join(import.meta.dirname, file), "utf8");
      expect(src, file).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML|\beval\(|new Function|<iframe|srcDoc|srcdoc/,
      );
    }
  });
});

type ScriptRead = Awaited<ReturnType<typeof commands.schedulerCustomScriptGet>>;
type Rescheduled = Awaited<ReturnType<typeof commands.schedulerFsrsReschedule>>;

describe("Custom scheduling section, CUSTOM-SCRIPT-UI review round 1", { timeout: 20_000 }, () => {
  // Finding 1.
  it("once the newer script was shown, one Save replaces it as the note promised", async () => {
    await commands.schedulerCustomScriptSet("A");
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const { field } = await open(withApi({ schedulerCustomScriptSet: set }));
    expect(field).toHaveValue("A");
    type(field, "B");
    await commands.schedulerCustomScriptSet("C"); // another window
    // Add re-reads quietly: the newer script is now known, and the field says so.
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    const group = screen.getByRole("group", { name: "Custom scheduling" });
    expect(await within(group).findByText(STRINGS.script.changedElsewhere)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(set).toHaveBeenCalledExactlyOnceWith("B");
    });
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(saveBar()).toBeUndefined();
    expect(await commands.schedulerCustomScriptGet()).toEqual({ status: "ok", data: "B" });
  });

  /** A loaded controller whose reschedule waits for `release()`. */
  async function heldReschedule() {
    await commands.schedulerCustomScriptSet("A");
    const deck = await firstDeck();
    const waiting: (() => void)[] = [];
    const reschedule = vi.fn(
      () =>
        new Promise<Rescheduled>((resolve) => {
          waiting.push(() => {
            resolve({
              status: "ok",
              data: { output: 0, changes: {} as never, op: "rescheduleCards" },
            } as never);
          });
        }),
    );
    const set = vi.fn(commands.schedulerCustomScriptSet);
    const api = withApi({ schedulerFsrsReschedule: reschedule, schedulerCustomScriptSet: set });
    const release = () => {
      for (const go of waiting.splice(0)) go();
    };
    return { deck, api, reschedule, set, release };
  }

  // Finding 2: the save is not over while it reschedules.
  it("keeps the field read-only while the save reschedules", async () => {
    const h = await heldReschedule();
    renderThemed(<DeckOptions deckId={h.deck.id} today={() => Promise.resolve(400)} api={h.api} />);
    const field = await screen.findByRole("textbox", { name: "Scheduling script" });
    await userEvent.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
    const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
    slider.focus();
    await userEvent.keyboard("{ArrowRight}");
    type(field, "B");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(h.reschedule).toHaveBeenCalled();
    });
    expect(field).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Clear Script" })).toBeDisabled();
    h.release();
    await waitFor(() => {
      expect(field).not.toHaveAttribute("readonly");
    });
  });

  it("an edit made while the save reschedules is the user's own, not a change elsewhere", async () => {
    const h = await heldReschedule();
    const { result } = renderHook(() => useDeckOptions(h.api, h.deck.id, UNKNOWN_TODAY));
    await waitFor(() => {
      expect(result.current.loaded).not.toBeNull();
      expect(result.current.script.load.state).toBe("ok");
    });
    act(() => {
      result.current.setRescheduleOnSave(true);
      result.current.editInner({ desiredRetention: 0.77 });
      result.current.script.edit("B");
    });
    let saving: Promise<boolean> = Promise.resolve(false);
    act(() => {
      saving = result.current.save();
    });
    await waitFor(() => {
      expect(result.current.busy).toBe("rescheduling");
    });
    act(() => {
      result.current.script.edit("B2");
    });
    h.release();
    await act(async () => {
      await saving;
    });
    expect(h.set).toHaveBeenCalledExactlyOnceWith("B");
    expect(result.current.script.text).toBe("B2");
    expect(result.current.script.dirty).toBe(true);
    expect(result.current.script.changedElsewhere).toBe(false);
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    expect(h.set).toHaveBeenLastCalledWith("B2");
    expect(result.current.saveNote).toBeNull();
  });

  // Finding 3.
  it("an older quiet re-read that lands after a conflict does not bring the old script back", async () => {
    await commands.schedulerCustomScriptSet("A");
    const deck = await firstDeck();
    let reads = 0;
    let late: (r: ScriptRead) => void = () => undefined;
    const api = withApi({
      schedulerCustomScriptGet: () => {
        reads++;
        // The second read is the quiet one of a Reload: slow, and it answers with an old text.
        if (reads === 2) {
          return new Promise<ScriptRead>((resolve) => {
            late = resolve;
          });
        }
        return commands.schedulerCustomScriptGet();
      },
    });
    const { result } = renderHook(() => useDeckOptions(api, deck.id, UNKNOWN_TODAY));
    await waitFor(() => {
      expect(result.current.loaded).not.toBeNull();
      expect(result.current.script.load.state).toBe("ok");
    });
    act(() => {
      result.current.script.edit("mine");
    });
    // Reload re-reads the script quietly and leaves the deck as it is (nothing else to save).
    await act(async () => {
      await result.current.retryRefresh();
    });
    expect(reads).toBe(2);
    await commands.schedulerCustomScriptSet("N"); // another window
    await act(async () => {
      expect(await result.current.save()).toBe(false);
    });
    expect(result.current.saveNote).toBe("changed");
    expect(result.current.script.load).toEqual({ state: "ok", saved: "N" });
    await act(async () => {
      late({ status: "ok", data: "O" });
      // Let the late read run all the way to where it would store its answer.
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(result.current.script.load).toEqual({ state: "ok", saved: "N" });
    expect(result.current.script.text).toBe("mine");
    expect(result.current.script.changedElsewhere).toBe(false);
  });
});

describe("Custom scheduling gallery entries", { timeout: 20_000 }, () => {
  const entry = (id: string) => {
    const found = OPTIONS_SECTIONS.find((x) => x.id === id);
    if (!found) throw new Error(`no gallery entry ${id}`);
    return found;
  };

  // The tile is a fixed-height picture: the section must be what it shows, not a screen whose
  // first sections fill it (the designer's picture run showed Daily Limits and New Cards).
  it.each([
    ["deck-options-script-sample", /lapses > 3/],
    ["deck-options-script-worst", /unbroken-/],
  ])("%s shows the script field and no other option section", async (id, text) => {
    renderThemed(<>{entry(id).render()}</>);
    const group = await screen.findByRole("group", { name: STRINGS.sections.script });
    const field = await within(group).findByRole("textbox", { name: "Scheduling script" });
    await waitFor(() => {
      expect((field as HTMLTextAreaElement).value).toMatch(text);
    });
    expect(screen.queryByRole("group", { name: STRINGS.sections.limits })).toBeNull();
    expect(screen.queryByRole("group", { name: STRINGS.sections.newCards })).toBeNull();
  });

  it("deck-options-script-load-failed shows the section's load error and Try Again", async () => {
    renderThemed(<>{entry("deck-options-script-load-failed").render()}</>);
    const group = await screen.findByRole("group", { name: STRINGS.sections.script });
    expect(await within(group).findByText(STRINGS.script.loadFailed)).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "Try Again" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: STRINGS.sections.limits })).toBeNull();
  });
});
