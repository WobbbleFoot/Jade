/**
 * IMPORT-SAFETY: the column numbers the import sheet shows, edits and sends are core's: 1-based,
 * `null` for nothing. The fixture is written and checked by core's test
 * `csv_columns_are_one_based_and_an_edited_mapping_fills_the_right_field` (import_export/text),
 * which imports each edited metadata below and checks where every column ended up.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import fixture from "../../../../crates/testkit/fixtures/csv_columns.json";
import { renderThemed } from "../../design/testing";
import { commands, type CsvMetadata } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { FileBridge, TransferApi } from "./api";
import { ImportFlow } from "./ImportSheet";

const METADATA = fixture.metadata as CsvMetadata;
const BASIC = 1_700_000_000_001;
const files: FileBridge = {
  pickImport: () => Promise.resolve(null),
  pickSave: () => Promise.resolve(null),
  reveal: () => Promise.resolve(),
};

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

/** The mapping's select for `target` (the options above it also have a Deck and a Note type). */
const mapping = async (target: string) => {
  // Two loads come first (the metadata, then the note type's field names): the default second is
  // too short on a busy machine.
  await screen.findByRole("table", { name: "Preview" });
  const found = await screen.findAllByRole("combobox", { name: target }, { timeout: 4000 });
  return found.at(-1) ?? document.body;
};

describe("CSV columns, against core's own metadata", () => {
  const show = () => {
    const importCsv = vi.fn(commands.importCsv);
    const api: TransferApi = {
      ...commands,
      importCsv,
      importCsvMetadata: () => Promise.resolve({ status: "ok", data: METADATA }),
      notetypesGet: () => commands.notetypesGet(BASIC),
    };
    renderThemed(<ImportFlow initialPath="/x/words.csv" api={api} files={files} />);
    return importCsv;
  };

  it("shows each target's own column", async () => {
    show();
    expect(await mapping("Front")).toHaveTextContent("1: Front");
    expect(await mapping("Back")).toHaveTextContent("2: Back");
    expect(await mapping("Tags")).toHaveTextContent("3: Topic");
  });

  it.each(fixture.edits)("sends column $column for $target", async (edit) => {
    const importCsv = show();
    await userEvent.click(await mapping(edit.target));
    const label = `${edit.column}: ${METADATA.columnLabels[edit.column - 1] ?? ""}`;
    await userEvent.click(await screen.findByRole("option", { name: label }));
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Import complete");
    expect(importCsv).toHaveBeenCalledWith("/x/words.csv", edit.metadata, expect.any(Number));
  });

  it("has a mock backend that counts columns as core does", async () => {
    const r = await commands.importCsvMetadata("/x/words.csv", null, null, null);
    if (r.status === "error") throw new Error(r.error.message);
    const { fieldColumns, tagsColumn } = r.data;
    expect({ fieldColumns, tagsColumn }).toEqual({
      fieldColumns: METADATA.fieldColumns,
      tagsColumn: METADATA.tagsColumn,
    });
  });
});
