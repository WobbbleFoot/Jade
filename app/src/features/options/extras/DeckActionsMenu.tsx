/**
 * Deck actions (P12.08): the items of a deck's context / "…" menu. Study and Export go through
 * core commands; Options, Statistics and Description are navigation callbacks the deck list
 * wires. "Study Deck and Subdecks" selects the deck; the core queue builder orders subdecks.
 */
import { BarChart3, Download, Ellipsis, FileText, Play, Settings2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { IconButton } from "../../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator } from "../../../design/primitives/Menu";
import { commands, type Deck, type DeckId } from "../../../ipc/bindings";
import { type ExportApi, ExportDeckDialog } from "./ExportDeckDialog";
import { EXTRAS } from "./strings";

export interface DeckActionHandlers {
  onStudy?: (id: DeckId) => void;
  onOptions?: (id: DeckId) => void;
  onStats?: (id: DeckId) => void;
  onDescription?: (id: DeckId) => void;
  onExported?: (notes: number) => void;
}

export type DeckActionsApi = Pick<typeof commands, "decksSetCurrent"> & ExportApi;

/** The menu items alone, to embed in a ContextMenu `content`. */
export function DeckActionItems({
  deck,
  api = commands,
  onExport,
  onStudy,
  onOptions,
  onStats,
  onDescription,
}: Omit<DeckActionHandlers, "onExported"> & {
  deck: Deck;
  api?: Pick<typeof commands, "decksSetCurrent">;
  onExport: () => void;
}): ReactNode {
  const s = EXTRAS.menu;
  const study = async () => {
    const r = await api.decksSetCurrent(deck.id);
    if (r.status === "ok") onStudy?.(deck.id);
  };
  return (
    <>
      <MenuItem
        icon={<Play aria-hidden />}
        onSelect={() => {
          void study();
        }}
      >
        {s.studyChildren}
      </MenuItem>
      <MenuItem
        icon={<Settings2 aria-hidden />}
        onSelect={() => {
          onOptions?.(deck.id);
        }}
      >
        {s.options}
      </MenuItem>
      <MenuItem
        icon={<BarChart3 aria-hidden />}
        onSelect={() => {
          onStats?.(deck.id);
        }}
      >
        {s.stats}
      </MenuItem>
      <MenuItem
        icon={<FileText aria-hidden />}
        onSelect={() => {
          onDescription?.(deck.id);
        }}
      >
        {s.description}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Download aria-hidden />} onSelect={onExport}>
        {s.export}
      </MenuItem>
    </>
  );
}

/** A "…" button with the actions and the export dialog it opens. */
export function DeckActionsMenu({
  deck,
  api = commands,
  onExported,
  ...handlers
}: DeckActionHandlers & { deck: Deck; api?: DeckActionsApi }) {
  const [exporting, setExporting] = useState(false);
  return (
    <>
      <Menu
        label={EXTRAS.menu.label}
        align="end"
        trigger={
          <IconButton label={EXTRAS.menu.label} variant="plain">
            <Ellipsis aria-hidden />
          </IconButton>
        }
      >
        <DeckActionItems
          deck={deck}
          api={api}
          {...handlers}
          onExport={() => {
            setExporting(true);
          }}
        />
      </Menu>
      <ExportDeckDialog
        deck={deck}
        open={exporting}
        onOpenChange={setExporting}
        api={api}
        {...(onExported ? { onDone: onExported } : {})}
      />
    </>
  );
}
