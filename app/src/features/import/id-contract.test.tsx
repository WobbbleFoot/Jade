/**
 * RESTORE-TELLS: the import sheet names the object whose id is out of range (A-Q6). The fixture is
 * written and checked by core's test `a_q6_the_import_sheet_reads_the_details_core_sends`
 * (import_export/apkg/answers_tests.rs) from real imports.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import fixture from "../../../../crates/testkit/fixtures/id_out_of_range.json";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { FileBridge, TransferApi } from "./api";
import { ImportFlow } from "./ImportSheet";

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

const NAMES: Record<keyof typeof fixture, string> = {
  note: "a note",
  card: "a card",
  deck: "a deck",
  deckInText: "a deck",
  notetype: "a note type",
  notetypeInText: "a note type",
  deckConfig: "an options preset",
  revlog: "a review",
};

it.each(Object.entries(NAMES))("%s: the sheet says %s", async (kind, name) => {
  const details = fixture[kind as keyof typeof fixture];
  const error = { kind: "ImportFailed" as const, message: "x", details };
  const importApkg: TransferApi["importApkg"] = () => Promise.resolve({ status: "error", error });
  const api: TransferApi = { ...commands, importApkg };
  renderThemed(<ImportFlow initialPath="/x/a.apkg" api={api} files={files} />);
  await userEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    `The file contains ${name} with an id too large to import safely.`,
  );
});

it("the mock sends what core sends", async () => {
  const answer = await commands.importApkg("/x/bigid.apkg", {} as never, 1);
  expect(answer).toMatchObject({ status: "error", error: { details: fixture.note } });
});
