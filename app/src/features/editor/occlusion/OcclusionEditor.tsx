/**
 * Image-occlusion canvas editor (P12.03b, DESIGN_SYSTEM §5.11). Tools Select / Rectangle / Ellipse /
 * Polygon / Text, zoom and pan (Space-drag or scroll), grouping (= same cloze ordinal), the
 * hide-all / hide-one mode, undo and redo, paste / drop / choose image.
 *
 * Everything is operable from the keyboard: each mask is a focusable button inside the image
 * group (arrows move, Alt+arrows resize, Space selects, G groups, Shift+G ungroups, Delete
 * removes), the "Add …" buttons create masks without a pointer, and a live region announces
 * changes. Pure geometry lives in `model.ts`.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useCommandBus } from "../../../app-frame/useActionHandlers";
import type { Occlusion } from "../../../ipc/bindings";
import { Button } from "../../../design/primitives/Button";
import { EmptyState } from "../../../design/primitives/EmptyState";
import { SegmentedControl } from "../../../design/primitives/SegmentedControl";
import { TextField } from "../../../design/primitives/TextField";
import {
  boundsOf,
  commit,
  defaultShape,
  group,
  initHistory,
  kindOf,
  moveShape,
  nextId,
  highestHidden,
  nextOrdinal,
  pick,
  polygonFrom,
  redo,
  resizeShape,
  setText,
  shapeFromDrag,
  toItems,
  toOcclusions,
  undo,
  ungroup,
  type History,
  type Item,
  type ShapeKind,
} from "./model";
import { DECLINED, frontModal, isEditableTarget } from "../../../platform/bus";
import { focusIsLost } from "../../study/keys";
import type { ImageProblem } from "./host";
import { OCC_STRINGS as S } from "./strings";

type Tool = "select" | ShapeKind;
type PresentationAttributes = Pick<
  React.SVGAttributes<SVGElement>,
  "fill" | "stroke" | "strokeWidth" | "strokeDasharray" | "vectorEffect" | "pointerEvents"
>;
const TOOLS: ShapeKind[] = ["rect", "ellipse", "polygon", "text"];
const STEP = 0.01;
const BIG_STEP = 0.05;
const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

/** What takes Undo and Redo away from the masks when it is pressed or gets the focus. */
const ELSEWHERE = [
  "button, a, input, textarea, select, label, summary, iframe, [contenteditable]",
  "[tabindex]:not([tabindex='-1'])",
  ...["button", "option", "menuitem", "tab", "treeitem", "row", "gridcell"].map(
    (role) => `[role=${role}]`,
  ),
  "[role=menu], [role=listbox]",
].join(", ");

export interface OcclusionEditorProps {
  /** Image URL; `null` shows the empty state. */
  imageSrc: string | null;
  imageAlt?: string | undefined;
  /** Occlusions at open time (the editor owns its working copy and its undo history). */
  initial: readonly Occlusion[];
  occludeInactive: boolean;
  onOccludeInactiveChange: (value: boolean) => void;
  onChange: (occlusions: Occlusion[]) => void;
  /** A picture was pasted, dropped or chosen. */
  onImage?: ((file: File) => void) | undefined;
  /** Show the "not an image" error. */
  imageError?: ImageProblem | null | undefined;
}

const FILL = "color-mix(in srgb, var(--accent-text) 28%, transparent)";
const FILL_SEL = "color-mix(in srgb, var(--accent-text) 50%, transparent)";

/**
 * The line under an accent outline of `width`: 1 px wider on each side, in the tone opposite to the
 * accent text, so one of the two shows on any picture. Never a pointer target.
 */
const underLine = (width: number) => ({
  fill: "none",
  stroke: "var(--bg-content)",
  strokeWidth: width + 2,
  vectorEffect: "non-scaling-stroke" as const,
  pointerEvents: "none" as const,
});

function ShapeEl({ item, selected }: { item: Item; selected: boolean }) {
  const width = selected ? 3 : 1.5;
  return (
    <>
      <Outline shape={item.shape} {...underLine(width)} />
      <Outline
        shape={item.shape}
        fill={selected ? FILL_SEL : FILL}
        stroke="var(--accent-text)"
        strokeWidth={width}
        strokeDasharray={kindOf(item.shape) === "text" ? "6 4" : undefined}
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
}

function Outline({ shape: s, ...common }: { shape: Item["shape"] } & PresentationAttributes) {
  if ("ellipse" in s) {
    return (
      <ellipse
        cx={(s.ellipse.left ?? 0) + (s.ellipse.rx ?? 0)}
        cy={(s.ellipse.top ?? 0) + (s.ellipse.ry ?? 0)}
        rx={s.ellipse.rx ?? 0}
        ry={s.ellipse.ry ?? 0}
        {...common}
      />
    );
  }
  if ("polygon" in s) {
    return (
      <polygon
        points={s.polygon.points.map(([x, y]) => `${String(x ?? 0)},${String(y ?? 0)}`).join(" ")}
        {...common}
      />
    );
  }
  const b = boundsOf(s);
  return (
    <rect x={b.left} y={b.top} width={b.right - b.left} height={b.bottom - b.top} {...common} />
  );
}

/** The rectangle being dragged. */
function DraftRect({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }) {
  const box = {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    width: Math.abs(x1 - x0),
    height: Math.abs(y1 - y0),
  };
  return (
    <>
      <rect {...box} {...underLine(1)} />
      <rect
        {...box}
        fill="none"
        stroke="var(--accent-text)"
        strokeDasharray="4 3"
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
}

/** The polygon being clicked. */
function DraftPolygon({ points: list }: { points: readonly [number, number][] }) {
  const points = list.map(([x, y]) => `${String(x)},${String(y)}`).join(" ");
  return (
    <>
      <polyline points={points} {...underLine(2)} />
      <polyline
        points={points}
        fill="none"
        stroke="var(--accent-text)"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
}

export function OcclusionEditor(props: OcclusionEditorProps) {
  const {
    imageSrc,
    imageAlt = "",
    initial,
    occludeInactive,
    onOccludeInactiveChange,
    onChange,
    onImage,
    imageError,
  } = props;
  const [history, setHistory] = useState<History>(() => initHistory(toItems(initial)));
  const [taken] = useState(() => highestHidden(initial));
  const [selected, setSelected] = useState<number[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [zoom, setZoom] = useState(1);
  const [status, setStatus] = useState("");
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(
    null,
  );
  const [poly, setPoly] = useState<[number, number][]>([]);
  const svgRef = useRef<SVGSVGElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const spaceDown = useRef(false);
  const drag = useRef<{ x: number; y: number; moved: boolean; base: Item[] } | null>(null);
  const panRef = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  const modeId = useId();
  const items = history.present;
  const rootRef = useRef<HTMLDivElement>(null);
  // The first picture replaces Choose Image…, which had the focus: the canvas takes it (WCAG 2.4.3).
  const hadImage = useRef(imageSrc !== null);
  useEffect(() => {
    if (hadImage.current || imageSrc === null) return;
    hadImage.current = true;
    if (focusIsLost()) svgRef.current?.focus();
  }, [imageSrc]);

  const apply = (next: Item[], message?: string) => {
    setHistory((h) => commit(h, next));
    onChange(toOcclusions(next));
    if (message) setStatus(message);
  };
  const jump = (h: History, message: string) => {
    setHistory(h);
    onChange(toOcclusions(h.present));
    setSelected((sel) => sel.filter((id) => h.present.some((i) => i.id === id)));
    setStatus(message);
  };
  const add = (kind: ShapeKind, shape = defaultShape(kind, S.defaultText)) => {
    const id = nextId(items);
    apply(
      [...items, { id, ordinal: nextOrdinal(items, taken), shape }],
      S.status.added(S.kind[kind]),
    );
    setSelected([id]);
  };
  const remove = () => {
    if (selected.length === 0) return;
    apply(
      items.filter((i) => !selected.includes(i.id)),
      S.status.removed(selected.length),
    );
    setSelected([]);
    svgRef.current?.focus();
  };
  const doGroup = () => {
    apply(group(items, selected), S.status.grouped);
  };
  const doUngroup = () => {
    apply(ungroup(items, selected, taken), S.status.ungrouped);
  };

  // Undo and Redo from the menu, which on Linux and macOS takes the key before this page does
  // (UNDO-ROUTE). They are this editor's from a press or focus in it until one on another control: a
  // clicked button, a removed mask or a press on blank space can leave the focus nowhere, and the
  // collection must not be undone then.
  const bus = useCommandBus();
  const [active, setActive] = useState(false);
  const step = useRef<(which: "undo" | "redo") => void>(() => undefined);
  useEffect(() => {
    step.current = (which) => {
      // A text field's own undo had nothing left; and nothing changes during a save.
      if (isEditableTarget(document.activeElement) || rootRef.current?.closest("[inert]")) return;
      if (which === "undo") jump(undo(history), S.status.undone);
      else jump(redo(history), S.status.redone);
    };
  });
  useEffect(() => {
    const at = ({ target }: Event) => {
      const root = rootRef.current;
      if (!root || !(target instanceof Element)) return;
      if (root.contains(target)) setActive(true);
      // A dialog in front only borrows the focus, and can't always give it back to a mask.
      else if (target.closest("[role=dialog], [role=alertdialog]")?.contains(root) === false)
        return;
      // Blank space, or the sheet or scroller around the editor, is no other place to undo in.
      else if (target.closest(ELSEWHERE)?.contains(root) === false) setActive(false);
    };
    const events = ["focusin", "pointerdown"] as const;
    for (const type of events) document.addEventListener(type, at, true);
    return () => {
      for (const type of events) document.removeEventListener(type, at, true);
    };
  }, []);
  useEffect(() => {
    if (!active) return;
    const offs = (["undo", "redo"] as const).map((which) =>
      // In the Edit Masks sheet too, but not under a dialog in front of the editor.
      bus.register(
        which,
        () => {
          if (frontModal()?.contains(rootRef.current) === false) return DECLINED;
          step.current(which);
        },
        { underSheet: true },
      ),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [active, bus]);

  const point = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return [0, 0];
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    ];
  };

  const select = (id: number, additive: boolean) => {
    const next = additive
      ? selected.includes(id)
        ? selected.filter((s) => s !== id)
        : [...selected, id]
      : [id];
    setSelected(next);
    setStatus(S.status.selected(next.length));
  };

  const finishPolygon = () => {
    if (poly.length >= 3) add("polygon", polygonFrom(poly));
    setPoly([]);
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (spaceDown.current && scrollRef.current) {
      panRef.current = {
        x: e.clientX,
        y: e.clientY,
        sl: scrollRef.current.scrollLeft,
        st: scrollRef.current.scrollTop,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const [x, y] = point(e);
    if (tool === "polygon") {
      setPoly((p) => [...p, [x, y]]);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "select") {
      const hitItem = pick(items, x, y);
      if (!hitItem) {
        setSelected([]);
        return;
      }
      const keep = e.shiftKey || selected.includes(hitItem.id);
      if (!selected.includes(hitItem.id)) select(hitItem.id, e.shiftKey);
      else if (e.shiftKey && keep) select(hitItem.id, true);
      drag.current = { x, y, moved: false, base: items };
    } else {
      setDraft({ x0: x, y0: y, x1: x, y1: y });
    }
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pan = panRef.current;
    if (pan && scrollRef.current) {
      scrollRef.current.scrollLeft = pan.sl - (e.clientX - pan.x);
      scrollRef.current.scrollTop = pan.st - (e.clientY - pan.y);
      return;
    }
    const [x, y] = point(e);
    if (draft) setDraft({ ...draft, x1: x, y1: y });
    const d = drag.current;
    if (d) {
      d.moved = true;
      const moved = d.base.map((i) =>
        selected.includes(i.id) ? { ...i, shape: moveShape(i.shape, x - d.x, y - d.y) } : i,
      );
      setHistory((h) => ({ ...h, present: moved }));
    }
  };
  const onPointerUp = () => {
    panRef.current = null;
    if (draft && tool !== "select" && tool !== "polygon") {
      const big = Math.abs(draft.x1 - draft.x0) > 0.01 || Math.abs(draft.y1 - draft.y0) > 0.01;
      if (big)
        add(tool, shapeFromDrag(tool, draft.x0, draft.y0, draft.x1, draft.y1, S.defaultText));
      setDraft(null);
    }
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      // The live move replaced `present`; record the pre-drag state as one undo step.
      const finalItems = history.present;
      setHistory((h) => ({
        past: [...h.past, d.base].slice(-100),
        present: finalItems,
        future: [],
      }));
      onChange(toOcclusions(finalItems));
    }
  };

  const onShapeKey = (e: React.KeyboardEvent, item: Item) => {
    const mod = e.ctrlKey || e.metaKey;
    const ids = selected.includes(item.id) ? selected : [item.id];
    const step = e.shiftKey ? BIG_STEP : STEP;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const dir = arrows[e.key];
    if (dir && !mod) {
      e.preventDefault();
      const [dx, dy] = dir;
      apply(
        items.map((i) =>
          ids.includes(i.id)
            ? {
                ...i,
                shape: e.altKey
                  ? resizeShape(i.shape, dx * step, dy * step)
                  : moveShape(i.shape, dx * step, dy * step),
              }
            : i,
        ),
      );
      return;
    }
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      select(item.id, e.key === " " || e.shiftKey);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (!selected.includes(item.id)) setSelected([item.id]);
      apply(
        items.filter((i) => !ids.includes(i.id)),
        S.status.removed(ids.length),
      );
      setSelected([]);
      svgRef.current?.focus();
    } else if (e.key.toLowerCase() === "g" && !mod) {
      e.preventDefault();
      if (e.shiftKey) apply(ungroup(items, ids, taken), S.status.ungrouped);
      else apply(group(items, ids), S.status.grouped);
    }
  };

  const onRootKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.target instanceof HTMLInputElement) return;
    if (
      e.key === " " &&
      !(e.target instanceof SVGElement) &&
      !(e.target instanceof HTMLButtonElement)
    )
      spaceDown.current = true;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      jump(
        e.shiftKey ? redo(history) : undo(history),
        e.shiftKey ? S.status.redone : S.status.undone,
      );
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      jump(redo(history), S.status.redone);
    } else if (mod && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      setZoom(ZOOMS.find((z) => z > zoom) ?? zoom);
    } else if (mod && e.key === "-") {
      e.preventDefault();
      setZoom([...ZOOMS].reverse().find((z) => z < zoom) ?? zoom);
    } else if (e.key === "Enter" && tool === "polygon" && poly.length > 0) {
      e.preventDefault();
      finishPolygon();
    } else if (e.key === "Escape" && poly.length > 0) {
      // The polygon goes, not the sheet around it.
      e.preventDefault();
      e.stopPropagation();
      setPoly([]);
    }
  };

  const takeFile = (file: File | undefined) => {
    if (file && onImage) onImage(file);
  };
  const imageFile = (list: DataTransfer | null) =>
    Array.from(list?.files ?? []).find((f) => f.type.startsWith("image/"));

  const single = selected.length === 1 ? items.find((i) => i.id === selected[0]) : undefined;
  const textShape = single && "text" in single.shape ? single : undefined;

  return (
    // Keyboard, paste and drop events bubble up from the interactive children inside.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={rootRef}
      className="flex min-h-0 w-full flex-col gap-3"
      role="group"
      aria-label={S.title}
      onKeyDown={onRootKey}
      onKeyUp={(e) => {
        if (e.key === " ") spaceDown.current = false;
      }}
      onPaste={(e) => {
        const f = imageFile(e.clipboardData);
        if (f) {
          e.preventDefault();
          takeFile(f);
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        const f = imageFile(e.dataTransfer);
        if (f) {
          e.preventDefault();
          takeFile(f);
        }
      }}
    >
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        tabIndex={-1}
        aria-label={S.chooseImage}
        onChange={(e) => {
          takeFile(e.currentTarget.files?.[0]);
          e.currentTarget.value = "";
        }}
      />
      {imageSrc === null ? (
        <div className="flex justify-center py-8">
          <EmptyState
            size="inline"
            title={S.emptyTitle}
            description={imageError ? S.imageProblem[imageError] : S.emptyBody}
            action={
              <Button
                variant="primary"
                onClick={() => {
                  fileRef.current?.click();
                }}
              >
                {S.chooseImage}
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<Tool>
              aria-label={S.tools}
              size="sm"
              value={tool}
              onValueChange={(t) => {
                setTool(t);
                setPoly([]);
              }}
              options={[
                { value: "select", label: S.tool.select },
                ...TOOLS.map((k) => ({ value: k, label: S.tool[k] })),
              ]}
            />
            {TOOLS.map((k) => (
              <Button
                key={k}
                size="sm"
                variant="plain"
                onClick={() => {
                  add(k);
                }}
              >
                {S.add(S.kind[k])}
              </Button>
            ))}
            <span className="mx-1 h-5 w-px bg-separator" aria-hidden="true" />
            <Button
              size="sm"
              variant="plain"
              disabled={history.past.length === 0}
              onClick={() => {
                jump(undo(history), S.status.undone);
              }}
            >
              {S.undo}
            </Button>
            <Button
              size="sm"
              variant="plain"
              disabled={history.future.length === 0}
              onClick={() => {
                jump(redo(history), S.status.redone);
              }}
            >
              {S.redo}
            </Button>
            <Button size="sm" variant="plain" disabled={selected.length < 2} onClick={doGroup}>
              {S.group}
            </Button>
            <Button size="sm" variant="plain" disabled={selected.length === 0} onClick={doUngroup}>
              {S.ungroup}
            </Button>
            <Button size="sm" variant="plain" disabled={selected.length === 0} onClick={remove}>
              {S.remove}
            </Button>
            <span className="mx-1 h-5 w-px bg-separator" aria-hidden="true" />
            <Button
              size="sm"
              variant="plain"
              onClick={() => {
                setZoom([...ZOOMS].reverse().find((z) => z < zoom) ?? zoom);
              }}
            >
              {S.zoomOut}
            </Button>
            <span className="min-w-10 text-center text-ui text-label-2 tabular-nums">
              {S.zoom(Math.round(zoom * 100))}
            </span>
            <Button
              size="sm"
              variant="plain"
              onClick={() => {
                setZoom(ZOOMS.find((z) => z > zoom) ?? zoom);
              }}
            >
              {S.zoomIn}
            </Button>
            <Button
              size="sm"
              variant="plain"
              onClick={() => {
                setZoom(1);
              }}
            >
              {S.zoomFit}
            </Button>
            <Button size="sm" variant="plain" onClick={() => fileRef.current?.click()}>
              {S.replaceImage}
            </Button>
          </div>
          {imageError && (
            <p role="alert" className="text-ui text-danger-text">
              {S.imageProblem[imageError]}
            </p>
          )}
          <div className="flex items-center gap-3">
            <span id={modeId} className="text-ui text-label-2">
              {S.mode}
            </span>
            <SegmentedControl<"all" | "one">
              aria-labelledby={modeId}
              size="sm"
              value={occludeInactive ? "all" : "one"}
              onValueChange={(v) => {
                onOccludeInactiveChange(v === "all");
              }}
              options={[
                { value: "all", label: S.hideAll },
                { value: "one", label: S.hideOne },
              ]}
            />
            <span className="text-fine text-label-2">
              {occludeInactive ? S.modeHint.hideAll : S.modeHint.hideOne}
            </span>
          </div>
          {tool === "polygon" && (
            <div className="flex items-center gap-2 text-fine text-label-2">
              <span>{S.polygonHint}</span>
              <Button size="sm" disabled={poly.length < 3} onClick={finishPolygon}>
                {S.finishPolygon}
              </Button>
            </div>
          )}
          <div className="flex min-h-0 gap-3">
            <div
              ref={scrollRef}
              className="min-h-0 min-w-0 flex-1 overflow-auto rounded-md border border-separator bg-fill-3 p-2"
            >
              <div className="relative mx-auto" style={{ width: `${String(zoom * 100)}%` }}>
                <img
                  src={imageSrc}
                  alt={imageAlt}
                  draggable={false}
                  className="block h-auto w-full select-none"
                />
                <svg
                  ref={svgRef}
                  viewBox="0 0 1 1"
                  preserveAspectRatio="none"
                  role="group"
                  tabIndex={-1}
                  aria-label={S.canvas}
                  aria-describedby={`${modeId}-keys`}
                  className="absolute inset-0 size-full touch-none"
                  style={{ cursor: tool === "select" ? "default" : "crosshair" }}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onDoubleClick={() => {
                    if (tool === "polygon") finishPolygon();
                  }}
                >
                  {items.map((item, i) => {
                    const b = boundsOf(item.shape);
                    return (
                      <g
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={selected.includes(item.id)}
                        aria-label={S.shapeName(
                          S.kind[kindOf(item.shape)],
                          i + 1,
                          item.ordinal,
                          Math.round(b.left * 100),
                          Math.round(b.top * 100),
                        )}
                        onKeyDown={(e) => {
                          onShapeKey(e, item);
                        }}
                      >
                        <ShapeEl item={item} selected={selected.includes(item.id)} />
                      </g>
                    );
                  })}
                  {draft && <DraftRect {...draft} />}
                  {poly.length > 0 && <DraftPolygon points={poly} />}
                </svg>
              </div>
            </div>
            {/* The picture alone sets the row's height (this column only a minimum, for a very flat
                one): the panel lies over the column and its list scrolls inside. */}
            <div className="relative min-h-[calc(var(--row-list)*5)] w-56 shrink-0">
              <div className="absolute inset-0 flex flex-col gap-2">
                <h3 className="text-ui font-semibold text-label-2">{S.shapes}</h3>
                {items.length === 0 ? (
                  <p className="text-fine text-label-2">{S.noMasks}</p>
                ) : (
                  // The padding, cancelled by the margin, leaves room for the buttons' focus rings.
                  <div className="-m-1.5 scroll-p-1.5 overflow-y-auto p-1.5">
                    <ul className="flex flex-col gap-1">
                      {items.map((item, i) => (
                        <li key={item.id}>
                          <Button
                            size="sm"
                            variant="plain"
                            fullWidth
                            className="justify-start"
                            aria-pressed={selected.includes(item.id)}
                            onClick={(e) => {
                              select(item.id, e.shiftKey);
                            }}
                          >
                            <span className="truncate">
                              {S.kind[kindOf(item.shape)]} {i + 1} · {S.groupLabel(item.ordinal)}
                            </span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {textShape && "text" in textShape.shape && (
                  <TextField
                    aria-label={S.textOf}
                    className="shrink-0"
                    value={textShape.shape.text.text}
                    onValueChange={(v) => {
                      apply(
                        items.map((i) =>
                          i.id === textShape.id ? { ...i, shape: setText(i.shape, v) } : i,
                        ),
                      );
                    }}
                  />
                )}
              </div>
            </div>
          </div>
          <p id={`${modeId}-keys`} className="text-fine text-label-2">
            {S.keys}
          </p>
        </>
      )}
      <div role="status" aria-live="polite" className="sr-only">
        {status}
      </div>
    </div>
  );
}

export default OcclusionEditor;
