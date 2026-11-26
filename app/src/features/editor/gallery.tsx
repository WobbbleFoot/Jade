/**
 * Gallery entries for the field editor (P11.06b). Registration in `dev-gallery/registry.ts` is
 * master-owned: add `...EDITOR_SECTIONS` there.
 */
import { type ReactNode, useState } from "react";
import type { GallerySection } from "../dev-gallery/layout";
import { commands } from "../../ipc/bindings";
import { type EditNoteApi, EditNoteSheet } from "./EditNoteSheet";
import { type FieldSpec, NoteEditor } from "./NoteEditor";

const BASIC: FieldSpec[] = [
  { name: "Front", description: "The question" },
  { name: "Back", description: "The answer" },
];

const WORST: FieldSpec[] = [
  { name: "Expression" },
  {
    name: "An exceptionally long field name that a shared deck author thought was a good idea",
  },
  { name: "Reading (plain text)", plainText: true },
  { name: "Arabic", rtl: true },
  { name: "Notes", collapsed: true },
];

const ALL_TAGS = ["lang", "lang::spanish", "lang::spanish::verbs", "leech", "medicine::pharm"];

function Demo({
  fields,
  initial,
  tags,
}: {
  fields: FieldSpec[];
  initial: string[];
  tags: string[];
}) {
  const [values, setValues] = useState(initial);
  const [t, setT] = useState(tags);
  const [sticky, setSticky] = useState(fields.map((_, i) => i === 0));
  return (
    <NoteEditor
      fields={fields}
      values={values}
      onValuesChange={setValues}
      tags={t}
      onTagsChange={setT}
      allTags={ALL_TAGS}
      sticky={sticky}
      onStickyChange={(i, v) => {
        setSticky((s) => s.map((x, j) => (j === i ? v : x)));
      }}
    />
  );
}

const frame = (node: ReactNode) => (
  <div className="flex w-full max-w-2xl overflow-y-auto rounded-lg border border-separator bg-window p-4">
    {node}
  </div>
);

const section = (id: string, title: string, render: () => ReactNode): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render,
});

export const EDITOR_SECTIONS: GallerySection[] = [
  section("note-editor", "Note editor", () =>
    frame(
      <Demo
        fields={BASIC}
        initial={["<b>el perro</b> {{c1::the dog}}", 'the dog<br><img src="dog.jpg">']}
        tags={["lang::spanish"]}
      />,
    ),
  ),
  section("note-editor-worst", "Note editor — worst case", () =>
    frame(
      <Demo
        fields={WORST}
        initial={[
          `<div>${"Long content that wraps across many lines in the field editor. ".repeat(8)}</div>`,
          "\\(e^{i\\pi} + 1 = 0\\) [sound:pronunciation_es_perro.mp3]",
          "<b>plain field shows raw text</b>",
          "مرحبا بالعالم",
          "hidden",
        ]}
        tags={[
          "medicine::pharmacology::antibiotics::beta-lactams",
          "very-long-tag-name-from-shared-deck",
          "leech",
        ]}
      />,
    ),
  ),
  section("note-editor-empty", "Note editor — empty", () =>
    frame(<Demo fields={BASIC} initial={["", ""]} tags={[]} />),
  ),
];

const NOTE = 1_790_000_000_000;
const editApi = (over: Partial<EditNoteApi> = {}): EditNoteApi => ({ ...commands, ...over });
const never = () => new Promise<never>(() => undefined);
const fail = () =>
  Promise.resolve({ status: "error" as const, error: { kind: "Db" as const, message: "gallery" } });

const isolated = (id: string, title: string, api: EditNoteApi): GallerySection => ({
  id,
  title,
  group: "Overlays",
  covers: [],
  isolated: true,
  render: () => <EditNoteSheet noteId={NOTE} api={api} onClose={() => undefined} />,
});

/** In-context editing sheet (P11.08). Register in `dev-gallery/registry.ts` (master-owned). */
export const EDIT_NOTE_SECTIONS: GallerySection[] = [
  isolated("edit-note-sheet", "Edit note sheet", editApi()),
  isolated("edit-note-sheet-loading", "Edit note sheet — loading", editApi({ notesGet: never })),
  isolated("edit-note-sheet-error", "Edit note sheet — error", editApi({ notesGet: fail })),
];
