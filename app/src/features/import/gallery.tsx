/**
 * Gallery entries for import and export (P11.16). Registration in `dev-gallery/registry.ts` is
 * master-owned: add `...IMPORT_SECTIONS` there. Uses the mock backend; file dialogs are faked.
 * The open-sheet entry is `isolated` (`?section=import-sheet`).
 */
import { useState } from "react";
import { Button } from "../../design/primitives";
import { commands, type ImportLog } from "../../ipc/bindings";
import type { FileBridge, TransferApi } from "./api";
import { ExportFlow, ExportSheet } from "./ExportSheet";
import { ImportFlow, ImportSheet } from "./ImportSheet";
import { STRINGS } from "./strings";
import type { GallerySection } from "../dev-gallery/layout";

const files = (pick: string): FileBridge => ({
  pickImport: () => Promise.resolve(pick),
  // The suggested name: a wrong extension would open the save dialog again, forever.
  pickSave: (_title, name) => Promise.resolve(`/Users/me/Exports/${name}`),
  reveal: () => Promise.resolve(),
});

const many = (n: number, prefix: string) =>
  Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    preview: `${prefix} ${i + 1} — a rather long first field that keeps going to test truncation`,
  }));
const hugeLog: ImportLog = {
  new: many(18_000, "Added"),
  updated: many(1_200, "Updated"),
  duplicate: many(340, "Duplicate"),
  conflicting: many(12, "Older"),
  firstFieldMatch: [],
  missingNotetype: many(3, "Missing type"),
  missingDeck: [],
  emptyFirstField: [{ id: 99, preview: "" }],
  foundNotes: 19_556,
  fixedValues: 0,
  droppedOther: 0,
  backupPath: "/backups/backup-2026-11-18.colpkg",
};
const worstCase: TransferApi = {
  ...commands,
  importApkg: () =>
    Promise.resolve({
      status: "ok",
      data: { output: hugeLog, changes: {} as never, op: "import", undoStep: null },
    }),
};
/**
 * Every command fails (the error story), except `jobsNewId`: the job gets an id, so the story
 * shows the job command's own error. Exported for its test.
 */
export const failing: TransferApi = new Proxy<TransferApi>(commands, {
  get: (_, name) =>
    name === "jobsNewId"
      ? () => Promise.resolve({ status: "ok", data: 1 << 20 })
      : () =>
          Promise.resolve({ status: "error", error: { kind: "ImportFailed", message: "gallery" } }),
});

const frame = (node: React.ReactNode) => (
  <div className="flex w-full max-w-2xl flex-col rounded-lg border border-separator bg-elevated p-5">
    {node}
  </div>
);

function SheetDemo() {
  const [importOpen, setImportOpen] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  return (
    <div className="flex gap-2">
      <Button
        onClick={() => {
          setImportOpen(true);
        }}
      >
        {STRINGS.import.title}
      </Button>
      <Button
        onClick={() => {
          setExportOpen(true);
        }}
      >
        {STRINGS.export.title}
      </Button>
      <ImportSheet open={importOpen} onOpenChange={setImportOpen} files={files("/a/words.csv")} />
      <ExportSheet
        open={exportOpen}
        onOpenChange={setExportOpen}
        target={{ kind: "notes", noteIds: [1, 2, 3] }}
        files={files("")}
      />
    </div>
  );
}

export const IMPORT_SECTIONS: GallerySection[] = [
  {
    id: "import-pick",
    title: "Import — choose a file",
    group: "Frame",
    covers: [],
    render: () => frame(<ImportFlow files={files("/Users/me/Downloads/Spanish Verbs.apkg")} />),
  },
  {
    id: "import-apkg",
    title: "Import — deck package options",
    group: "Frame",
    covers: [],
    render: () => frame(<ImportFlow initialPath="/a/legacy Spanish.apkg" files={files("")} />),
  },
  {
    id: "import-csv",
    title: "Import — text file mapping",
    group: "Frame",
    covers: [],
    render: () => frame(<ImportFlow initialPath="/a/words.csv" files={files("")} />),
  },
  {
    id: "import-colpkg",
    title: "Import — replace collection",
    group: "Frame",
    covers: [],
    render: () => frame(<ImportFlow initialPath="/a/backup.colpkg" files={files("")} />),
  },
  {
    id: "import-worst",
    title: "Import — huge result (press Import)",
    group: "Frame",
    covers: [],
    render: () =>
      frame(<ImportFlow initialPath="/a/huge.apkg" api={worstCase} files={files("")} />),
  },
  {
    id: "import-error",
    title: "Import — errors",
    group: "Frame",
    covers: [],
    render: () => frame(<ImportFlow initialPath="/a/words.csv" api={failing} files={files("")} />),
  },
  {
    id: "export-notes",
    title: "Export — selected notes",
    group: "Frame",
    covers: [],
    render: () =>
      frame(<ExportFlow target={{ kind: "notes", noteIds: [1, 2, 3] }} files={files("")} />),
  },
  {
    id: "export-collection",
    title: "Export — whole collection",
    group: "Frame",
    covers: [],
    render: () => frame(<ExportFlow files={files("")} />),
  },
  {
    id: "import-sheet",
    title: "Import and export sheets",
    group: "Frame",
    covers: [],
    isolated: true,
    render: () => <SheetDemo />,
  },
];
