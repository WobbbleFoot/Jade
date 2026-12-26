import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { askedMailLink, dismissMailLink, setMailLinksAllowed } from "../../card-frame/mail-link";
import { connectKeyPort, forgeWindowLink, recordOpenedLinks } from "../../card-frame/test-key-port";
import { renderThemed } from "../../design/testing";
import { errorSentence } from "../../i18n/errors";
import { type AppError, commands, type Notetype, type Value } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import shipped from "../../platform/features.json";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";
import { STRINGS } from "./strings";

// The build's feature switches (V1-HIDE-c): the shipped values unless a test turns sync on.
const flags = vi.hoisted(() => ({ sync: false, plugins: false }));
vi.mock("../../platform/features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../platform/features")>()),
  featureEnabled: (feature: "sync" | "plugins") => flags[feature],
}));
/** A build that ships sync: a schema change warns about the full sync it forces. */
const shipSync = () => {
  flags.sync = true;
};

const ERR: AppError = { kind: "Db", message: "boom" };
/** The core's English message: it must never reach the screen. */
const RAW = "RAW-ENGLISH Card template 1 in note type 'Basic' has a problem.";
const refusal = (reason: string, extra: Record<string, Value> = {}) =>
  Promise.resolve({
    status: "error" as const,
    error: {
      kind: "TemplateError" as const,
      message: RAW,
      details: { code: "cardType", reason, template: 0, notetype: "Basic", ...extra },
    },
  });
/** Text without the bidi isolates names are wrapped in. */
const plain = (el: HTMLElement) => el.textContent.replace(/[\u2068\u2069]/g, "");
const withApi = (over: Partial<NotetypesApi>): NotetypesApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
  flags.sync = shipped.sync;
  flags.plugins = shipped.plugins;
});
afterEach(() => {
  clearMocks();
});

it("a field's options have no size, which nothing reads; saving keeps the stored one (HOST-WIRE)", async () => {
  const update = vi.fn(commands.notetypesUpdate);
  const stored = await commands.notetypesGet(1_700_000_000_001);
  if (stored.status !== "ok" || !stored.data) throw new Error("no Basic note type in the mock");
  const nt = structuredClone(stored.data);
  for (const f of nt.fields) f.config.fontSize = 33;
  renderThemed(
    <NotetypesManager
      api={withApi({
        notetypesUpdate: update,
        notetypesGet: () => Promise.resolve({ status: "ok", data: nt }),
      })}
    />,
  );
  const font = await screen.findByRole("textbox", { name: "Editor font" }, { timeout: 10_000 });
  expect(screen.queryByText("Font size")).not.toBeInTheDocument();
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  await userEvent.clear(font);
  await userEvent.type(font, "Georgia");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(update).toHaveBeenCalled();
  });
  const first = savedArg(update).fields[0]?.config;
  expect(first?.fontName).toBe("Georgia");
  expect(first?.fontSize).toBe(33);
});

it("LaTeX has no scalable images switch, which can't work in v1; saving keeps the stored value (GAP-SCREENS G11)", async () => {
  const update = vi.fn(commands.notetypesUpdate);
  const stored = await commands.notetypesGet(1_700_000_000_001);
  if (stored.status !== "ok" || !stored.data) throw new Error("no Basic note type in the mock");
  const nt = structuredClone(stored.data);
  nt.config.latexSvg = true;
  renderThemed(
    <NotetypesManager
      api={withApi({
        notetypesUpdate: update,
        notetypesGet: () => Promise.resolve({ status: "ok", data: nt }),
      })}
    />,
  );
  await userEvent.click(await screen.findByRole("tab", { name: "Options" }, { timeout: 10_000 }));
  const footer = await screen.findByRole("textbox", { name: "Footer" });
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  await userEvent.type(footer, "x");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(update).toHaveBeenCalled();
  });
  expect(savedArg(update).config.latexSvg).toBe(true);
});

describe("where a deleted note type can be undone (GAP-SCREENS G13)", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });
  it.each([
    ["/", "You can undo this from the Edit menu."],
    ["/?window=note-types", "You can undo this in the main window, from the Edit menu."],
  ])("%s: %s", async (url, sentence) => {
    window.history.replaceState(null, "", url);
    renderThemed(<NotetypesManager />);
    await userEvent.click(await screen.findByRole("button", { name: /Actions for .*Basic\W*$/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      new RegExp(`This deletes .*\\. ${sentence}`),
    );
  });
});

/** The note type passed to the first `notetypesUpdate` call. */
function savedArg(fn: { mock: { calls: unknown[][] } }): Notetype {
  const arg = fn.mock.calls[0]?.[0];
  if (!arg) throw new Error("notetypesUpdate wasn't called");
  return arg as Notetype;
}

const list = () => screen.findByRole("list", { name: "Note types" });

describe("note types list", () => {
  it("lists note types with note counts and selects the first", async () => {
    renderThemed(<NotetypesManager />);
    const ul = await list();
    expect(
      within(ul).getByRole("button", { name: /^Basic \(and reversed card\)/ }),
    ).toBeInTheDocument();
    expect(within(ul).getAllByText(/notes?$/).length).toBeGreaterThan(0);
    expect(await screen.findByRole("heading", { name: "Basic" })).toBeInTheDocument();
  });

  it("shows the error state with retry", async () => {
    const api = withApi({ notetypesNames: () => Promise.resolve({ status: "error", error: ERR }) });
    renderThemed(<NotetypesManager api={api} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    const api = withApi({ notetypesNames: () => Promise.resolve({ status: "ok", data: [] }) });
    renderThemed(<NotetypesManager api={api} />);
    expect(await screen.findByText("No note types")).toBeInTheDocument();
  });

  it("adds a note type from a stock kind", async () => {
    const add = vi.fn(commands.notetypesAdd);
    renderThemed(<NotetypesManager api={withApi({ notetypesAdd: add })} />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Add Note Type" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Vocab");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(add).toHaveBeenCalledWith(expect.objectContaining({ name: "Vocab" }));
    });
  });

  it("refuses a duplicate name when adding", async () => {
    renderThemed(<NotetypesManager />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Add Note Type" }));
    const dialog = await screen.findByRole("dialog");
    // Default name for the Basic stock kind already exists.
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeDisabled();
    expect(within(dialog).getByText("That name is already used.")).toBeInTheDocument();
  });

  it("deletes with a note-count warning", async () => {
    const remove = vi.fn(commands.notetypesRemove);
    renderThemed(<NotetypesManager api={withApi({ notetypesRemove: remove })} />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Cloze" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const alert = await screen.findByRole("alertdialog");
    expect(within(alert).getByText(/No notes use this note type|This deletes/)).toBeInTheDocument();
    await userEvent.click(within(alert).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith(1_700_000_000_003);
    });
  });

  const LAST_ONE = "You can’t delete the last note type.";
  const onlyFirst = withApi({
    notetypesNames: async () => {
      const r = await commands.notetypesNames();
      return r.status === "ok" ? { status: "ok", data: r.data.slice(0, 1) } : r;
    },
  });

  it("says why the last note type can't be deleted (NOTETYPE-LASTONE-STRING)", async () => {
    renderThemed(<NotetypesManager api={onlyFirst} />);
    const ul = await list();
    expect(within(ul).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText(LAST_ONE)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /^Actions for / }));
    const del = await screen.findByRole("menuitem", { name: "Delete…" });
    expect(del).toHaveAttribute("aria-disabled", "true");
  });

  it("shows no last-one footnote while two note types are left", async () => {
    const two = withApi({
      notetypesNames: async () => {
        const r = await commands.notetypesNames();
        return r.status === "ok" ? { status: "ok", data: r.data.slice(0, 2) } : r;
      },
    });
    renderThemed(<NotetypesManager api={two} />);
    const ul = await list();
    expect(within(ul).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText(LAST_ONE)).not.toBeInTheDocument();
  });

  it("describes the disabled Delete with the last-one footnote (AW-WORK-d3)", async () => {
    renderThemed(<NotetypesManager api={onlyFirst} />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: /^Actions for / }));
    const del = await screen.findByRole("menuitem", { name: "Delete…" });
    expect(del).toHaveAttribute("aria-disabled", "true");
    expect(del).toHaveAccessibleDescription(STRINGS.remove.lastOne);
  });

  it("gives Delete no description while two or more note types are left", async () => {
    renderThemed(<NotetypesManager api={withApi({})} />);
    const ul = await list();
    expect(within(ul).getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);
    await userEvent.click(screen.getByRole("button", { name: "Actions for Cloze" }));
    const del = await screen.findByRole("menuitem", { name: "Delete…" });
    expect(del).not.toHaveAttribute("aria-describedby");
  });
});

describe("note type detail", () => {
  it("renames a field and saves without a full-sync warning", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    await userEvent.clear(field);
    await userEvent.type(field, "Question");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    const saved = savedArg(update);
    expect(saved.fields.map((f) => f.name)).toEqual(["Question", "Back"]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks for a full sync when fields are reordered, and lets the user cancel", async () => {
    shipSync();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Move Back up" }));
    expect(screen.getByText("Requires a full sync")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alertdialog");
    expect(within(alert).getByText(/requires a full sync/)).toBeInTheDocument();
    await userEvent.click(within(alert).getByRole("button", { name: "Cancel" }));
    expect(update).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Save and Require Full Sync",
      }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Back", "Front"]);
  });

  // SORTFIELD-REORDER-IDX: the payload sends the sort field as a position in the saved draft;
  // core reads it that way (crates/core/src/notetype/schema_tests.rs `reveals_bug_*`).
  it("saves a reorder with the sort field as its position in the draft", async () => {
    shipSync();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Move Back up" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Save and Require Full Sync",
      }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    const saved = savedArg(update);
    expect(saved.fields.map((f) => [f.name, f.ord])).toEqual([
      ["Back", 1],
      ["Front", 0],
    ]);
    // Front, the sort field, is now at position 1 (its original ord is 0).
    expect(saved.config.sortFieldIdx).toBe(1);
  });

  it("warns how many cards a template deletion removes", async () => {
    const api = withApi({
      notetypesCardRemovals: () => Promise.resolve({ status: "ok", data: 12 }),
    });
    renderThemed(<NotetypesManager api={api} initialId={1_700_000_000_002} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete card type Card 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/12 cards will be deleted/)).toBeInTheDocument();
  });

  // A-V1-HIDE-SCOPE: with sync off, a schema change no longer mentions a full sync.
  it("confirms a schema change without a full-sync sentence when the build has no sync (V1-HIDE-c)", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Move Back up" }));
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    expect(document.body.textContent).not.toMatch(/full sync/i);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alertdialog", { name: "Save changes?" });
    expect(alert.textContent).not.toMatch(/sync/i);
    await userEvent.click(within(alert).getByRole("button", { name: "Cancel" }));
    expect(update).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Back", "Front"]);
  });

  it("names only the deleted cards when the build has no sync (V1-HIDE-c)", async () => {
    const api = withApi({
      notetypesCardRemovals: () => Promise.resolve({ status: "ok", data: 2 }),
    });
    renderThemed(<NotetypesManager api={api} initialId={1_700_000_000_002} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete card type Card 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alertdialog", { name: "Save changes?" });
    expect(alert).toHaveAccessibleDescription("2 cards will be deleted.");
    expect(within(alert).getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("validates field names", async () => {
    renderThemed(<NotetypesManager />);
    const field = await screen.findByRole("textbox", { name: "Field name: Back" });
    await userEvent.clear(field);
    await userEvent.type(field, "front");
    expect(screen.getByText("That name is already used.")).toBeInTheDocument();
  });

  it("adds a field and changes the sort field", async () => {
    shipSync();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add Field" }));
    expect(screen.getByRole("textbox", { name: "Field name: Field" })).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("switch", { name: "Sort by this field in the Browser" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Save and Require Full Sync",
      }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    const saved = savedArg(update);
    expect(saved.fields).toHaveLength(3);
    expect(saved.config.sortFieldIdx).toBe(2);
  });

  it("shows the card template editor, lint banner and sandboxed preview", async () => {
    renderThemed(<NotetypesManager />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    expect(
      await screen.findByRole("textbox", { name: "Front Template of Card 1" }, { timeout: 5000 }),
    ).toBeInTheDocument();
    const frame = await screen.findByTitle("Preview");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(screen.getByRole("radiogroup", { name: "Preview theme" })).toBeInTheDocument();
  });

  // STUDY-WIRE C1: the preview is drawn again at every edit, so it must not play each time.
  it("the preview never plays the card's audio by itself", async () => {
    renderThemed(<NotetypesManager />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    const frame = await screen.findByTitle<HTMLIFrameElement>("Preview", {}, { timeout: 5000 });
    const win = frame.contentWindow;
    if (!win) throw new Error("no frame");
    const post = vi.spyOn(win, "postMessage");
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { source: win, data: { v: 1, type: "ready" } }),
      );
    });
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "render",
        payload: expect.objectContaining({ autoplay: false }) as unknown,
      }),
      "*",
    );
  });

  it("keeps the cloze note type to one card type", async () => {
    renderThemed(<NotetypesManager initialId={1_700_000_000_003} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    expect(
      await screen.findByText("Cloze note types have a single card type."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Card Type" })).not.toBeInTheDocument();
  });

  it("edits LaTeX options", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Options" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Footer" }), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).config.latexPost.endsWith("x")).toBe(true);
  });

  it("reports a failed save", async () => {
    const api = withApi({
      notetypesUpdate: () => Promise.resolve({ status: "error", error: ERR }),
    });
    renderThemed(<NotetypesManager api={api} />);
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    await userEvent.type(field, "2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Couldn’t save the note type")).toBeInTheDocument();
  });
});

it("Ctrl+B and Ctrl+F work with the card preview focused, and only they (KEYS-FOLLOWUP)", async () => {
  const bus = createCommandBus();
  const ran: string[] = [];
  for (const action of ["openBrowse", "find", "flagRed", "deleteNote", "buryCard"] as const)
    bus.register(action, () => void ran.push(action));
  renderThemed(
    <CommandBusContext value={bus}>
      <NotetypesManager />
    </CommandBusContext>,
  );
  await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
  const send = connectKeyPort(await screen.findByTitle<HTMLIFrameElement>("Preview"));
  send("1", { ctrlKey: true, code: "Digit1" });
  send("Backspace", { ctrlKey: true, code: "Backspace" });
  send("-");
  expect(ran).toEqual([]);
  send("b", { ctrlKey: true, code: "KeyB" });
  send("f", { ctrlKey: true, code: "KeyF" });
  expect(ran).toEqual(["openBrowse", "find"]);
});

describe("Cards tab preview of blank fields (CARDSTAB-PREVIEW-FILL)", () => {
  it("fills blank fields for the sample and for a real note", async () => {
    const render = vi.fn(commands.renderNotePreview);
    // A real note whose fields are all blank: without fill it would preview as a blank card.
    // (The base mock's search ignores `mid:`, so the search is stubbed.)
    const browserSearch: NotetypesApi["browserSearch"] = () =>
      Promise.resolve({ status: "ok", data: [42] });
    const notesGet: NotetypesApi["notesGet"] = () => {
      const sample = render.mock.calls[0]?.[0];
      if (!sample) return Promise.resolve({ status: "ok", data: null });
      return Promise.resolve({
        status: "ok",
        data: { ...sample, id: 42, fields: sample.fields.map(() => "") },
      });
    };
    renderThemed(
      <NotetypesManager api={withApi({ renderNotePreview: render, notesGet, browserSearch })} />,
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await waitFor(() => {
      expect(render).toHaveBeenCalled();
    });
    await userEvent.click(await screen.findByRole("radio", { name: "Real note" }));
    await waitFor(() => {
      expect(render.mock.calls.some(([note]) => note.id !== 0)).toBe(true);
    });
    for (const [, , options] of render.mock.calls) expect(options.fillEmpty).toBe(true);
    const i = render.mock.calls.findIndex(([note]) => note.id !== 0);
    const r = (await render.mock.results[i]?.value) as
      Awaited<ReturnType<typeof commands.renderNotePreview>> | undefined;
    expect(r?.status === "ok" && r.data.questionHtml).toContain("(Front)");
  });
});

describe("refused saves (NOTETYPE-SAVE-ERROR-UI)", () => {
  const editAndSave = async () => {
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    await userEvent.type(field, "2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    return field;
  };

  it("explains a refused save in plain words, naming the card type", async () => {
    const api = withApi({ notetypesUpdate: () => refusal("noSuchField", { field: "Extra" }) });
    renderThemed(<NotetypesManager api={api} />);
    await editAndSave();
    const title = await screen.findByText("Couldn’t save the note type");
    const row = title.closest<HTMLElement>("[role=alert]");
    expect(row).not.toBeNull();
    expect(plain(row ?? title)).toContain(
      "“Card 1” uses a field called “Extra”, but there’s no such field. Fix the name or add the field.",
    );
    expect(document.body.innerHTML).not.toContain("RAW-ENGLISH");
  });

  it("clears the message once the draft changes", async () => {
    const api = withApi({ notetypesUpdate: () => refusal("noFrontField") });
    renderThemed(<NotetypesManager api={api} />);
    const field = await editAndSave();
    expect(await screen.findByText("Couldn’t save the note type")).toBeInTheDocument();
    await userEvent.type(field, "3");
    expect(screen.queryByText("Couldn’t save the note type")).not.toBeInTheDocument();
  });

  it("shows the generic sentence for a reason it doesn't know", async () => {
    const api = withApi({ notetypesUpdate: () => refusal("somethingNew") });
    renderThemed(<NotetypesManager api={api} />);
    await editAndSave();
    expect(
      await screen.findByText(
        "A card type has a problem, so the note type wasn’t saved. Check each card type and try again.",
      ),
    ).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("RAW-ENGLISH");
  });

  it("gives a new card type on Basic a front that saves", async () => {
    shipSync();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await userEvent.click(await screen.findByRole("button", { name: "Add Card Type" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Save and Require Full Sync",
      }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).templates.map((t) => t.config.qFormat)).toEqual([
      "{{Front}}",
      "{{Back}}",
    ]);
    expect(await update.mock.results[0]?.value).toMatchObject({ status: "ok" });
    expect(screen.queryByText("Couldn’t save the note type")).not.toBeInTheDocument();
  });

  it("the mock refuses duplicate fronts like the core", async () => {
    const got = await commands.notetypesGet(1_700_000_000_001);
    if (got.status !== "ok" || !got.data) throw new Error("no Basic");
    const basic = got.data;
    const first = basic.templates[0];
    if (!first) throw new Error("no card type");
    const second = { ...structuredClone(first), ord: null, name: "Card 2" };
    const r = await commands.notetypesUpdate({ ...basic, templates: [first, second] });
    expect(r).toMatchObject({
      status: "error",
      error: {
        kind: "TemplateError",
        details: { code: "cardType", reason: "duplicate", template: 1, duplicateOf: 0 },
      },
    });
    const withCard = { ...second, config: { ...second.config, qFormat: "{{Front}}{{ Card }}" } };
    const ok = await commands.notetypesUpdate({ ...basic, templates: [first, withCard] });
    expect(ok.status).toBe("ok");
  });

  it("keeps the Add dialog open and explains a refusal there", async () => {
    const add = vi.fn(() => refusal("missingCloze"));
    renderThemed(<NotetypesManager api={withApi({ notetypesAdd: add })} />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Add Note Type" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Vocab");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    const alert = await within(dialog).findByRole("alert");
    expect(plain(alert)).toBe(
      "The front and back of “Card 1” each need a cloze field, such as {{cloze:Text}}.",
    );
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeEnabled();
    expect(document.body.innerHTML).not.toContain("RAW-ENGLISH");
  });

  it("numbers the card types when a duplicate note type is refused", async () => {
    const clone = vi.fn(() => refusal("noFrontField"));
    renderThemed(<NotetypesManager api={withApi({ notetypesClone: clone })} />);
    await list();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Cloze" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Duplicate…" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    const alert = await within(dialog).findByRole("alert");
    expect(plain(alert)).toBe("The front of card type 1 doesn’t show any field. Add one.");
  });

  it("explains a refused rename in the dialog", async () => {
    const update = vi.fn(() => refusal("duplicate", { template: 1, duplicateOf: 0 }));
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await list();
    await userEvent.click(
      screen.getByRole("button", { name: "Actions for Basic (and reversed card)" }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Note type name" }), "!");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    const alert = await within(dialog).findByRole("alert");
    expect(plain(alert)).toBe(
      "The front of “Card 2” is the same as the front of “Card 1”. Change one of them.",
    );
    expect(document.body.innerHTML).not.toContain("RAW-ENGLISH");
  });
});

/** The mock's Cloze note type with a second card type, as an imported cloze type can carry. */
async function clozeWithExtra(): Promise<Notetype> {
  const got = await commands.notetypesGet(1_700_000_000_003);
  if (got.status !== "ok" || !got.data) throw new Error("no Cloze");
  const cloze = got.data;
  const first = cloze.templates[0];
  if (!first) throw new Error("no card type");
  const second = {
    ...structuredClone(first),
    ord: 1,
    name: "Card 2",
    config: { ...first.config, qFormat: "{{Text}}", aFormat: "{{Text}}" },
  };
  return { ...cloze, templates: [first, second] };
}
const withCloze = (nt: Notetype, over: Partial<NotetypesApi> = {}) =>
  withApi({ notetypesGet: () => Promise.resolve({ status: "ok", data: nt }), ...over });
const CLOZE_ID = 1_700_000_000_003;

describe("cloze lint (NOTETYPE-SAVE-ERROR-UI r1)", () => {
  it("doesn't flag a cloze note type's extra card type (it isn't listed)", async () => {
    renderThemed(<NotetypesManager api={withCloze(await clozeWithExtra())} initialId={CLOZE_ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await screen.findByRole("textbox", { name: /Front Template of Cloze/ }, { timeout: 5000 });
    expect(
      screen.queryByRole("textbox", { name: "Card type name: Card 2" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Template problems" })).not.toBeInTheDocument();
  });
});

// Anki renders a cloze card with the first template only (rslib/src/notetype/render.rs:60-63);
// the extra templates an imported cloze type carries are kept on save but never shown.
describe("cloze extras (CARDSTAB-CLOZE-EXTRAS)", () => {
  // jsdom has no layout: the template editor asks for rects when the test types in it.
  beforeAll(() => {
    const empty = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
    Range.prototype.getClientRects = empty;
    Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  });
  /** Clicks the last listed card type: the hidden extra wherever it's still listed. */
  const chooseLastRow = async () => {
    const rows = screen.getAllByRole("textbox", { name: /^Card type name: / });
    const last = rows[rows.length - 1];
    if (last) await userEvent.click(last);
  };

  it("lists only the first card type of a cloze note type", async () => {
    renderThemed(<NotetypesManager api={withCloze(await clozeWithExtra())} initialId={CLOZE_ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await screen.findByRole("textbox", { name: /Front Template of Cloze/ }, { timeout: 5000 });
    const names = screen.getAllByRole("textbox", { name: /^Card type name: / });
    expect(names.map((n) => n.getAttribute("aria-label"))).toEqual(["Card type name: Cloze"]);
  });

  it("edits the first card type and saves the hidden one unchanged", async () => {
    const nt = await clozeWithExtra();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(
      <NotetypesManager api={withCloze(nt, { notetypesUpdate: update })} initialId={CLOZE_ID} />,
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await screen.findByRole("textbox", { name: /Front Template of Cloze/ }, { timeout: 5000 });
    await chooseLastRow();
    await userEvent.type(
      await screen.findByRole("textbox", { name: /^Front Template of / }, { timeout: 5000 }),
      "x",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    const saved = savedArg(update);
    expect(saved.templates).toHaveLength(2);
    expect(saved.templates[0]?.config.qFormat).not.toBe(nt.templates[0]?.config.qFormat);
    expect(saved.templates[1]).toEqual(nt.templates[1]);
  });

  it("previews only the first card type, whatever row is chosen", async () => {
    const render = vi.fn(commands.renderNotePreview);
    renderThemed(
      <NotetypesManager
        api={withCloze(await clozeWithExtra(), { renderNotePreview: render })}
        initialId={CLOZE_ID}
      />,
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await waitFor(() => {
      expect(render).toHaveBeenCalled();
    });
    // The sample preview asks for its render in the effect itself, which the click flushes.
    await chooseLastRow();
    expect(render.mock.calls.map(([, idx]) => idx)).not.toContain(1);
    for (const [, idx] of render.mock.calls) expect(idx).toBe(0);
  });
});

/** A promise the test opens when it chooses, to hold a call in flight. */
function gate() {
  let open: () => void = () => undefined;
  const shut = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    shut,
    open: () => {
      open();
    },
  };
}
/** A real Error, as the IPC layer throws when the call itself fails (not a refusal). */
const thrown = () => Promise.reject(new Error("IPC-DOWN socket closed"));
const INTERNAL = errorSentence("Internal");

const openAdd = async () => {
  await list();
  await userEvent.click(screen.getByRole("button", { name: "Add Note Type" }));
  const dialog = await screen.findByRole("dialog");
  const name = within(dialog).getByRole("textbox", { name: "Name" });
  await userEvent.clear(name);
  await userEvent.type(name, "Vocab");
  return { dialog, name };
};
const openRename = async (label: string) => {
  await userEvent.click(screen.getByRole("button", { name: `Actions for ${label}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Rename…" }));
  const dialog = await screen.findByRole("dialog");
  const name = within(dialog).getByRole("textbox", { name: "Note type name" });
  return { dialog, name };
};
/** The selected list item's text; `hidden` because an open dialog hides the window behind it. */
const currentItem = () =>
  within(screen.getByRole("list", { name: "Note types", hidden: true })).getByRole("button", {
    current: true,
    hidden: true,
  }).textContent;

describe("calls that throw or come back late (NOTETYPE-SAVE-ERROR-UI r1)", () => {
  it("reveals bug: a thrown add left the Add button spinning", async () => {
    renderThemed(<NotetypesManager api={withApi({ notetypesAdd: thrown })} />);
    const { dialog } = await openAdd();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(plain(await within(dialog).findByRole("alert"))).toBe(INTERNAL);
    const add = within(dialog).getByRole("button", { name: "Add" });
    expect(add).toBeEnabled();
    expect(add).not.toHaveAttribute("aria-busy");
    expect(document.body.innerHTML).not.toContain("IPC-DOWN");
  });

  it("reveals bug: a thrown rename left the Rename button spinning", async () => {
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: thrown })} />);
    await list();
    const { dialog, name } = await openRename("Basic (and reversed card)");
    await userEvent.type(name, "!");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(plain(await within(dialog).findByRole("alert"))).toBe(INTERNAL);
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    expect(rename).toBeEnabled();
    expect(rename).not.toHaveAttribute("aria-busy");
  });

  it("reveals bug: a thrown save left the editor's Save button spinning", async () => {
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: thrown })} />);
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    await userEvent.type(field, "2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const row = (await screen.findByText("Couldn’t save the note type")).closest<HTMLElement>(
      "[role=alert]",
    );
    expect(row?.textContent).toContain(INTERNAL);
    expect(screen.getByRole("button", { name: "Save" })).not.toHaveAttribute("aria-busy");
    expect(document.body.innerHTML).not.toContain("IPC-DOWN");
  });

  it("reveals bug: a thrown card-removal count was dropped silently", async () => {
    const api = withApi({ notetypesCardRemovals: thrown });
    renderThemed(<NotetypesManager api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Move Back up" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const row = (await screen.findByText("Couldn’t save the note type")).closest<HTMLElement>(
      "[role=alert]",
    );
    expect(row?.textContent).toContain(INTERNAL);
  });

  it("reveals bug: an add that lands after Cancel closed the Rename dialog and moved the selection", async () => {
    const held = gate();
    const add = vi.fn<typeof commands.notetypesAdd>((nt) =>
      held.shut.then(() => commands.notetypesAdd(nt)),
    );
    renderThemed(<NotetypesManager api={withApi({ notetypesAdd: add })} />);
    const { dialog } = await openAdd();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(add).toHaveBeenCalled();
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const before = currentItem();
    const rename = await openRename("Basic (and reversed card)");
    held.open();
    // The add still happened: the list shows it once the result lands.
    expect(await screen.findByRole("button", { name: /^Vocab/, hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBe(rename.dialog);
    expect(currentItem()).toBe(before);
  });

  it("reveals bug: a rename that lands after Cancel closed the Add dialog", async () => {
    const held = gate();
    const update = vi.fn<typeof commands.notetypesUpdate>((nt) =>
      held.shut.then(() => commands.notetypesUpdate(nt)),
    );
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await list();
    const { dialog, name } = await openRename("Basic (and reversed card)");
    await userEvent.type(name, "!");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const added = await openAdd();
    held.open();
    expect(
      await screen.findByRole("button", { name: /^Basic \(and reversed card\)!/, hidden: true }),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBe(added.dialog);
  });

  it("reveals bug: an add refusal that lands after the name changed still showed", async () => {
    const held = gate();
    const add = vi.fn(() => held.shut.then(() => refusal("missingCloze")));
    renderThemed(<NotetypesManager api={withApi({ notetypesAdd: add })} />);
    const { dialog, name } = await openAdd();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(add).toHaveBeenCalled();
    });
    await userEvent.type(name, "2");
    held.open();
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Add" })).not.toHaveAttribute("aria-busy");
    });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reveals bug: a rename refusal that lands after the name changed still showed", async () => {
    const held = gate();
    const update = vi.fn(() => held.shut.then(() => refusal("noFrontField")));
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await list();
    const { dialog, name } = await openRename("Basic (and reversed card)");
    await userEvent.type(name, "!");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    await userEvent.type(name, "?");
    held.open();
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Rename" })).not.toHaveAttribute(
        "aria-busy",
      );
    });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reveals bug: a save refusal that lands after the draft changed still showed", async () => {
    const held = gate();
    const update = vi.fn(() => held.shut.then(() => refusal("noFrontField")));
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    await userEvent.type(field, "2");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    await userEvent.type(field, "3");
    held.open();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).not.toHaveAttribute("aria-busy");
    });
    expect(screen.queryByText("Couldn’t save the note type")).not.toBeInTheDocument();
  });
});

// SCHEMA-CHECK-CORE part b: names and the full-sync flag come from core's `notetypesCheckDraft`.
describe("checks from core (SCHEMA-CHECK-CORE)", () => {
  type Check = typeof commands.notetypesCheckDraft;
  /** `notetypesCheckDraft` on the mock, with calls the test can hold and release in any order. */
  function heldChecks() {
    const pending: (() => void)[] = [];
    let holding = false;
    const fn = vi.fn<Check>((o, d) => {
      if (!holding) return commands.notetypesCheckDraft(o, d);
      return new Promise((resolve, reject) => {
        pending.push(() => {
          commands.notetypesCheckDraft(o, d).then(resolve, reject);
        });
      });
    });
    return {
      fn,
      hold: () => {
        holding = true;
      },
      /** Releases every held call in order and stops holding. */
      release: () => {
        holding = false;
        for (const go of pending.splice(0)) go();
      },
      /** Releases every held call, newest first, and stops holding. */
      releaseNewestFirst: () => {
        holding = false;
        for (const go of pending.splice(0).reverse()) go();
      },
      /** Resolves once every call made so far has settled. */
      settled: () => Promise.allSettled(fn.mock.results.map((r) => r.value as Promise<unknown>)),
    };
  }
  /** Replaces a name field's text in one change (a paste over the selection). */
  const replaceText = async (field: HTMLElement, text: string) => {
    await userEvent.tripleClick(field);
    await userEvent.paste(text);
  };
  /** Core's answer with the full-sync flag overridden. */
  const flagged =
    (schema: () => boolean): Check =>
    async (o, d) => {
      const r = await commands.notetypesCheckDraft(o, d);
      return r.status === "ok" ? { status: "ok", data: { ...r.data, schemaChange: schema() } } : r;
    };

  it("shows core's reserved-name problem and keeps the old name", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await userEvent.type(await screen.findByRole("textbox", { name: "Field name: Front" }), "2");
    const back = screen.getByRole("textbox", { name: "Field name: Back" });
    await replaceText(back, "Tags");
    expect(await screen.findByText("That name is reserved for templates.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Front2", "Back"]);
  });

  it("commits a valid rename only once core has answered", async () => {
    const check = heldChecks();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(
      <NotetypesManager
        api={withApi({ notetypesUpdate: update, notetypesCheckDraft: check.fn })}
      />,
    );
    const field = await screen.findByRole("textbox", { name: "Field name: Front" });
    check.hold();
    await replaceText(field, "Question");
    await waitFor(() => {
      expect(check.fn).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          fields: [
            expect.objectContaining({ name: "Question" }),
            expect.objectContaining({ name: "Back" }),
          ],
        }),
      );
    });
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    check.release();
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Question", "Back"]);
  });

  it("ignores an answer that comes back after a newer one", async () => {
    const check = heldChecks();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(
      <NotetypesManager
        api={withApi({ notetypesUpdate: update, notetypesCheckDraft: check.fn })}
      />,
    );
    await userEvent.type(await screen.findByRole("textbox", { name: "Field name: Front" }), "2");
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    const back = screen.getByRole("textbox", { name: "Field name: Back" });
    check.hold();
    await replaceText(back, "Tag");
    await userEvent.type(back, "s");
    // "Tags" is answered first, then the older "Tag": the older answer must not commit.
    check.releaseNewestFirst();
    expect(await screen.findByText("That name is reserved for templates.")).toBeInTheDocument();
    await check.settled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Front2", "Back"]);
  });

  it("asks core again on Save: a rename core calls a schema change gets the confirm", async () => {
    shipSync();
    let schema = false;
    const update = vi.fn(commands.notetypesUpdate);
    const check = vi.fn(flagged(() => schema));
    renderThemed(
      <NotetypesManager api={withApi({ notetypesUpdate: update, notetypesCheckDraft: check })} />,
    );
    await userEvent.type(await screen.findByRole("textbox", { name: "Field name: Front" }), "2");
    expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
    schema = true;
    const before = check.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alertdialog");
    expect(within(alert).getByText(/requires a full sync/)).toBeInTheDocument();
    expect(check.mock.calls.length).toBeGreaterThan(before);
    expect(update).not.toHaveBeenCalled();
  });

  it("saves a reorder without the confirm when core says it isn't a schema change", async () => {
    shipSync();
    const update = vi.fn(commands.notetypesUpdate);
    const check = vi.fn(flagged(() => false));
    renderThemed(
      <NotetypesManager api={withApi({ notetypesUpdate: update, notetypesCheckDraft: check })} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Move Back up" }));
    await waitFor(() => {
      expect(check.mock.calls.length).toBeGreaterThan(1);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Back", "Front"]);
  });

  it.each([
    ["throws", () => thrown()],
    [
      "is refused",
      () =>
        Promise.resolve({
          status: "error" as const,
          error: { kind: "InvalidInput" as const, message: "kind changed" },
        }),
    ],
  ])(
    "when the check %s, names still commit and Save confirms, then core's refusal shows",
    async (_label, failing) => {
      const update = vi.fn(() =>
        Promise.resolve({
          status: "error" as const,
          error: { kind: "InvalidInput" as const, message: "RAW-ENGLISH kind" },
        }),
      );
      renderThemed(
        <NotetypesManager
          api={withApi({ notetypesUpdate: update, notetypesCheckDraft: failing })}
        />,
      );
      await userEvent.type(await screen.findByRole("textbox", { name: "Field name: Front" }), "2");
      expect(await screen.findByText("Unsaved changes")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      const alert = await screen.findByRole("alertdialog", { name: "Save changes?" });
      expect(update).not.toHaveBeenCalled();
      await userEvent.click(within(alert).getByRole("button", { name: "Save" }));
      const row = (await screen.findByText("Couldn’t save the note type")).closest<HTMLElement>(
        "[role=alert]",
      );
      expect(row?.textContent).toContain(errorSentence("InvalidInput"));
      expect(savedArg(update).fields.map((f) => f.name)).toEqual(["Front2", "Back"]);
      expect(document.body.innerHTML).not.toContain("RAW-ENGLISH");
    },
  );

  it("doesn't show a problem that comes back after the field lost focus", async () => {
    const check = heldChecks();
    renderThemed(<NotetypesManager api={withApi({ notetypesCheckDraft: check.fn })} />);
    const back = await screen.findByRole("textbox", { name: "Field name: Back" });
    check.hold();
    await replaceText(back, "front");
    await userEvent.tab();
    check.release();
    await check.settled();
    await waitFor(() => {
      expect(back).toHaveValue("Back");
    });
    expect(screen.queryByText("That name is already used.")).not.toBeInTheDocument();
  });
});

// SORTFIELD-CONFIRM-TEST: core counts a sort-field-only change as a schema change
// (crates/core/src/notetype/check.rs:122-124, 146-147), so Save asks before it commits.
describe("sort field change (SORTFIELD-CONFIRM-TEST)", () => {
  const pickSortField = async (name: string) => {
    await userEvent.click(screen.getByRole("combobox", { name: "Sort field" }));
    await userEvent.click(await screen.findByRole("option", { name }));
  };
  const openOptions = async () => {
    await userEvent.click(await screen.findByRole("tab", { name: "Options" }));
  };

  it("confirms a sort-field-only change with no sync sentence when the build has no sync", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await openOptions();
    await pickSortField("Back");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alertdialog", { name: "Save changes?" });
    expect(alert).not.toHaveAccessibleDescription();
    expect(alert.textContent).not.toMatch(/sync/i);
    await userEvent.click(within(alert).getByRole("button", { name: "Cancel" }));
    expect(update).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    expect(savedArg(update).config.sortFieldIdx).toBe(1);
  });

  it("warns about the full sync a sort-field change forces when the build ships sync", async () => {
    shipSync();
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await openOptions();
    await pickSortField("Back");
    expect(await screen.findByText("Requires a full sync")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alertdialog", { name: "Save changes?" });
    expect(alert).toHaveAccessibleDescription(
      "Adding, removing or reordering fields or card types requires a full sync. The next sync will upload this whole collection.",
    );
    await userEvent.click(
      within(alert).getByRole("button", { name: "Save and Require Full Sync" }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    expect(savedArg(update).config.sortFieldIdx).toBe(1);
  });

  it("saves without asking when the sort field ends where it started", async () => {
    const update = vi.fn(commands.notetypesUpdate);
    renderThemed(<NotetypesManager api={withApi({ notetypesUpdate: update })} />);
    await openOptions();
    await pickSortField("Back");
    await userEvent.type(screen.getByRole("textbox", { name: "Header" }), "x");
    await pickSortField("Front");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    const saved = savedArg(update);
    expect(saved.config.sortFieldIdx).toBe(0);
    expect(saved.config.latexPre.endsWith("x")).toBe(true);
  });
});

describe("links on the card in the preview (G16)", { timeout: 30_000 }, () => {
  afterEach(() => {
    act(dismissMailLink);
    window.history.replaceState(null, "", "/");
  });

  /** The preview, drawn, and the links opened from then on. */
  const preview = async () => {
    renderThemed(<NotetypesManager />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    const frame = await screen.findByTitle<HTMLIFrameElement>("Preview", {}, { timeout: 5000 });
    return { frame, send: connectKeyPort(frame), opened: recordOpenedLinks() };
  };

  it("a web link the user opens goes to the browser; one a script posts doesn't", async () => {
    const { frame, send, opened } = await preview();
    forgeWindowLink(frame, "https://example.org/forged");
    send.link("https://example.org/x");
    await vi.waitFor(() => {
      expect(opened).toEqual(["https://example.org/x"]);
    });
  });

  it("a mail link asks first and opens nothing", async () => {
    const { send, opened } = await preview();
    send.link("mailto:ana@example.org");
    expect(askedMailLink()).toBe("mailto:ana@example.org");
    expect(opened).toEqual([]);
  });

  it("in a window of its own web links open, and nothing else does", async () => {
    window.history.replaceState(null, "", "/?window=note-types");
    const { frame, send, opened } = await preview();
    setMailLinksAllowed(true); // given in Study: it must not count here
    forgeWindowLink(frame, "https://example.org/forged");
    for (const url of [
      "mailto:ana@example.org",
      "jade://deck/1",
      "file:///etc/passwd",
      "javascript:alert(1)",
    ])
      send.link(url);
    setMailLinksAllowed(false);
    send.link("mailto:ana@example.org");
    expect(askedMailLink()).toBeNull();
    send.link("http://example.org/a");
    await vi.waitFor(() => {
      expect(opened).toHaveLength(1);
    });
    send.link("https://example.org/b");
    await vi.waitFor(() => {
      expect(opened).toEqual(["http://example.org/a", "https://example.org/b"]);
    });
  });
});
