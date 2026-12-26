import { QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BUTTON_VARIANTS } from "../../design/primitives/Button";
import { renderThemed } from "../../design/testing";
import { commands, type AppError, type CheckDatabaseOutput } from "../../ipc/bindings";
import { changes, NO_CHANGES } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createQueryClient } from "../../ipc/queries";
import { buildTagTree } from "../../ipc/mock/scenarios/maintenance";
import type { MaintenanceApi } from "./api";
import { CheckDatabasePanel } from "./CheckDatabasePanel";
import { CheckMediaPanel } from "./CheckMediaPanel";
import { EmptyCardsPanel } from "./EmptyCardsPanel";
import { FindDuplicatesPanel } from "./FindDuplicatesPanel";
import { MaintenanceWindow } from "./MaintenanceWindow";
import { STRINGS } from "./strings";
import { TagManagerPanel } from "./TagManagerPanel";

const ERR: AppError = { kind: "Db", message: "boom" };
const fail = () => Promise.resolve({ status: "error" as const, error: ERR });

/** The mock backend with some commands replaced. */
const withApi = (over: Partial<MaintenanceApi>): MaintenanceApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("Check Database", () => {
  it("runs on demand and lists fixed problems via i18n, never raw keys", async () => {
    renderThemed(<CheckDatabasePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Check Database" }));
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
    expect(screen.getByText("Fixed 3 cards with an invalid due date.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("dbcheck.");
  });

  it("shows the clean state", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    renderThemed(<CheckDatabasePanel autoStart />);
    expect(await screen.findByText("No problems found")).toBeInTheDocument();
  });

  it("warns when the integrity check failed", async () => {
    const api = withApi({
      maintenanceCheckDatabase: () =>
        Promise.resolve({
          status: "ok" as const,
          data: {
            output: { problems: [], integrityOk: false, rawCopyPath: null, noCopyCause: null },
            op: "checkDatabase" as const,
            undoStep: null,
            changes: {} as never,
          },
        }),
    });
    renderThemed(<CheckDatabasePanel api={api} autoStart />);
    expect(await screen.findByRole("alert")).toHaveTextContent("damaged");
  });

  describe("when a normal backup can't be made (CHECK-DB-BACKUP)", () => {
    const answer = (output: CheckDatabaseOutput) =>
      withApi({
        maintenanceCheckDatabase: () =>
          Promise.resolve({
            status: "ok",
            data: { output, op: "checkDatabase", changes: NO_CHANGES, undoStep: null },
          }),
      });
    const COPY = "/backups/unrepaired-2026-12-23-10.00.00.db";

    it("says where the copy from before the repairs is", async () => {
      const reveal = vi.fn(() => Promise.resolve());
      const api = answer({
        problems: [["dbcheck.presetsFixed", 1]],
        integrityOk: true,
        rawCopyPath: COPY,
        noCopyCause: null,
      });
      renderThemed(<CheckDatabasePanel api={api} reveal={reveal} autoStart />);
      expect(
        await screen.findByText(
          "A normal backup couldn’t be made, so a copy of your collection from before the repairs was saved.",
        ),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Show in Folder" }));
      expect(reveal).toHaveBeenCalledWith(COPY);
    });

    it("names the copy of a damaged file without speaking of repairs", async () => {
      const api = answer({
        problems: [],
        integrityOk: false,
        rawCopyPath: COPY,
        noCopyCause: null,
      });
      renderThemed(<CheckDatabasePanel api={api} autoStart />);
      expect(await screen.findByRole("alert")).toHaveTextContent("The database file is damaged");
      expect(
        screen.getByText("A copy of your collection from before the check was saved."),
      ).toBeInTheDocument();
    });

    it("says that a damaged file was rebuilt, not that a backup failed or all was well", async () => {
      const api = answer({
        problems: [["dbcheck.fileRebuilt", 1]],
        integrityOk: true,
        rawCopyPath: COPY,
        noCopyCause: null,
      });
      renderThemed(<CheckDatabasePanel api={api} autoStart />);
      expect(
        await screen.findByText("The database file was damaged and has been rebuilt."),
      ).toBeInTheDocument();
      expect(
        screen.getByText("A copy of your collection from before the check was saved."),
      ).toBeInTheDocument();
      expect(screen.queryByText(/normal backup/)).not.toBeInTheDocument();
      expect(screen.queryByText("No problems found")).not.toBeInTheDocument();
    });

    it.each([
      ["diskFull", /isn’t enough disk space.*Free some space, then check again/],
      ["notWritable", /in the backups folder first.*permissions/],
      ["other", /no copy could be saved first/],
    ])("says why a damaged file was left alone: %s", async (noCopyCause, text) => {
      const api = answer({ problems: [], integrityOk: false, rawCopyPath: null, noCopyCause });
      renderThemed(<CheckDatabasePanel api={api} autoStart />);
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The database file is damaged. It wasn’t repaired");
      expect(alert).toHaveTextContent(text);
    });

    it("says nothing of a copy when there is none", async () => {
      renderThemed(<CheckDatabasePanel autoStart />);
      await screen.findByText("Fixed 4 problems");
      expect(screen.queryByRole("button", { name: "Show in Folder" })).not.toBeInTheDocument();
    });

    it.each([
      ["diskFull", /enough disk space .* nothing was checked or repaired/],
      ["notWritable", /can’t be written to.* nothing was checked or repaired/],
      ["other", /couldn’t be backed up, so nothing was checked or repaired/],
    ])("says why the check was refused: %s", async (cause, text) => {
      const error: AppError = { kind: "Io", message: "x", details: { reason: "noCopy", cause } };
      const api = withApi({
        maintenanceCheckDatabase: () => Promise.resolve({ status: "error", error }),
      });
      renderThemed(<CheckDatabasePanel api={api} autoStart />);
      expect(await screen.findByRole("alert")).toHaveTextContent(text);
    });
  });

  it("shows an error with retry", async () => {
    let calls = 0;
    const api = withApi({
      maintenanceCheckDatabase: () => {
        calls++;
        return fail();
      },
    });
    renderThemed(<CheckDatabasePanel api={api} autoStart />);
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    await waitFor(() => {
      expect(calls).toBe(2);
    });
  });
});

describe("Empty Cards", () => {
  it("lists empty cards and deletes after confirmation", async () => {
    const removed: number[][] = [];
    const api = withApi({
      maintenanceRemoveEmptyCards: async (ids) => {
        removed.push(ids);
        return commands.maintenanceRemoveEmptyCards(ids);
      },
    });
    renderThemed(<EmptyCardsPanel api={api} />);
    const del = await screen.findByRole("button", { name: /^Delete \d+ Cards?$/ });
    await userEvent.click(del);
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(removed).toHaveLength(1);
    });
    expect(removed[0]?.length).toBeGreaterThan(0);
  });

  it("shows the empty state", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    renderThemed(<EmptyCardsPanel />);
    expect(await screen.findByText("No empty cards")).toBeInTheDocument();
  });

  it("shows errors", async () => {
    renderThemed(<EmptyCardsPanel api={withApi({ maintenanceEmptyCardsReport: fail })} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("Check Media", () => {
  it("reports unused files and offers to trash them", async () => {
    renderThemed(<CheckMediaPanel />);
    expect(await screen.findByText("1 unused file")).toBeInTheDocument();
    expect(screen.getByText("old-diagram.png")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Unused to Trash" })).toBeInTheDocument();
  });

  it("caps very long lists (worst case)", async () => {
    const many = Array.from({ length: 1000 }, (_, i) => `f${i}.jpg`);
    const api = withApi({
      mediaCheck: () =>
        Promise.resolve({
          status: "ok" as const,
          data: {
            output: {
              missing: many,
              unused: [],
              renamed: [],
              missingMediaNotes: [1],
              trashCount: 0,
            },
            changes: NO_CHANGES,
            op: "checkMedia" as const,
            undoStep: null,
          },
        }),
    });
    renderThemed(<CheckMediaPanel api={api} />);
    expect(await screen.findByText("and 800 more")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tag Notes With Missing Media" }),
    ).toBeInTheDocument();
  });

  // MEDIA-CHECK-OPCHANGES r1: the broadcast skips the calling window, so the panel applies the
  // check's changes itself: a rewrite makes this window's note reads stale, a clean check doesn't.
  const report = { missing: [], unused: [], renamed: [], missingMediaNotes: [], trashCount: 0 };
  const staleAfter = async (
    data: Awaited<ReturnType<MaintenanceApi["mediaCheck"]>>,
    shown: string,
  ) => {
    const client = createQueryClient();
    const key = ["notes", "get", 1];
    client.setQueryData(key, { id: 1 });
    renderThemed(
      <QueryClientProvider client={client}>
        <CheckMediaPanel api={withApi({ mediaCheck: () => Promise.resolve(data) })} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(shown)).toBeInTheDocument();
    return () => client.getQueryState(key)?.isInvalidated;
  };

  it("a check that rewrote notes refreshes this window's note queries", async () => {
    const stale = await staleAfter(
      {
        status: "ok",
        data: {
          output: { ...report, renamed: [["a:b.png", "ab.png"]] },
          changes: changes("notes", "noteText", "browserTable"),
          op: "skipUndo",
          undoStep: null,
        },
      },
      STRINGS.checkMedia.renamed(1),
    );
    await waitFor(() => {
      expect(stale()).toBe(true);
    });
  });

  it("a clean check leaves this window's queries alone", async () => {
    const stale = await staleAfter(
      {
        status: "ok",
        data: { output: report, changes: NO_CHANGES, op: "checkMedia", undoStep: null },
      },
      STRINGS.checkMedia.okTitle,
    );
    expect(stale()).toBe(false);
  });

  it("Empty Trash… is a secondary button that asks before it deletes anything", async () => {
    const mediaEmptyTrash = vi.fn(() => Promise.resolve({ status: "ok" as const, data: 3 }));
    const mediaCheck = () =>
      Promise.resolve({
        status: "ok" as const,
        data: {
          output: { ...report, unused: ["a.png"], trashCount: 3 },
          changes: NO_CHANGES,
          op: "checkMedia" as const,
          undoStep: null,
        },
      });
    const user = userEvent.setup();
    renderThemed(<CheckMediaPanel api={withApi({ mediaCheck, mediaEmptyTrash })} />);
    const open = await screen.findByRole("button", { name: "Empty Trash…" });
    // DESIGN_SYSTEM §3: filled red only on the button that confirms, inside the dialog.
    expect(open).toHaveClass(...BUTTON_VARIANTS.secondary.split(" "));

    await user.click(open);
    const dialog = await screen.findByRole("alertdialog", {
      name: "Permanently delete trashed media?",
    });
    expect(mediaEmptyTrash).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(mediaEmptyTrash).not.toHaveBeenCalled();

    await user.click(open);
    const confirm = within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Empty Trash",
    });
    expect(confirm).toHaveClass(...BUTTON_VARIANTS.destructive.split(" "));
    await user.click(confirm);
    await waitFor(() => {
      expect(mediaEmptyTrash).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Find Duplicates", () => {
  it("finds groups for the chosen note type and field", async () => {
    renderThemed(<FindDuplicatesPanel />);
    const find = await screen.findByRole("button", { name: "Find" });
    await waitFor(() => {
      expect(find).toBeEnabled();
    });
    await userEvent.click(find);
    expect(await screen.findByText("la casa")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tag Duplicates" })).toBeInTheDocument();
  });
});

describe("Tag Manager", () => {
  it("builds the hierarchy in the mock", () => {
    expect(buildTagTree(["lang::es", "lang::ja", "bio"]).map((n) => n.fullName)).toEqual([
      "bio",
      "lang",
    ]);
  });

  it("shows the tree and deletes a tag after confirmation", async () => {
    renderThemed(<TagManagerPanel />);
    const tree = await screen.findByRole("tree", { name: "Tags" });
    expect(within(tree).getByText("es")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for tag biology" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(screen.queryByText("biology")).not.toBeInTheDocument();
    });
  });

  it("reparents via the menu (keyboard alternative to drag)", async () => {
    renderThemed(<TagManagerPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for tag biology" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move to lang" }));
    await waitFor(async () => {
      const r = await commands.tagsTree();
      expect(
        r.status === "ok" && r.data.find((n) => n.fullName === "lang")?.children.map((c) => c.name),
      ).toContain("biology");
    });
  });

  it("validates rename input", async () => {
    renderThemed(<TagManagerPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for tag biology" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const input = await screen.findByRole("textbox", { name: "New name" });
    await userEvent.clear(input);
    await userEvent.type(input, "two words");
    expect(screen.getByText(/can’t be empty or contain spaces/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rename" })).toBeDisabled();
  });

  describe("with thousands of tags (SCREENS-HARDEN)", () => {
    const COUNT = 8000;
    const name = (i: number) => `t${String(i).padStart(4, "0")}`;
    const many = async () => {
      const tree = Array.from({ length: COUNT }, (_, i) => ({
        name: name(i),
        fullName: name(i),
        collapsed: false,
        children:
          i === 0 ? [{ name: "sub", fullName: "t0000::sub", collapsed: false, children: [] }] : [],
      }));
      const tagsReparent = vi.fn(commands.tagsReparent);
      const api = withApi({
        tagsTree: () => Promise.resolve({ status: "ok", data: tree }),
        tagsReparent,
      });
      renderThemed(<TagManagerPanel api={api} />);
      return { list: await screen.findByRole("tree", { name: "Tags" }), tagsReparent };
    };
    const rows = () => screen.getAllByRole("treeitem");
    const row = (i: number) => screen.getByRole("treeitem", { name: new RegExp(name(i)) });

    it("keeps its place and the focus after a rename and a delete (SCREENS-HARDEN r1)", async () => {
      let tags = Array.from({ length: COUNT }, (_, i) => name(i));
      const done = (next: string[]) => {
        tags = next.sort();
        return commands.tagsClearUnused();
      };
      const api = withApi({
        tagsTree: () => Promise.resolve({ status: "ok", data: buildTagTree(tags) }),
        tagsRename: (from, to) => done(tags.map((t) => (t === from ? to : t))),
        tagsRemove: ([gone]) => done(tags.filter((t) => t !== gone)),
      });
      renderThemed(<TagManagerPanel api={api} />);
      const list = await screen.findByRole("tree", { name: "Tags" });
      const at = 37 * 5000;
      list.scrollTop = at;
      fireEvent.scroll(list);
      const choose = async (tag: string, item: string) => {
        await userEvent.click(screen.getByRole("button", { name: `Actions for tag ${tag}` }));
        await userEvent.click(await screen.findByRole("menuitem", { name: item }));
      };
      const rename = async (from: string, to: string) => {
        await choose(from, "Rename…");
        await userEvent.clear(await screen.findByRole("textbox", { name: "New name" }));
        await userEvent.type(screen.getByRole("textbox", { name: "New name" }), to);
        await userEvent.click(screen.getByRole("button", { name: "Rename" }));
      };
      const focused = async (tag: string, posinset: number) => {
        await waitFor(() => {
          const item = screen.getByText(tag).closest("[role=treeitem]");
          expect(item).toHaveAttribute("aria-posinset", String(posinset));
          expect(item).toContainElement(document.activeElement as HTMLElement);
          expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
        });
      };
      await rename(name(5005), "t5005x");
      await focused("t5005x", 5006);
      expect(list).toBeInTheDocument();
      expect(list.scrollTop).toBe(at);

      await choose("t5005x", "Delete…");
      await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
      await focused(name(5006), 5006);
      expect(list.scrollTop).toBe(at);

      // Sorted elsewhere, the list follows it.
      await rename(name(5006), "a");
      await focused("a", 1);
      expect(list.scrollTop).toBe(0);
    });

    it("draws only the rows on screen, and says where each stands", async () => {
      const { list } = await many();
      expect(rows().length).toBeLessThan(60);
      const first = within(list).getByText(name(0)).closest("[role=treeitem]");
      expect(first).toHaveAttribute("aria-posinset", "1");
      expect(first).toHaveAttribute("aria-setsize", String(COUNT));
      const sub = within(list).getByText("sub").closest("[role=treeitem]");
      expect(sub).toHaveAttribute("aria-level", "2");
      expect(sub).toHaveAttribute("aria-setsize", "1");
    });

    it("reaches every tag from the keyboard, one Tab stop for the rows", async () => {
      const user = userEvent.setup();
      await many();
      expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
      act(() => {
        rows()[0]?.focus();
      });
      await user.keyboard("{ArrowDown}{ArrowDown}");
      expect(row(1)).toHaveFocus();
      await user.keyboard("{End}");
      expect(row(COUNT - 1)).toHaveFocus();
      await user.keyboard("{ArrowUp}");
      expect(row(COUNT - 2)).toHaveFocus();
      // Tab goes to that row's own actions.
      await user.tab();
      expect(
        screen.getByRole("button", { name: `Actions for tag ${name(COUNT - 2)}` }),
      ).toHaveFocus();
      act(() => {
        row(COUNT - 2).focus();
      });
      await user.keyboard("{Home}{ArrowLeft}");
      expect(row(0)).toHaveFocus();
      expect(row(0)).toHaveAttribute("aria-expanded", "false");
    });

    it("goes to the first child with → and back to the parent with ←", async () => {
      const user = userEvent.setup();
      const { list } = await many();
      const sub = () => within(list).getByText("sub").closest("[role=treeitem]");
      const parent = sub()?.previousElementSibling;
      expect(parent).toHaveAttribute("aria-expanded", "true");
      act(() => {
        if (parent instanceof HTMLElement) parent.focus();
      });
      await user.keyboard("{ArrowRight}");
      expect(sub()).toHaveFocus();
      await user.keyboard("{ArrowRight}"); // no children: stays
      expect(sub()).toHaveFocus();
      await user.keyboard("{ArrowLeft}");
      expect(parent).toHaveFocus();
      expect(parent).toHaveAttribute("aria-expanded", "true");
    });

    it("keeps the focused and the dragged row while others scroll away; a far drop moves the tag", async () => {
      const { list, tagsReparent } = await many();
      const data = new Map<string, string>();
      const dataTransfer = {
        setData: (type: string, value: string) => data.set(type, value),
        getData: (type: string) => data.get(type) ?? "",
        get types() {
          return [...data.keys()];
        },
      };
      act(() => {
        row(1).focus();
      });
      const [focused, dragged] = [row(1), row(3)];
      fireEvent.dragStart(dragged, { dataTransfer });
      list.scrollTop = 37 * 5000;
      fireEvent.scroll(list);
      expect(focused).toHaveFocus();
      expect(dragged).toBeInTheDocument();
      expect(screen.queryByText(name(5))).not.toBeInTheDocument();
      fireEvent.drop(row(5005), { dataTransfer });
      expect(tagsReparent).toHaveBeenCalledExactlyOnceWith([name(3)], name(5005));
      // The focus was in the list, so it goes to the moved tag (here the one it was dropped on: this
      // backend moves nothing).
      await waitFor(() => {
        expect(row(5005)).toHaveFocus();
      });
    });

    it("offers the first 50 places to move to, once a menu is open", async () => {
      await many();
      await userEvent.click(screen.getByRole("button", { name: `Actions for tag ${name(1)}` }));
      await screen.findByRole("menuitem", { name: `Move to ${name(0)}` });
      expect(screen.getAllByRole("menuitem", { name: /^Move to t/ })).toHaveLength(50);
    });
  });

  it("shows the empty state", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    renderThemed(<TagManagerPanel />);
    expect(await screen.findByText("No tags yet")).toBeInTheDocument();
  });
});

describe("job states (MAINTENANCE-MOUNT)", () => {
  const interrupted = () =>
    Promise.resolve({ status: "error" as const, error: { kind: "Interrupted", message: "x" } });

  it("Check Database: a cancelled run is not an error and can run again", async () => {
    const maintenanceCheckDatabase = vi
      .fn<MaintenanceApi["maintenanceCheckDatabase"]>()
      .mockImplementationOnce(interrupted as never)
      .mockImplementation(commands.maintenanceCheckDatabase);
    renderThemed(<CheckDatabasePanel api={withApi({ maintenanceCheckDatabase })} autoStart />);
    expect(await screen.findByText("Check cancelled")).toBeInTheDocument();
    expect(screen.getByText("Your collection was not changed.")).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Run Again" }));
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
  });

  it("Check Media: a stopped scan says files may have been renamed", async () => {
    renderThemed(<CheckMediaPanel api={withApi({ mediaCheck: interrupted as never })} />);
    expect(await screen.findByText("Scan stopped")).toBeInTheDocument();
    expect(screen.getByText(/may already have been renamed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run Again" })).toBeInTheDocument();
  });

  it("every job runs under an id the core issued; import shares the one helper", async () => {
    const { newJobId } = await import("../import/api");
    const { newJobId: maintenanceId } = await import("./api");
    expect(newJobId).toBe(maintenanceId);
    const maintenanceCheckDatabase = vi.fn(commands.maintenanceCheckDatabase);
    const jobsNewId = vi.fn(() => Promise.resolve({ status: "ok" as const, data: 1_048_600 }));
    renderThemed(
      <CheckDatabasePanel api={withApi({ maintenanceCheckDatabase, jobsNewId })} autoStart />,
    );
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
    expect(jobsNewId).toHaveBeenCalledTimes(1);
    expect(maintenanceCheckDatabase).toHaveBeenCalledWith(1_048_600);
  });

  it("a failed id request is an error, and the check never runs", async () => {
    const maintenanceCheckDatabase = vi.fn(commands.maintenanceCheckDatabase);
    const jobsNewId = vi.fn(() => Promise.reject(new Error("bridge gone")));
    renderThemed(
      <CheckDatabasePanel api={withApi({ maintenanceCheckDatabase, jobsNewId })} autoStart />,
    );
    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    expect(maintenanceCheckDatabase).not.toHaveBeenCalled();
  });

  it("the window starts Check Database by itself only when asked, and only on its tab", async () => {
    const maintenanceCheckDatabase = vi.fn(commands.maintenanceCheckDatabase);
    const api = withApi({ maintenanceCheckDatabase });
    const { unmount } = renderThemed(<MaintenanceWindow api={api} />);
    expect(await screen.findByRole("button", { name: "Check Database" })).toBeInTheDocument();
    expect(maintenanceCheckDatabase).not.toHaveBeenCalled();
    unmount();

    const other = renderThemed(<MaintenanceWindow api={api} initialTool="tags" autoStart />);
    await screen.findByRole("tree", { name: "Tags" });
    expect(maintenanceCheckDatabase).not.toHaveBeenCalled();
    other.unmount();

    renderThemed(<MaintenanceWindow api={api} autoStart />);
    expect(await screen.findByText("Fixed 4 problems")).toBeInTheDocument();
    expect(maintenanceCheckDatabase).toHaveBeenCalledTimes(1);
  });
});

describe("Maintenance window", () => {
  it("opens on the requested tool", async () => {
    renderThemed(<MaintenanceWindow initialTool="tags" />);
    expect(await screen.findByRole("tree", { name: "Tags" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Tags" })).toHaveAttribute("aria-selected", "true");
  });

  // jsdom has no layout, so this guards the class contract that makes every panel fill the
  // window (review: Tag Manager rendered narrower than the window in a row-flex parent).
  it.each(["checkDatabase", "emptyCards", "checkMedia", "duplicates", "tags"] as const)(
    "%s panel stretches to the full window width",
    async (tool) => {
      renderThemed(
        <div className="flex">
          <MaintenanceWindow initialTool={tool} />
        </div>,
      );
      const panel = await screen.findByRole("tabpanel");
      expect(panel.parentElement).toHaveClass("w-full", "flex-1", "min-w-0");
      expect(panel).toHaveClass("w-full", "flex-1", "min-w-0");
      const section = panel.querySelector("section");
      if (section) expect(section).toHaveClass("w-full", "flex-1");
      // Let the panel's initial loads settle before the mock IPC is torn down.
      await waitFor(() => {
        expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      });
      if (tool === "duplicates") {
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "Find" })).toBeEnabled();
        });
      }
    },
  );

  it("labels tag row actions and uses the secondary-label colour", async () => {
    renderThemed(<TagManagerPanel />);
    const btn = await screen.findByRole("button", { name: "Actions for tag jlpt::n5" });
    expect(btn).toHaveClass("text-label-2");
  });
});
