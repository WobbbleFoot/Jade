/**
 * The Browser inspector's editor (BROWSE-EDIT, A-V1-GAPS): the active row's note in the shared
 * `NoteEditor`, on the reference editor's model (ts/routes/editor/NoteEditor.svelte:400-452):
 * one editor, one `saveNow()`, and every mutation waits for it. A change saves 600 ms after the
 * last keystroke and at once on blur; each save is one `notes_update` (one "Update Note" undo
 * step) and an unchanged note is never written. The editor reloads its note only after an op in
 * this window (`revision`) or when another window changes it (`op_changes`; the note's watch opts
 * out of this window's own, so its own saves never reload it); a waiting edit is saved first. A
 * change made elsewhere that left this note as it was doesn't touch the form: the caret, the text
 * being typed and a half-typed tag stay (`reloadIfChanged`).
 */
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { toast } from "../../design/primitives/toast-store";
import type { BrowserMode, Note, NoteId, Notetype } from "../../ipc/bindings";
import { CommandError, queryKey } from "../../ipc/queries";
import { EDIT_STRINGS } from "../editor/edit-strings";
import type { Editor } from "@tiptap/core";
import { getFieldHtml, parseFieldHtml } from "../editor/engine";
import { NoteEditor } from "../editor/NoteEditor";
import { isOcclusionNotetype } from "../editor/occlusion/host";
import { type Autosave, type SaveNowResult, useAutosave } from "../editor/useAutosave";
import { type Result, useAsync } from "../maintenance/api";
import { commitField, useLeaveGuard } from "../../platform/leave";
import { Loading } from "../maintenance/shared";
import type { BrowserApi } from "./api";
import { MasksSheet } from "./MasksSheet";
import { selectionIds } from "./bulk";
import { STRINGS } from "./strings";

interface Loaded {
  note: Note;
  notetype: Notetype;
  tags: string[];
}
interface Content {
  fields: string[];
  tags: string[];
}

/** The open editor's autosave, for the inspector to wait on before it leaves the note. */
export interface EditorControl {
  current: Pick<Autosave<Content>, "saveNow" | "discard"> | null;
}

/** One toast for "an edit was given up" (a second one replaces it). */
export function warnLost(): void {
  toast.show({
    id: "browser-inspector-save-lost",
    title: STRINGS.inspector.saveFailedPrevious,
    kind: "error",
  });
}

/**
 * Reads the note again and starts the form from it (data and remount in one commit). `forced`:
 * the edit was given up, so a failed read shows the error state; otherwise a read that fails for
 * a reason other than NotFound keeps the form. Resolves true only then (the form stays and may
 * unlock); a superseded read resolves false, as the newer one decides.
 */
type Reload = (forced: boolean) => Promise<boolean>;

/** What a save compares: the fields and tags (nothing else is edited here). */
const signature = (c: Content) => JSON.stringify([c.fields, c.tags]);

async function load(api: BrowserApi, id: NoteId, tries = 3): Promise<Result<Loaded>> {
  const note = await api.notesGet(id);
  if (note.status === "error") return note;
  if (!note.data) return { status: "error", error: { kind: "NotFound", message: "note" } };
  const [nt, tags] = await Promise.all([api.notetypesGet(note.data.notetypeId), api.tagsAll()]);
  if (nt.status === "error") return nt;
  if (!nt.data) return { status: "error", error: { kind: "NotFound", message: "note type" } };
  // A field reorder between the two reads rewrites the note: read it again, so the fields shown
  // match the layout read. A save against a stale layout is refused anyway (Conflict below).
  const again = await api.notesGet(id);
  if (JSON.stringify(again) !== JSON.stringify(note)) {
    if (tries > 1) return load(api, id, tries - 1);
    return { status: "error", error: { kind: "Conflict", message: "note changed while loading" } };
  }
  const names = tags.status === "ok" ? tags.data.map((t) => t.name) : [];
  return { status: "ok", data: { note: note.data, notetype: nt.data, tags: names } };
}

/**
 * The note behind row `id`: the id itself in notes mode, else core's `cid:` search. While a new
 * card's note is looked up nothing is shown, so nothing can be typed into the note being left.
 */
function useNoteOf(api: BrowserApi, mode: BrowserMode, id: number) {
  const [found, setFound] = useState<{ row: number; note: NoteId | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (mode === "notes") return;
    let live = true;
    void selectionIds(api, mode, [id], "notes").then((r) => {
      if (live) setFound({ row: id, note: r.status === "ok" ? (r.data[0] ?? null) : null });
    });
    return () => {
      live = false;
    };
  }, [api, mode, id, attempt]);
  const retry = () => {
    setFound(null);
    setAttempt((n) => n + 1);
  };
  if (mode === "notes") return { noteId: id, failed: false, retry };
  const mine = found?.row === id ? found : null;
  return { noteId: mine?.note ?? null, failed: mine !== null && mine.note === null, retry };
}

/**
 * Calls `onChange` when this window's `["notes", "get", id]` query is fetched again after an
 * invalidation: `op_changes` from another window, or a menu Undo here (`applyChanges`). No query
 * client (tests, the gallery): nothing.
 */
function useNoteWatch(api: BrowserApi, loaded: Note, onChange: (now: Note | null) => void) {
  const id = loaded.id;
  const [seed] = useState(loaded);
  const client = useContext(QueryClientContext);
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });
  useEffect(() => {
    if (!client) return;
    const key = queryKey("notesGet", [id]);
    // The note was just read: it is the cache's value, so subscribing does not read it again.
    client.setQueryData(key, seed);
    const observer = new QueryObserver<Note | null>(client, {
      queryKey: key,
      staleTime: Infinity,
      // Each autosave is one of this window's own ops: it must never reload the form being typed in.
      meta: { ownOps: false },
      queryFn: async () => {
        const r = await api.notesGet(id);
        if (r.status === "error") throw new CommandError(r.error);
        return r.data;
      },
    });
    const updates = () => observer.getCurrentQuery().state.dataUpdateCount;
    let seen = updates();
    return observer.subscribe((result) => {
      if (result.status !== "success" || result.isFetching || updates() === seen) return;
      seen = updates();
      callback.current(result.data);
    });
  }, [client, api, id, seed]);
}

interface EditorProps {
  api: BrowserApi;
  /** Bumped after an op in this window: the note is saved if needed, then read again. */
  revision: number;
  /** Bumped after notes changed in this window outside the Browser (an import, Edit > Undo). */
  elsewhere?: number | undefined;
  /** A save landed (the Browser refreshes its rows). */
  onSaved: () => void;
  /** Whether the editor has edits core does not have yet (waiting, saving or failed). */
  onDirty: (dirty: boolean) => void;
  controlRef: EditorControl;
}

export function InspectorEditor({
  mode,
  id,
  ...props
}: EditorProps & { mode: BrowserMode; /** The active row's card or note id. */ id: number }) {
  const { noteId, failed, retry } = useNoteOf(props.api, mode, id);
  if (failed) {
    return (
      <EmptyState
        size="inline"
        title={STRINGS.inspector.loadFailed}
        action={<Button onClick={retry}>{STRINGS.search.retry}</Button>}
      />
    );
  }
  if (noteId === null) return <Loading label={EDIT_STRINGS.loading} />;
  return <NoteLoader key={noteId} noteId={noteId} {...props} />;
}

function NoteLoader({ noteId, ...props }: EditorProps & { noteId: NoteId }) {
  const [loaded, run, setLoaded] = useAsync(() => load(props.api, noteId), true);
  /** Bumped when a reload lands: the form starts again from the note as core has it. */
  const [version, setVersion] = useState(0);
  /** The latest reload (an older one that lands later is ignored), and whether one was forced. */
  const reloads = useRef({ at: 0, forced: false });
  /** The mask editor is open over the note. */
  const [masks, setMasks] = useState(false);
  if (loaded.state === "error") {
    return (
      <EmptyState
        size="inline"
        title={STRINGS.inspector.loadFailed}
        action={
          <Button
            onClick={() => {
              void run();
            }}
          >
            {STRINGS.search.retry}
          </Button>
        }
      />
    );
  }
  if (loaded.state !== "ok") return <Loading label={EDIT_STRINGS.loading} />;
  const reload: Reload = async (forced) => {
    const mine = reloads.current;
    const at = ++mine.at;
    mine.forced ||= forced;
    const r = await load(props.api, noteId).catch((e: unknown): Result<Loaded> => ({
      status: "error",
      error: { kind: "Internal", message: String(e) },
    }));
    if (at !== mine.at) return false;
    const force = mine.forced;
    mine.forced = false;
    const stays = r.status !== "ok" && !force && r.error.kind !== "NotFound";
    // The data and the fresh form land in one commit: no keystroke can fall in between.
    flushSync(() => {
      if (r.status === "ok") {
        setLoaded({ state: "ok", data: r.data });
        setVersion((v) => v + 1);
        // A gone note says so; a dropped edit never stays on screen. Else the form stays.
      } else if (!stays) setLoaded({ state: "error", error: r.error });
    });
    return stays;
  };
  return (
    <>
      <Form
        key={version}
        initial={loaded.data}
        onReload={reload}
        onEditMasks={() => {
          setMasks(true);
        }}
        {...props}
      />
      {/* Beside the form, which a change elsewhere can start again: drawn masks outlive that. */}
      {masks && (
        <MasksSheet
          api={props.api}
          noteId={noteId}
          onClose={() => {
            setMasks(false);
          }}
          onSaved={() => {
            // The rows on screen; cards a new mask made come with the save's own event.
            props.onSaved();
            void reload(false);
          }}
        />
      )}
    </>
  );
}

type Status = "idle" | "pending" | "saving" | "saved" | "failed";

function Form({
  api,
  initial,
  revision,
  elsewhere = 0,
  onSaved,
  onDirty,
  controlRef,
  onReload,
  onEditMasks,
}: EditorProps & { initial: Loaded; onReload: Reload; onEditMasks: () => void }) {
  const [fields, setFields] = useState(initial.note.fields);
  const [tags, setTags] = useState(initial.note.tags);
  const [status, setStatus] = useState<Status>("idle");
  /** A save is on its way. `status` still says "failed" while a failed one is tried again. */
  const [writing, setWriting] = useState(false);
  const [tagDraft, setTagDraft] = useState(false);
  /** The latest values, for handlers that run in the same event as a change. */
  const latest = useRef<Content>({ fields, tags });
  /** What core has: the note as loaded, then each landed save. */
  const saved = useRef(signature(initial.note));
  /** Every text of the note that core had from here: a read can be from before the last save. */
  const own = useRef(new Set([signature(initial.note)]));
  /** What a save on its way is writing: core may have it before its answer is here. */
  const sending = useRef<string | null>(null);
  /** The edit was given up: a reload that starts the form again is on its way. */
  const gaveUp = useRef(false);
  /** A reload is on its way: the form is read-only (inert) and ignores edits until it lands. */
  const [locked, setLocked] = useState(false);
  const lockedRef = useRef(false);
  /** The form's element: its field engines are reset in place on unlock. */
  const formRef = useRef<HTMLDivElement>(null);
  /** A change was ignored during this lock (it was told once). */
  const ignored = useRef(false);
  const lock = (on: boolean) => {
    // Unlocked without a reload: each field's engine shows what is pending or saved again, in
    // place (dialogs, tag drafts and editors an insert holds survive), before edits count again.
    if (!on) {
      latest.current.fields.forEach((html, i) => {
        const box = formRef.current?.querySelector(
          `[data-field-index="${String(i)}"] .ProseMirror`,
        );
        const engine = (box as (Element & { editor?: Editor }) | null)?.editor;
        // Not an undo step: an undo must never bring the ignored text back.
        if (engine && getFieldHtml(engine) !== html)
          engine
            .chain()
            .setMeta("addToHistory", false)
            .setContent(parseFieldHtml(html), { emitUpdate: false })
            .run();
      });
    }
    lockedRef.current = on;
    ignored.current = false;
    setLocked(on);
  };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** `giveUp` below (a save that can never land calls it). */
  const giveUpRef = useRef<() => void>(() => undefined);
  const host = useRef({ onSaved, onDirty, onReload });
  useEffect(() => {
    host.current = { onSaved, onDirty, onReload };
  });

  const save = async (value: Content): Promise<SaveNowResult> => {
    if (gaveUp.current) return "none";
    const sig = signature(value);
    if (sig === saved.current) {
      if (signature(latest.current) === sig) setStatus((s) => (s === "saved" ? s : "idle"));
      return "none";
    }
    setStatus((s) => (s === "failed" ? s : "saving"));
    setWriting(true);
    sending.current = sig;
    const r = await api
      .notesUpdate(
        { ...initial.note, fields: value.fields, tags: value.tags },
        initial.notetype.fields.map((f) => f.name),
      )
      .catch(() => null);
    setWriting(false);
    sending.current = null;
    const kind = r?.status === "error" ? r.error.kind : null;
    if (kind === "NotFound" || kind === "InvalidInput" || kind === "Conflict") {
      // It can never land (the note is gone, or its note type or field layout changed
      // elsewhere): the edit is given up and the form shows the note as core has it, so
      // nothing stays locked.
      giveUpRef.current();
      return "none";
    }
    if (r?.status !== "ok") {
      setStatus("failed");
      return "failed";
    }
    saved.current = sig;
    own.current.add(sig);
    setStatus(signature(latest.current) === sig ? "saved" : "pending");
    host.current.onSaved();
    return "saved";
  };
  const autosave = useAutosave(save);
  // Another screen, closing the window and Quit wait for the save, the retry of a failed one too;
  // only one that failed asks. A half-typed tag is saved with the rest.
  const leave = useLeaveGuard(status === "failed" || tagDraft, {
    busy: status === "pending" || status === "saving" || writing,
    saveNow: () => {
      commitField();
      void autosave.saveNow();
    },
    onDiscard: autosave.discard,
  });
  /** Drops what is waiting, says so once, and starts the form again from core. */
  const giveUp = () => {
    gaveUp.current = true;
    autosave.discard();
    warnLost();
    setStatus("idle");
    // Whoever wanted to leave stays, to see what became of the edit.
    leave.keep();
    lock(true);
    void host.current.onReload(true);
  };
  useEffect(() => {
    giveUpRef.current = giveUp;
  });

  useEffect(() => {
    const control = {
      saveNow: autosave.saveNow,
      // Leaving after a failed save: the edit is dropped and the form reads the note again.
      discard: () => {
        giveUpRef.current();
      },
    };
    controlRef.current = control;
    return () => {
      if (controlRef.current === control) controlRef.current = null;
    };
  }, [controlRef, autosave]);
  const dirty = status === "pending" || status === "saving" || status === "failed";
  useEffect(() => {
    host.current.onDirty(dirty);
  }, [dirty]);
  useEffect(
    () => () => {
      host.current.onDirty(false);
    },
    [],
  );

  const edit = (change: Partial<Content>) => {
    const next = { ...latest.current, ...change };
    if (lockedRef.current) {
      // Input that still arrives (a media upload, a dialog outside the form) is not saved: say so.
      if (!ignored.current && signature(next) !== signature(latest.current)) {
        ignored.current = true;
        toast.show({
          id: "browser-inspector-reload-ignored",
          title: STRINGS.inspector.reloadIgnored,
          kind: "error",
        });
      }
      return;
    }
    latest.current = next;
    setFields(next.fields);
    setTags(next.tags);
    setStatus((s) => (s === "failed" ? s : "pending"));
    autosave.schedule(next);
  };

  /**
   * After an op or another window's change: what is waiting is saved first (never lost), then the
   * note is read again; the form is read-only from here until the fresh one commits.
   */
  const saveThenReload = () => {
    if (gaveUp.current) return;
    // The fresh form has empty boxes: a half-typed tag joins what is saved first.
    if (tagDraft) commitField();
    lock(true);
    void autosave.saveNow().then(async (r) => {
      if (gaveUp.current) return;
      // Failed: the alert keeps the edit, and the form stays as it is.
      const stays = r === "failed" || (await host.current.onReload(false));
      if (stays && mounted.current) lock(false);
    });
  };
  const reloadRef = useRef(saveThenReload);
  useEffect(() => {
    reloadRef.current = saveThenReload;
  });
  /** Whether core still has this note as the form does, and its note type as it was loaded. */
  const unchanged = async (read?: Note | null): Promise<boolean> => {
    // What the watch has just read; a text of ours from before the last save is read again.
    const text = read ? signature(read) : null;
    const old = text !== null && text !== saved.current && own.current.has(text);
    let known = old ? undefined : read;
    for (;;) {
      const before = saved.current;
      if (known === undefined) {
        const r = await api.notesGet(initial.note.id).catch(() => null);
        known = r?.status === "ok" ? r.data : null;
      }
      const now = known;
      known = undefined;
      if (!now) return false;
      const has = signature(now);
      if (has === saved.current || has === sending.current) {
        if (now.notetypeId !== initial.notetype.id) return false;
        const nt = await api.notetypesGet(initial.notetype.id).catch(() => null);
        return nt?.status === "ok" && JSON.stringify(nt.data) === JSON.stringify(initial.notetype);
      }
      // An own save landed while this was read: read it again. Else it is someone else's text.
      if (saved.current === before) return false;
    }
  };
  /** After a change made elsewhere: most don't concern this note, and then nothing happens. */
  const reloadIfChanged = (read?: Note | null) => {
    if (gaveUp.current) return;
    void unchanged(read).then((same) => {
      if (!same && mounted.current) reloadRef.current();
    });
  };
  /** The mask editor reads and writes the whole note: what is typed here goes to core first. */
  const editMasks = () => {
    if (tagDraft) commitField();
    void autosave.saveNow().then((r) => {
      if (r !== "failed" && !gaveUp.current && mounted.current) onEditMasks();
    });
  };
  useNoteWatch(api, initial.note, reloadIfChanged);
  const [firstElsewhere] = useState(elsewhere);
  const checkRef = useRef(reloadIfChanged);
  useEffect(() => {
    checkRef.current = reloadIfChanged;
  });
  useEffect(() => {
    if (elsewhere !== firstElsewhere) checkRef.current();
  }, [elsewhere, firstElsewhere]);
  const [firstRevision] = useState(revision);
  useEffect(() => {
    if (revision !== firstRevision) reloadRef.current();
  }, [revision, firstRevision]);

  return (
    <>
      {/* Leaving a field (or the tags) saves at once; focusout bubbles from the fields. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        ref={formRef}
        className="flex flex-col gap-3 p-3"
        inert={locked}
        onBlur={() => {
          // Not as focus goes to the question about a failed save: trying again would close it.
          if (!leave.open) void autosave.saveNow();
        }}
      >
        {isOcclusionNotetype(initial.notetype) && (
          <Button size="sm" className="self-start" onClick={editMasks}>
            {STRINGS.inspector.editMasks}
          </Button>
        )}
        <NoteEditor
          fields={initial.notetype.fields.map((f) => ({
            name: f.name,
            description: f.config.description === "" ? undefined : f.config.description,
            plainText: f.config.plainText,
            rtl: f.config.rtl,
            font: f.config.fontName === "" ? undefined : f.config.fontName,
            collapsed: f.config.collapsed,
          }))}
          values={fields}
          onValuesChange={(v) => {
            edit({ fields: v });
          }}
          tags={tags}
          onTagsChange={(t) => {
            edit({ tags: t });
          }}
          onTagDraftChange={setTagDraft}
          allTags={initial.tags}
          mediaApi={api}
        />
        {status === "failed" && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 text-ui text-danger-text"
          >
            <span>{EDIT_STRINGS.saveFailed}</span>
            <Button
              size="sm"
              onClick={() => {
                autosave.schedule(latest.current);
                void autosave.saveNow();
              }}
            >
              {EDIT_STRINGS.retry}
            </Button>
          </div>
        )}
        <p role="status" className="min-h-4 text-fine text-label-2">
          {status === "saving"
            ? EDIT_STRINGS.savingIndicator
            : status === "saved"
              ? STRINGS.inspector.saved
              : ""}
        </p>
      </div>
      <Alert
        open={leave.open}
        onOpenChange={(open) => {
          if (!open) leave.keep();
        }}
        destructive
        title={EDIT_STRINGS.discardTitle}
        message={EDIT_STRINGS.discardBody}
        confirmLabel={EDIT_STRINGS.discard}
        cancelLabel={EDIT_STRINGS.keepEditing}
        onConfirm={leave.discard}
      />
    </>
  );
}
