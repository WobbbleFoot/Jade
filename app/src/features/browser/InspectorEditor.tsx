/**
 * The Browser inspector's editor (BROWSE-EDIT, A-V1-GAPS): the active row's note in the shared
 * `NoteEditor`, on the reference editor's model (ts/routes/editor/NoteEditor.svelte:400-452):
 * one editor, one `saveNow()`, and every mutation waits for it. A change saves 600 ms after the
 * last keystroke and at once on blur; each save is one `notes_update` (one "Update Note" undo
 * step) and an unchanged note is never written. The editor reloads its note only after an op in
 * this window (`revision`) or when another window changes it (`op_changes`; the note's watch opts
 * out of this window's own, so its own saves never reload it); a waiting edit is saved first. A
 * change made elsewhere that left this note as it was doesn't touch the form: the caret and the
 * text being typed stay (`reloadIfChanged`). Core puts each save on top of the note as it is by
 * then (NOTE-BASE), so a save never undoes a change this window hasn't heard of yet.
 */
import { QueryClientContext, QueryObserver } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { toast } from "../../design/primitives/toast-store";
import type { AppError, BrowserMode, Note, NoteId, Notetype } from "../../ipc/bindings";
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { CommandError, queryKey } from "../../ipc/queries";
import { EDIT_STRINGS } from "../editor/edit-strings";
import type { Editor } from "@tiptap/core";
import { getFieldHtml, parseFieldHtml } from "../editor/engine";
import { NoteEditor } from "../editor/NoteEditor";
import { isOcclusionNotetype } from "../editor/occlusion/host";
import { hasLongTag, withTypedTags } from "../editor/tags";
import { type Autosave, type SaveNowResult, useAutosave } from "../editor/useAutosave";
import { type Result, useAsync } from "../maintenance/api";
import { useLeaveGuard } from "../../platform/leave";
import { Loading } from "../maintenance/shared";
import type { BrowserApi } from "./api";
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
  current: Pick<Autosave<Content>, "saveAll" | "discard"> | null;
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

/** Whether core refused a name in what was sent, which here is a tag: too long, or shortened. */
function refusedName(error: AppError): boolean {
  const { details } = error;
  if (typeof details !== "object" || details === null || Array.isArray(details)) return false;
  return details["reason"] === "nameTooLong" || details["reason"] === "nameShortened";
}

/** A tag as core compares it (`normalize_tag_name`, without case). */
const tagKey = (tag: string): string =>
  tag
    .normalize("NFC")
    .split("::")
    .map((level) => level.replace(/^:|:$/g, "") || "blank")
    .join("::")
    .toLowerCase();
/**
 * What says whether two texts are the same note to core, which stores what is sent in its own form:
 * composed letters, and the tags sorted, once each, in the spelling it knows them by.
 */
const stored = (c: Content): string =>
  JSON.stringify([
    c.fields.map((f) => f.normalize("NFC")),
    [...new Set(c.tags.flatMap((t) => t.split(/\s+/).filter(Boolean)).map(tagKey))].sort(),
  ]);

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
 * client (tests, the gallery): nothing. A read that fails calls it with nothing.
 */
function useNoteWatch(api: BrowserApi, loaded: Note, onChange: (now?: Note | null) => void) {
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
    const failures = () => observer.getCurrentQuery().state.errorUpdateCount;
    let failed = failures();
    return observer.subscribe((result) => {
      if (result.status === "error" && failures() !== failed) {
        failed = failures();
        callback.current();
      }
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
}
interface InspectorEditorProps extends EditorProps {
  /** Whether the editor has edits core does not have yet (waiting, saving or failed). */
  onDirty: (dirty: boolean) => void;
  controlRef: EditorControl;
  /** Opens the mask editor; the Browser has it, as it outlives the row shown here. */
  onEditMasks?: ((noteId: NoteId) => void) | undefined;
}

export function InspectorEditor({
  mode,
  id,
  ...props
}: InspectorEditorProps & {
  mode: BrowserMode;
  /** The active row's card or note id. */ id: number;
}) {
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

type Status = "idle" | "pending" | "saving" | "saved" | "failed";

/** What must outlive the form, which is built anew at each reload: one owner for each. */
interface Editing {
  status: Status;
  setStatus: (next: Status | ((now: Status) => Status)) => void;
  /** A save is on its way. `status` still says "failed" while a failed one is tried again. */
  setWriting: (writing: boolean) => void;
  /** The tag being typed: it is one of the tags only once its field is left. */
  tagText: string;
  latestTagText: { readonly current: string };
  typeTag: (text: string) => void;
  /** The question about leaving is up. */
  asking: boolean;
  /** The user stays: whoever wanted to leave is told no. */
  keep: () => void;
}

function NoteLoader({
  noteId,
  onDirty,
  controlRef,
  onEditMasks,
  ...props
}: InspectorEditorProps & { noteId: NoteId }) {
  const [loaded, run, setLoaded] = useAsync(() => load(props.api, noteId), true);
  /** Bumped when a reload lands: the form starts again from the note as core has it. */
  const [version, setVersion] = useState(0);
  /** The latest reload (an older one that lands later is ignored), and whether one was forced. */
  const reloads = useRef({ at: 0, forced: false });
  const [status, setStatus] = useState<Status>("idle");
  const [writing, setWriting] = useState(false);
  const [tagText, setTagText] = useState("");
  const latestTagText = useRef("");
  const typeTag = (text: string) => {
    latestTagText.current = text;
    setTagText(text);
  };

  const form = useRef<FormControl | null>(null);
  /** How many `saveAll`s are under way: whoever wants to leave is not asked before they end. */
  const [leavers, setLeavers] = useState(0);
  const [saveAll] = useState(() => async (): Promise<SaveNowResult> => {
    setLeavers((n) => n + 1);
    try {
      // During a reload nothing can be saved: what is typed (a tag) goes to the form it ends with.
      while (form.current?.reloading()) await form.current.reloading();
      const r = (await form.current?.saveAll()) ?? "none";
      // A tag that is too long stays in its field: whoever wants to leave is told so.
      return hasLongTag(latestTagText.current) ? "failed" : r;
    } finally {
      setLeavers((n) => n - 1);
    }
  });

  const editable = loaded.state === "ok";
  const tagDraft = editable && tagText.trim() !== "";
  const pending = editable && (status === "pending" || status === "saving");
  const failed = editable && status === "failed";
  const dirty = pending || failed || tagDraft;
  // Another screen, closing the window and Quit wait for the save, the retry of a failed one too;
  // only one that failed asks, or that takes too long. A half-typed tag is saved with the rest.
  const leave = useLeaveGuard(dirty, {
    busy: pending || writing || leavers > 0,
    saveNow: () => {
      void saveAll();
    },
    onDiscard: () => {
      typeTag("");
      form.current?.forget();
    },
  });

  const host = useRef(onDirty);
  useEffect(() => {
    host.current = onDirty;
  });
  useEffect(() => {
    host.current(dirty);
  }, [dirty]);
  useEffect(
    () => () => {
      host.current(false);
    },
    [],
  );
  useEffect(() => {
    const own = {
      saveAll,
      // Leaving after a failed save: the edit is dropped and the form reads the note again.
      discard: () => form.current?.discard(),
    };
    controlRef.current = own;
    return () => {
      if (controlRef.current === own) controlRef.current = null;
    };
  }, [controlRef, saveAll]);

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
      if (stays) return;
      setStatus("idle");
      if (r.status === "ok") {
        setLoaded({ state: "ok", data: r.data });
        setVersion((v) => v + 1);
      } else {
        // A gone note says so; a dropped edit never stays on screen.
        typeTag("");
        setLoaded({ state: "error", error: r.error });
      }
    });
    return stays;
  };
  /** The mask editor reads and writes the whole note: what is typed here goes to core first. */
  const editMasks = () => {
    void saveAll().then((r) => {
      // No form: the user has left the note meanwhile.
      if (r !== "failed" && form.current) onEditMasks?.(noteId);
    });
  };
  return (
    <>
      {/* Outside the form, which starts again after a mask save: focus comes back to this button. */}
      {isOcclusionNotetype(loaded.data.notetype) && (
        <div className="px-3 pt-3">
          <Button size="sm" onClick={editMasks}>
            {STRINGS.inspector.editMasks}
          </Button>
        </div>
      )}
      <Form
        key={version}
        initial={loaded.data}
        onReload={reload}
        controlRef={form}
        editing={{
          status,
          setStatus,
          setWriting,
          tagText,
          latestTagText,
          typeTag,
          asking: leave.open,
          keep: leave.keep,
        }}
        {...props}
      />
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

/** The form on screen, for the loader around it. */
interface FormControl {
  saveAll: () => Promise<SaveNowResult>;
  /** Resolves when the reload under way has ended; null when there is none. */
  reloading: () => Promise<void> | null;
  /** Drops the edit and reads the note again. */
  discard: () => void;
  /** Forgets what waits to be saved. */
  forget: () => void;
}

function Form({
  api,
  initial,
  revision,
  elsewhere = 0,
  onSaved,
  controlRef,
  editing,
  onReload,
}: EditorProps & {
  initial: Loaded;
  controlRef: { current: FormControl | null };
  editing: Editing;
  onReload: Reload;
}) {
  const { status, setStatus, setWriting, tagText, latestTagText } = editing;
  const [fields, setFields] = useState(initial.note.fields);
  const [tags, setTags] = useState(initial.note.tags);
  /** The latest values, for handlers that run in the same event as a change. */
  const latest = useRef<Content>({ fields, tags });
  /** The note as last read or saved here: core saves what was edited since (NOTE-BASE). */
  const saved = useRef<Content>({ fields: initial.note.fields, tags: initial.note.tags });
  /** Every text of the note that core had from here: a read can be from before the last save. */
  const own = useRef(new Set([stored(initial.note)]));
  /** The last reload could not read the note: the form still shows the text from before it. */
  const behind = useRef(false);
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
  /** The reload under way, from the lock to the fresh form or the unlock. */
  const reloading = useRef<Promise<void> | null>(null);
  const reloadIs = (run: Promise<void>) => {
    reloading.current = run;
    void run.finally(() => {
      if (reloading.current === run) reloading.current = null;
    });
  };
  const typeTag = (text: string) => {
    // The lock takes the focus from the tag field, which would make the text a tag.
    if (!lockedRef.current) editing.typeTag(text);
  };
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
  /** `saveThenReload` below. */
  const reloadRef = useRef<() => void>(() => undefined);
  const host = useRef({ onSaved, onReload });
  useEffect(() => {
    host.current = { onSaved, onReload };
  });

  const save = async (value: Content): Promise<SaveNowResult> => {
    if (gaveUp.current) return "none";
    const sig = signature(value);
    if (sig === signature(saved.current)) {
      if (signature(latest.current) === sig) setStatus((s) => (s === "saved" ? s : "idle"));
      return "none";
    }
    setStatus((s) => (s === "failed" ? s : "saving"));
    setWriting(true);
    sending.current = stored(value);
    const r = await api
      .notesUpdate(
        { ...initial.note, fields: value.fields, tags: value.tags },
        initial.notetype.fields.map((f) => f.name),
        saved.current,
      )
      .catch(() => null);
    setWriting(false);
    sending.current = null;
    // For another collection: the text stays until the form goes (`tellOfLostEdits`).
    const error = r?.status === "error" && !isForAnotherCollection(r.error) ? r.error : null;
    const kind = error?.kind;
    if (
      kind === "NotFound" ||
      kind === "Conflict" ||
      // A refused tag can be taken off again: that edit stays.
      (kind === "InvalidInput" && error && !refusedName(error))
    ) {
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
    saved.current = value;
    own.current.add(stored(value));
    setStatus(signature(latest.current) === sig ? "saved" : "pending");
    host.current.onSaved();
    // Not in the middle of typing, which the reload would lock.
    if (behind.current && signature(latest.current) === sig) reloadRef.current();
    return "saved";
  };
  /** `finishTag` below. */
  const finishTagRef = useRef<() => void>(() => undefined);
  const autosave = useAutosave(save, () => {
    finishTagRef.current();
  });
  /** Drops what is waiting, says so once, and starts the form again from core. */
  const giveUp = () => {
    gaveUp.current = true;
    autosave.discard();
    warnLost();
    setStatus("idle");
    // Whoever wanted to leave stays, to see what became of the edit.
    editing.keep();
    typeTag("");
    lock(true);
    reloadIs(host.current.onReload(true).then(() => undefined));
  };
  useEffect(() => {
    giveUpRef.current = giveUp;
  });

  useEffect(() => {
    const control: FormControl = {
      saveAll: autosave.saveAll,
      reloading: () => reloading.current,
      discard: () => {
        giveUpRef.current();
      },
      forget: autosave.discard,
    };
    controlRef.current = control;
    return () => {
      if (controlRef.current === control) controlRef.current = null;
    };
  }, [controlRef, autosave]);

  const edit = (change: Partial<Content>) => {
    const next = { ...latest.current, ...change };
    if (lockedRef.current) {
      // The tag field lost the focus to the lock: its text stays in it (`typeTag`).
      if (change.tags && latestTagText.current.trim() !== "") return;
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
  /** The tag still being typed becomes one of the note's (reference: saveNow, `$commitTagEdits`). */
  const finishTag = () => {
    const text = latestTagText.current;
    if (text === "" || lockedRef.current || hasLongTag(text)) return;
    typeTag("");
    const next = withTypedTags(latest.current.tags, text);
    if (next.length !== latest.current.tags.length) edit({ tags: next });
  };
  useEffect(() => {
    finishTagRef.current = finishTag;
  });

  /**
   * After an op or another window's change: what is waiting is saved first (never lost), then the
   * note is read again; the form is read-only from here until the fresh one commits. A tag still
   * being typed is no edit yet: it goes along to the fresh form.
   */
  const saveThenReload = () => {
    if (gaveUp.current) return;
    behind.current = false;
    lock(true);
    reloadIs(
      autosave.saveNow().then(async (r) => {
        if (gaveUp.current) return;
        // Failed: the alert keeps the edit, and the form stays as it is.
        const stays = r === "failed" || (await host.current.onReload(false));
        behind.current = stays;
        if (stays && mounted.current) lock(false);
      }),
    );
  };
  useEffect(() => {
    reloadRef.current = saveThenReload;
  });
  /**
   * Whether this note or its note type was changed elsewhere, or can't be read. `read` is what the
   * watch has just read.
   */
  const changedElsewhere = async (read?: Note | null): Promise<boolean> => {
    const text = read ? stored(read) : null;
    // Ours from before the last save: that read was too early.
    const early = text !== null && text !== stored(saved.current) && own.current.has(text);
    let note = early ? undefined : read;
    for (;;) {
      const before = saved.current;
      if (note === undefined) {
        const r = await api.notesGet(initial.note.id).catch(() => null);
        if (r?.status !== "ok") return true;
        note = r.data;
      }
      if (note === null) return true;
      const has = stored(note);
      if (has === stored(saved.current) || has === sending.current) {
        if (note.notetypeId !== initial.notetype.id) return true;
        const nt = await api.notetypesGet(initial.notetype.id).catch(() => null);
        return nt?.status !== "ok" || JSON.stringify(nt.data) !== JSON.stringify(initial.notetype);
      }
      // An own save landed while this was read: read it again. Else it is someone else's text.
      if (saved.current === before) return true;
      note = undefined;
    }
  };
  /** After a change made elsewhere: most don't concern this note, and then nothing happens. */
  const reloadIfChanged = (read?: Note | null) => {
    if (gaveUp.current) return;
    void changedElsewhere(read).then((changed) => {
      if (changed && mounted.current) reloadRef.current();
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
          // Not as focus goes to the question about a failed save: trying again would close it. Nor
          // as the lock takes it: the reload saves what is waiting itself.
          if (!editing.asking && !lockedRef.current) void autosave.saveNow();
        }}
      >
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
          tagText={tagText}
          onTagTextChange={typeTag}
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
    </>
  );
}
