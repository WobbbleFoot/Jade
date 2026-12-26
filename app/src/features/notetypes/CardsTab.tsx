/**
 * Cards tab (DESIGN_SYSTEM §5.7): card types list, Front / Back / Styling in CodeMirror with
 * `{{` field autocomplete and lint banner, deck override, browser appearance, and a live preview
 * inside the sandboxed CardFrame (ADR-0006) with a light/dark toggle and sample/real note.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import { useFrameChords } from "../../app-frame/useFrameChords";
import { CardFrame } from "../../card-frame/CardFrame";
import { openPreviewLink } from "../../card-frame/open-link";
import { Button } from "../../design/primitives/Button";
import { Disclosure } from "../../design/primitives/Disclosure";
import { FormField } from "../../design/primitives/Field";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Select } from "../../design/primitives/Select";
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import { TextField } from "../../design/primitives/TextField";
import { TILE } from "../../design/primitives/Tile";
import {
  type CardTemplateConfig,
  type CardTypeIssues,
  type Deck,
  type Note,
  type Notetype,
  type RenderedCard,
  SPECIAL_FIELDS,
} from "../../ipc/bindings";
import { useAsync } from "../maintenance/api";
import type { NotetypesApi } from "./api";
import { ItemList } from "./ItemList";
import { freshFrontField, moveItem, newTemplate, sampleNote, uniqueName } from "./logic";
import { lintMessage, STRINGS } from "./strings";
import type { CheckName } from "./useDraftCheck";

const TemplateCodeEditor = lazy(() => import("./TemplateCodeEditor"));
const S = STRINGS.cards;
type Part = "front" | "back" | "styling";

export function CardsTab({
  api,
  saved,
  draft,
  onChange,
  checkName,
  templateIssues,
}: {
  api: NotetypesApi;
  saved: Notetype;
  draft: Notetype;
  onChange: (next: Notetype) => void;
  checkName: CheckName;
  /** Core's lint of the draft (`NotetypeDraftCheck.templateIssues`, index-aligned with it). */
  templateIssues: readonly CardTypeIssues[];
}) {
  const [selected, setSelected] = useState(0);
  const [part, setPart] = useState<Part>("front");
  const cloze = draft.config.kind === "cloze";
  // The reference renderer draws every cloze card with the first template (tools/parity, rslib/src/notetype/render.rs:60-63);
  // extras an imported cloze type carries are kept on save (core `with_stored_cloze_extras`)
  // but never listed, edited or previewed.
  const shown = cloze ? draft.templates.slice(0, 1) : draft.templates;
  const sel = Math.min(selected, shown.length - 1);
  const template = shown[sel];
  const names = shown.map((t) => t.name);
  const fieldNames = draft.fields.map((f) => f.name);
  const [decks] = useAsync(() => api.decksGetAll(), true);

  const setConfig = (patch: Partial<CardTemplateConfig>) => {
    onChange({
      ...draft,
      templates: draft.templates.map((t, i) =>
        i === sel ? { ...t, config: { ...t.config, ...patch } } : t,
      ),
    });
  };

  if (!template) return null;
  const source =
    part === "front"
      ? template.config.qFormat
      : part === "back"
        ? template.config.aFormat
        : draft.config.css;
  const issues = part === "styling" ? [] : (templateIssues[sel]?.[part] ?? []);
  const messages = issues.flatMap((issue) => {
    const text = lintMessage(issue, names);
    return text === null ? [] : [{ key: JSON.stringify(issue), text }];
  });
  const partLabel = part === "front" ? S.front : part === "back" ? S.back : S.styling;
  const deckOptions = [
    { value: "none", label: S.deckOverrideNone },
    ...(decks.state === "ok" ? decks.data : ([] as Deck[])).map((d) => ({
      value: String(d.id),
      label: d.name,
    })),
  ];

  return (
    <div
      data-screen-scroller="cards"
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-5 @2xl:flex-row @2xl:overflow-hidden"
    >
      <div className="flex min-h-0 w-full shrink-0 flex-col gap-2 @2xl:w-48">
        <ItemList
          label={S.list}
          names={names}
          selected={sel}
          onSelect={setSelected}
          onRename={(idx, name) => {
            onChange({
              ...draft,
              templates: draft.templates.map((t, i) => (i === idx ? { ...t, name } : t)),
            });
          }}
          onMove={(from, to) => {
            onChange({ ...draft, templates: moveItem(draft.templates, from, to) });
            if (from === sel) setSelected(to);
          }}
          onRemove={(idx) => {
            onChange({ ...draft, templates: draft.templates.filter((_, i) => i !== idx) });
          }}
          canRemove={!cloze && draft.templates.length > 1}
          canReorder={!cloze}
          validate={(name, idx) => checkName("templates", idx, name)}
          renameLabel={S.rename}
          moveUpLabel={S.moveUp}
          moveDownLabel={S.moveDown}
          removeLabel={S.remove}
        />
        {cloze ? (
          <p className="text-fine text-label-2">{S.clozeFixed}</p>
        ) : (
          <div>
            <Button
              onClick={() => {
                onChange({
                  ...draft,
                  templates: [
                    ...draft.templates,
                    newTemplate(
                      uniqueName(S.newName, names),
                      freshFrontField(
                        fieldNames,
                        draft.templates.map((t) => t.config.qFormat),
                      ),
                    ),
                  ],
                });
                setSelected(draft.templates.length);
              }}
            >
              {S.add}
            </Button>
          </div>
        )}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto">
        <Tabs
          value={part}
          onValueChange={(v) => {
            setPart(v as Part);
          }}
          className="flex w-full shrink-0 flex-col gap-2"
        >
          <TabList label={S.editorTabs}>
            <Tab value="front">{S.frontTab}</Tab>
            <Tab value="back">{S.backTab}</Tab>
            <Tab value="styling">{S.styling}</Tab>
          </TabList>
          {(["front", "back", "styling"] as const).map((p) => (
            <TabPanel key={p} value={p} className="flex h-72 w-full flex-col gap-2">
              {p === part && (
                <Suspense fallback={<p className="text-fine text-label-2">{S.loadingEditor}</p>}>
                  <TemplateCodeEditor
                    // Remount per template/part so undo history doesn't leak between them.
                    key={`${sel}-${p}`}
                    label={S.editorLabel(partLabel, template.name)}
                    language={p === "styling" ? "css" : "html"}
                    completionNames={p === "styling" ? [] : [...fieldNames, ...SPECIAL_FIELDS]}
                    value={source}
                    onChange={(v) => {
                      if (p === "front") setConfig({ qFormat: v });
                      else if (p === "back") setConfig({ aFormat: v });
                      else onChange({ ...draft, config: { ...draft.config, css: v } });
                    }}
                  />
                </Suspense>
              )}
            </TabPanel>
          ))}
        </Tabs>
        {messages.length > 0 && (
          <div
            role="status"
            aria-label={S.lintTitle}
            data-tile=""
            className={`${TILE} px-4 py-3 text-ui text-label`}
          >
            <p className="font-semibold text-warning-text">{S.lintTitle}</p>
            <ul className="list-disc ps-5">
              {messages.map((m) => (
                <li key={m.key}>{m.text}</li>
              ))}
            </ul>
          </div>
        )}
        {!cloze && (
          <FormField label={S.deckOverride}>
            <Select
              options={deckOptions}
              value={
                template.config.targetDeckId === null
                  ? "none"
                  : String(template.config.targetDeckId)
              }
              onValueChange={(v) => {
                setConfig({ targetDeckId: v === "none" ? null : Number(v) });
              }}
            />
          </FormField>
        )}
        <Disclosure title={S.browserAppearance}>
          <div className="flex flex-col gap-3">
            <p className="text-fine text-label-2">{S.browserHint}</p>
            <FormField label={S.browserFront}>
              <TextField
                value={template.config.qFormatBrowser}
                spellCheck={false}
                onValueChange={(qFormatBrowser) => {
                  setConfig({ qFormatBrowser });
                }}
              />
            </FormField>
            <FormField label={S.browserBack}>
              <TextField
                value={template.config.aFormatBrowser}
                spellCheck={false}
                onValueChange={(aFormatBrowser) => {
                  setConfig({ aFormatBrowser });
                }}
              />
            </FormField>
          </div>
        </Disclosure>
      </div>

      <Preview
        api={api}
        notetype={saved}
        templateIdx={cloze ? 0 : Math.min(sel, saved.templates.length - 1)}
        stale={
          JSON.stringify(saved.templates) !== JSON.stringify(draft.templates) ||
          saved.config.css !== draft.config.css
        }
      />
    </div>
  );
}

/** Finds a note of this type for the "Real note" preview (null when there's none). */
async function findRealNote(api: NotetypesApi, nt: Notetype): Promise<Note | null> {
  const r = await api.browserSearch(`mid:${nt.id}`, "notes", "sortField", false);
  if (r.status !== "ok") return null;
  for (const id of r.data.slice(0, 20)) {
    const n = await api.notesGet(id);
    if (n.status === "ok" && n.data?.notetypeId === nt.id) return n.data;
  }
  return null;
}

function Preview({
  api,
  notetype,
  templateIdx,
  stale,
}: {
  api: NotetypesApi;
  notetype: Notetype;
  templateIdx: number;
  stale: boolean;
}) {
  const [side, setSide] = useState<"question" | "answer">("question");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const onKey = useFrameChords();
  const [source, setSource] = useState<"sample" | "real">("sample");
  const [card, setCard] = useState<RenderedCard | null | "error">(null);

  useEffect(() => {
    const run = { live: true };
    void (async () => {
      const real = source === "real" ? await findRealNote(api, notetype) : null;
      const note = real ?? sampleNote(notetype);
      const r = await api.renderNotePreview(note, templateIdx, {
        browser: false,
        partial: false,
        fillEmpty: true,
      });
      if (run.live) setCard(r.status === "ok" ? r.data : "error");
    })();
    return () => {
      run.live = false;
    };
  }, [api, notetype, templateIdx, source]);

  return (
    <aside aria-label={S.preview} className="flex min-h-0 w-72 shrink-0 flex-col gap-2">
      <h3 className="text-reading font-semibold text-label">{S.preview}</h3>
      <SegmentedControl
        aria-label={S.previewSide}
        size="sm"
        fullWidth
        value={side}
        onValueChange={setSide}
        options={[
          { value: "question", label: S.previewFront },
          { value: "answer", label: S.previewBack },
        ]}
      />
      <div className="flex gap-2">
        <SegmentedControl
          aria-label={S.previewTheme}
          size="sm"
          value={theme}
          onValueChange={setTheme}
          options={[
            { value: "light", label: S.light },
            { value: "dark", label: S.dark },
          ]}
        />
        <SegmentedControl
          aria-label={S.previewNote}
          size="sm"
          value={source}
          onValueChange={setSource}
          options={[
            { value: "sample", label: S.sample },
            { value: "real", label: S.real },
          ]}
        />
      </div>
      {stale && <p className="text-fine text-label-2">{S.previewSaved}</p>}
      <div data-tile="" className={`min-h-48 flex-1 overflow-auto ${TILE}`}>
        {card === "error" && (
          <p role="alert" className="p-3 text-ui text-danger-text">
            {S.previewError}
          </p>
        )}
        {card && card !== "error" && (
          <CardFrame
            card={card}
            side={side}
            theme={theme}
            platform="linux"
            autoplay={false}
            title={S.preview}
            onKey={onKey}
            onLinkOpen={openPreviewLink}
          />
        )}
      </div>
    </aside>
  );
}
