import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type ExportScope } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { FileBridge, TransferApi } from "./api";
import { ExportFlow, ExportSheet } from "./ExportSheet";
import { ImportFlow } from "./ImportSheet";

function fakeFiles(pick: string | null = "/in/Spanish.apkg", save: string | null = "/out/x.apkg") {
  return {
    pickImport: vi.fn(() => Promise.resolve(pick)),
    pickSave: vi.fn(() => Promise.resolve(save)),
    reveal: vi.fn(() => Promise.resolve()),
  } satisfies FileBridge;
}

const withApi = (over: Partial<TransferApi>): TransferApi => ({ ...commands, ...over });

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("Import", () => {
  it("starts empty and detects the picked file's type", async () => {
    const files = fakeFiles();
    renderThemed(<ImportFlow files={files} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose File…" }));
    expect(await screen.findByText("Deck package")).toBeInTheDocument();
    expect(screen.getByText("Spanish.apkg")).toBeInTheDocument();
    expect(screen.getByText(/backed up automatically before importing/)).toBeInTheDocument();
  });

  it("rejects unsupported files with a clear message", () => {
    renderThemed(<ImportFlow initialPath="/x/photo.png" files={fakeFiles()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("“photo.png” isn’t a file type");
  });

  it("flags legacy packages", async () => {
    renderThemed(<ImportFlow initialPath="/x/legacy.apkg" files={fakeFiles()} />);
    expect(await screen.findByText(/older app version/)).toBeInTheDocument();
  });

  it("imports an .apkg with the chosen options and shows grouped results, backup and Browse", async () => {
    const importApkg = vi.fn(commands.importApkg);
    const onBrowse = vi.fn();
    const files = fakeFiles();
    renderThemed(
      <ImportFlow
        initialPath="/x/Spanish.apkg"
        api={withApi({ importApkg })}
        files={files}
        onBrowse={onBrowse}
      />,
    );
    await userEvent.click(screen.getByRole("switch", { name: "Include learning progress" }));
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    expect(importApkg).toHaveBeenCalledWith(
      "/x/Spanish.apkg",
      expect.objectContaining({ withScheduling: false, updateNotes: "ifNewer" }),
      expect.any(Number),
    );
    for (const g of ["Added", "Updated", "Duplicates", "Skipped"]) {
      expect(screen.getAllByText(g).length).toBeGreaterThan(0);
    }
    expect(await screen.findByText(/Backup made/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show in Folder" }));
    expect(files.reveal).toHaveBeenCalledWith("/backups/backup-2026-11-18.colpkg");
    await userEvent.click(screen.getByRole("button", { name: "Browse Imported" }));
    const ids = onBrowse.mock.calls[0]?.[0] as number[];
    expect(ids.length).toBeGreaterThan(0);
  });

  it("shows live progress and cancels through jobsCancel", async () => {
    let finish: () => void = () => undefined;
    const jobsCancel = vi.fn(() => {
      finish();
      return Promise.resolve({ status: "ok" as const, data: null });
    });
    const importApkg: TransferApi["importApkg"] = () =>
      new Promise((resolve) => {
        finish = () => {
          resolve({ status: "error", error: { kind: "Interrupted", message: "x" } });
        };
      });
    renderThemed(
      <ImportFlow
        initialPath="/x/a.apkg"
        api={withApi({ importApkg, jobsCancel })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("progressbar", { name: "Importing…" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(jobsCancel).toHaveBeenCalledWith(expect.any(Number));
    expect(await screen.findByText("Nothing was imported.")).toBeInTheDocument();
  });

  it("imports under the id the core issued; a failed id request is an error, never id 0", async () => {
    const importApkg = vi.fn(commands.importApkg);
    const jobsNewId = vi
      .fn<TransferApi["jobsNewId"]>()
      .mockResolvedValueOnce({ status: "ok", data: 1_048_700 })
      .mockResolvedValueOnce({ status: "error", error: { kind: "Internal", message: "x" } });
    const { unmount } = renderThemed(
      <ImportFlow
        initialPath="/x/a.apkg"
        api={withApi({ importApkg, jobsNewId })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    expect(importApkg).toHaveBeenCalledWith("/x/a.apkg", expect.anything(), 1_048_700);
    unmount();

    renderThemed(
      <ImportFlow
        initialPath="/x/a.apkg"
        api={withApi({ importApkg, jobsNewId })}
        files={fakeFiles()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveAttribute("data-error-kind", "Internal");
    expect(importApkg).toHaveBeenCalledTimes(1);
  });

  it("resolves core progress keys to sentences", async () => {
    renderThemed(<ImportFlow initialPath="/x/a.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Import complete");
    expect(document.body.textContent).not.toContain("progress.");
  });

  it("shows an error state for a damaged file and lets the user go back", async () => {
    renderThemed(<ImportFlow initialPath="/x/broken.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-error-kind", "ImportFailed");
    expect(alert).not.toHaveTextContent("not a zip");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Import" })).toBeInTheDocument();
  });

  it("reports fixed values and dropped add-on data (A-P08.02, A-P08.04)", async () => {
    renderThemed(<ImportFlow initialPath="/x/a.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText(/3 invalid values were corrected/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("larger than 64 KB");
  });

  it("lists rows skipped for a missing deck under Skipped (IMPORT-MISSING-DECK-LABEL)", async () => {
    // The mock's result, with a log of only missing-deck rows.
    const importApkg: TransferApi["importApkg"] = async (...args) => {
      const r = await commands.importApkg(...args);
      if (r.status === "error") return r;
      const output = {
        new: [],
        updated: [],
        duplicate: [],
        conflicting: [],
        firstFieldMatch: [],
        missingNotetype: [],
        missingDeck: [
          { id: 1, preview: "row in deck 12345" },
          { id: 2, preview: "row in deck 67890" },
        ],
        emptyFirstField: [],
        foundNotes: 2,
        fixedValues: 0,
        droppedOther: 0,
        backupPath: null,
      };
      return { ...r, data: { ...r.data, output } };
    };
    renderThemed(
      <ImportFlow initialPath="/x/a.apkg" api={withApi({ importApkg })} files={fakeFiles()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await userEvent.click(await screen.findByRole("button", { name: /Skipped/ }));
    const list = await screen.findByRole("list", { name: "Skipped" });
    expect(within(list).getByText("row in deck 12345")).toBeInTheDocument();
    expect(within(list).getByText("row in deck 67890")).toBeInTheDocument();
    expect(screen.getByText(/note type or deck is missing/)).toBeInTheDocument();
  });

  it("names the object when an id is out of range (A-Q6)", async () => {
    renderThemed(<ImportFlow initialPath="/x/bigid.apkg" files={fakeFiles()} />);
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "contains a note with an id too large",
    );
  });

  it("explains a cloze/normal note type merge conflict (MERGE-NOTETYPES)", async () => {
    const importApkg: TransferApi["importApkg"] = () =>
      Promise.resolve({
        status: "error",
        error: {
          kind: "ImportFailed",
          message: "x",
          details: { reason: "notetypeKindMergeConflict" },
        },
      });
    renderThemed(
      <ImportFlow initialPath="/x/a.apkg" api={withApi({ importApkg })} files={fakeFiles()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-error-kind", "ImportFailed");
    expect(alert).toHaveTextContent("can’t be merged");
    expect(alert).toHaveTextContent("Turn off “Merge note types”");
  });

  it("warns before replacing the collection with a .colpkg", async () => {
    renderThemed(<ImportFlow initialPath="/x/all.colpkg" files={fakeFiles()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Replace your whole collection?");
    await userEvent.click(screen.getByRole("button", { name: "Replace Collection" }));
    expect(await screen.findByText("Collection replaced")).toBeInTheDocument();
  });

  describe("CSV", () => {
    it("shows the mapping and preview, and sends edited metadata", async () => {
      const importCsv = vi.fn(commands.importCsv);
      renderThemed(
        <ImportFlow initialPath="/x/words.csv" api={withApi({ importCsv })} files={fakeFiles()} />,
      );
      const preview = await screen.findByRole("table", { name: "Preview" });
      expect(within(preview).getByText("el gato")).toBeInTheDocument();
      expect(screen.getByText("Field mapping")).toBeInTheDocument();
      await userEvent.type(screen.getByRole("textbox", { name: "Tags for all notes" }), "vocab ");
      await userEvent.click(screen.getByRole("button", { name: "Import" }));
      await screen.findByText("Import complete");
      expect(importCsv).toHaveBeenCalledWith(
        "/x/words.csv",
        expect.objectContaining({ globalTags: ["vocab"], fieldColumns: [0, 1], tagsColumn: 2 }),
        expect.any(Number),
      );
    });

    it("blocks the import until the first field is mapped", async () => {
      const importCsvMetadata: TransferApi["importCsvMetadata"] = async (...args) => {
        const r = await commands.importCsvMetadata(...args);
        return r.status === "ok" ? { ...r, data: { ...r.data, fieldColumns: [null, 1] } } : r;
      };
      renderThemed(
        <ImportFlow
          initialPath="/x/words.csv"
          api={withApi({ importCsvMetadata })}
          files={fakeFiles()}
        />,
      );
      expect(await screen.findByText(/Map a column to the first field/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    });

    it("shows a retryable error when the file can't be read", async () => {
      let calls = 0;
      const importCsvMetadata: TransferApi["importCsvMetadata"] = (...args) => {
        calls++;
        return calls === 1
          ? Promise.resolve({ status: "error", error: { kind: "Io", message: "x" } })
          : commands.importCsvMetadata(...args);
      };
      renderThemed(
        <ImportFlow
          initialPath="/x/words.csv"
          api={withApi({ importCsvMetadata })}
          files={fakeFiles()}
        />,
      );
      await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
      expect(await screen.findByRole("table", { name: "Preview" })).toBeInTheDocument();
    });
  });
});

describe("Export", () => {
  it("exports selected notes from the Browser as .apkg and reveals the file", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    const files = fakeFiles(null, "/out/Selected 3 notes.apkg");
    renderThemed(
      <ExportFlow
        target={{ kind: "notes", noteIds: [1, 2, 3] }}
        api={withApi({ exportApkg })}
        files={files}
      />,
    );
    expect(screen.getByRole("radio", { name: "Selected 3 notes" })).toBeChecked();
    // A collection package can't hold a subset.
    expect(screen.queryByRole("radio", { name: /Collection package/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Support older versions" }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(files.pickSave).toHaveBeenCalledWith("Export to", "Selected 3 notes.apkg", "apkg");
    expect(await screen.findByText("Export complete")).toBeInTheDocument();
    const scope: ExportScope = { notes: [1, 2, 3] };
    expect(exportApkg).toHaveBeenCalledWith(
      "/out/Selected 3 notes.apkg",
      expect.objectContaining({ scope, legacy: true }),
      expect.any(Number),
    );
    await userEvent.click(screen.getByRole("button", { name: "Show in Folder" }));
    expect(files.reveal).toHaveBeenCalledWith("/out/Selected 3 notes.apkg");
  });

  it("offers .colpkg for the whole collection, and text export with its own options", async () => {
    const exportNoteCsv = vi.fn(commands.exportNoteCsv);
    const files = fakeFiles(null, "/out/Spanish.txt");
    renderThemed(
      <ExportFlow
        target={{ kind: "deck", deckId: 5, name: "Spanish::Verbs" }}
        api={withApi({ exportNoteCsv })}
        files={files}
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: "All decks" }));
    expect(screen.getByRole("radio", { name: /Collection package/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /Deck “Spanish::Verbs”/ }));
    await userEvent.click(screen.getByRole("radio", { name: /Notes in plain text/ }));
    await userEvent.click(screen.getByRole("switch", { name: "Include tags" }));
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(files.pickSave).toHaveBeenCalledWith("Export to", "Spanish - Verbs.txt", "txt");
    await screen.findByText("Export complete");
    // CCR-17: text export now carries a job id for progress and cancel.
    expect(exportNoteCsv).toHaveBeenCalledWith(
      "/out/Spanish.txt",
      expect.objectContaining({ scope: { deck: 5 }, withTags: false }),
      expect.any(Number),
    );
  });

  it("ExportSheet with deckId offers that deck, selected", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    const files = fakeFiles(null, "/out/Japanese.apkg");
    renderThemed(
      <ExportSheet
        open={true}
        onOpenChange={() => undefined}
        deckId={1001}
        api={withApi({ exportApkg })}
        files={files}
      />,
    );
    expect(await screen.findByRole("radio", { name: "Deck “Japanese”" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(files.pickSave).toHaveBeenCalledWith("Export to", "Japanese.apkg", "apkg");
    await screen.findByText("Export complete");
    expect(exportApkg).toHaveBeenCalledWith(
      "/out/Japanese.apkg",
      expect.objectContaining({ scope: { deck: 1001 } }),
      expect.any(Number),
    );
  });

  it("shows “Loading deck…” only when the deck read takes over 150 ms (r1)", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const decksGet = vi.fn<typeof commands.decksGet>(() => new Promise(() => undefined));
      renderThemed(
        <ExportSheet
          open={true}
          onOpenChange={() => undefined}
          deckId={1001}
          api={withApi({ decksGet })}
          files={fakeFiles()}
        />,
      );
      const bar = () => screen.queryByRole("progressbar", { name: "Loading deck…" });
      act(() => {
        vi.advanceTimersByTime(140);
      });
      expect(bar()).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(20);
      });
      expect(bar()).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("deckId whose read fails → collection scope, no crash", async () => {
    const decksGet = vi.fn<typeof commands.decksGet>(() =>
      Promise.resolve({ status: "error", error: { kind: "Db", message: "test" } }),
    );
    renderThemed(
      <ExportSheet
        open={true}
        onOpenChange={() => undefined}
        deckId={1001}
        api={withApi({ decksGet })}
        files={fakeFiles(null, null)}
      />,
    );
    expect(await screen.findByRole("button", { name: "Export…" })).toBeInTheDocument();
    expect(decksGet).toHaveBeenCalledWith(1001);
    expect(screen.queryByRole("radio", { name: /Deck “/ })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Collection package/ })).toBeInTheDocument();
  });

  it("does nothing when the save dialog is cancelled", async () => {
    const exportApkg = vi.fn(commands.exportApkg);
    renderThemed(<ExportFlow api={withApi({ exportApkg })} files={fakeFiles(null, null)} />);
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    await waitFor(() => {
      expect(exportApkg).not.toHaveBeenCalled();
    });
    expect(screen.getByRole("button", { name: "Export…" })).toBeInTheDocument();
  });

  it("shows an error when writing fails", async () => {
    renderThemed(<ExportFlow files={fakeFiles(null, "/out/broken.apkg")} />);
    await userEvent.click(screen.getByRole("button", { name: "Export…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be written");
  });
});
