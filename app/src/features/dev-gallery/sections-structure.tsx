import {
  BarChart3,
  CalendarCheck,
  ChartColumn,
  Filter,
  Folder,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Tag,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import {
  Badge,
  CountPill,
  Disclosure,
  DisclosureGroup,
  EmptyState,
  type RowKey,
  Sidebar,
  SidebarButton,
  SplitView,
  Tab,
  TabList,
  TabPanel,
  Table,
  type TableColumn,
  type TableSort,
  Tabs,
  Toolbar,
  type TreeNode,
} from "../../design/primitives";
import { Frame, type GallerySection, Variant } from "./layout";

/** The app sidebar's shape: a short tree, then Settings pinned to the bottom (SIDEBAR-SETTINGS). */
function PinnedSidebar({ current = false }: { current?: boolean }) {
  return (
    <Frame>
      <div className="flex h-72 w-56 flex-col bg-sidebar">
        <Sidebar
          label="Sidebar"
          nodes={[
            { id: "today", label: "Today", icon: <CalendarCheck /> },
            { id: "decks", label: "Decks", icon: <Layers /> },
            { id: "browse", label: "Browse", icon: <Search /> },
            { id: "stats", label: "Statistics", icon: <ChartColumn /> },
          ]}
          selectedId={current ? null : "today"}
          className="min-h-0 flex-1"
        />
        <SidebarButton
          label="Settings"
          icon={<Settings />}
          current={current}
          onClick={() => undefined}
        />
      </div>
    </Frame>
  );
}

interface CardRow {
  id: number;
  front: string;
  deck: string;
  due: number;
}

const WORDS = [
  "hablar",
  "comer",
  "vivir",
  "ser",
  "estar",
  "tener",
  "hacer",
  "poder",
  "decir",
  "ir",
];

/** Deterministic rows (screenshots must not change between runs). */
const row = (index: number): CardRow => ({
  id: index + 1,
  front: `${WORDS[index % WORDS.length] ?? ""} ${String(index + 1)}`,
  deck: index % 3 === 0 ? "Spanish::Verbs" : "Spanish",
  due: (index * 7) % 365,
});

const COLUMNS: readonly TableColumn<CardRow>[] = [
  { id: "front", header: "Front", cell: (r) => r.front, width: 220, sortable: true },
  { id: "deck", header: "Deck", cell: (r) => r.deck, width: 180, sortable: true },
  { id: "due", header: "Due (days)", cell: (r) => r.due, width: 120, align: "end", sortable: true },
];

function TableDemo({ rows, density }: { rows: number; density?: "compact" | "regular" }) {
  const [selection, setSelection] = useState<ReadonlySet<RowKey>>(() => new Set([2, 3]));
  const [sort, setSort] = useState<TableSort | null>({ columnId: "front", direction: "ascending" });
  return (
    <Table<CardRow>
      label={density === "compact" ? "Cards (compact)" : "Cards"}
      columns={COLUMNS}
      rowCount={rows}
      getRow={row}
      getRowKey={(i) => i + 1}
      selection={selection}
      onSelectionChange={setSelection}
      sort={sort}
      onSortChange={setSort}
      density={density}
      striped
      emptyState={<EmptyState size="inline" headingLevel={4} title="No cards match" />}
    />
  );
}

const TREE: readonly TreeNode[] = [
  {
    id: "decks",
    label: "Decks",
    section: true,
    children: [
      {
        id: "spanish",
        label: "Spanish",
        icon: <Folder />,
        badge: <CountPill count={143} label="143 due" />,
        renamable: true,
        draggable: true,
        children: [
          {
            id: "verbs",
            label: "Verbs",
            icon: <Folder />,
            badge: <CountPill count={20} label="20 due" />,
          },
          { id: "nouns", label: "Nouns", icon: <Folder /> },
        ],
      },
      {
        id: "a-very-long-deck",
        label: "Anatomy and Physiology of the Human Body: Second Edition",
        icon: <Folder />,
        badge: <CountPill count={7} label="7 due" />,
      },
    ],
  },
  {
    id: "tags",
    label: "Tags",
    section: true,
    children: [{ id: "tag-verbs", label: "verbs", icon: <Tag /> }],
  },
];

export const STRUCTURE_SECTIONS: GallerySection[] = [
  {
    id: "tabs",
    title: "Tabs",
    group: "Structure",
    covers: ["Tabs", "TabList", "Tab", "TabPanel"],
    render: () => (
      <>
        <Variant label="horizontal with icons and a disabled tab">
          <Tabs defaultValue="overview">
            <TabList label="Statistics">
              <Tab value="overview" icon={<BarChart3 />}>
                Overview
              </Tab>
              <Tab value="cards" icon={<Layers />}>
                Cards
              </Tab>
              <Tab value="off" disabled>
                Disabled
              </Tab>
            </TabList>
            <TabPanel value="overview" className="pt-3 text-reading text-label-2">
              Overview panel
            </TabPanel>
            <TabPanel value="cards" className="pt-3 text-reading text-label-2">
              Cards panel
            </TabPanel>
          </Tabs>
        </Variant>
        <Variant label="vertical">
          <Tabs defaultValue="b" orientation="vertical">
            <TabList label="Settings">
              <Tab value="a">General</Tab>
              <Tab value="b">Review</Tab>
              <Tab value="c">Sync</Tab>
            </TabList>
            <TabPanel value="a">General</TabPanel>
            <TabPanel value="b" className="ps-4 text-reading text-label-2">
              Review panel
            </TabPanel>
            <TabPanel value="c">Sync</TabPanel>
          </Tabs>
        </Variant>
      </>
    ),
  },
  {
    id: "disclosure",
    title: "Disclosure",
    group: "Structure",
    covers: ["Disclosure", "DisclosureGroup"],
    render: () => (
      <div className="w-full max-w-md">
        <DisclosureGroup>
          <Disclosure title="Daily limits" defaultOpen accessory={<Badge>Preset</Badge>}>
            <p className="text-reading text-label-2">20 new cards and 200 reviews a day.</p>
          </Disclosure>
          <Disclosure title="Learning steps">
            <p className="text-reading text-label-2">1m 10m</p>
          </Disclosure>
          <Disclosure title="Advanced (disabled)" disabled>
            <p>Hidden</p>
          </Disclosure>
        </DisclosureGroup>
      </div>
    ),
  },
  {
    id: "toolbar",
    title: "Toolbar",
    group: "Structure",
    covers: ["Toolbar"],
    render: () => {
      const actions = [
        { id: "add", label: "Add", icon: <Plus />, shortcut: "Mod+N", onSelect: () => undefined },
        { id: "sync", label: "Sync", icon: <RefreshCw />, onSelect: () => undefined },
        {
          id: "filter",
          label: "Filter",
          icon: <Filter />,
          pressed: true,
          onSelect: () => undefined,
        },
        {
          id: "delete",
          label: "Delete",
          icon: <Trash2 />,
          destructive: true,
          disabled: true,
          onSelect: () => undefined,
        },
      ];
      return (
        <>
          <Variant label="icons with title">
            <div className="w-full max-w-2xl">
              <Toolbar label="Browser" title="Browse" overflowLabel="More" actions={actions} />
            </div>
          </Variant>
          <Variant label="labels shown, narrow (overflow menu)">
            <div className="w-full max-w-2xl">
              <Toolbar label="Labels" overflowLabel="More" actions={actions} showLabels />
            </div>
            <div className="w-48">
              <Toolbar label="Narrow" title="Narrow" overflowLabel="More" actions={actions} />
            </div>
          </Variant>
        </>
      );
    },
  },
  {
    id: "sidebar",
    title: "Sidebar",
    group: "Structure",
    covers: ["Sidebar"],
    render: () => (
      <Frame>
        <div className="w-64 bg-sidebar">
          <Sidebar
            label="Library"
            nodes={TREE}
            defaultExpanded={["decks", "spanish", "tags"]}
            defaultSelectedId="verbs"
          />
        </div>
      </Frame>
    ),
  },
  {
    id: "sidebar-button",
    title: "SidebarButton",
    group: "Structure",
    covers: ["SidebarButton"],
    render: () => (
      <>
        <Variant label="pinned below the tree, at rest">
          <PinnedSidebar />
        </Variant>
        <Variant label="current (its page is showing)">
          <PinnedSidebar current />
        </Variant>
        <Variant label="right to left">
          <div dir="rtl">
            <PinnedSidebar current />
          </div>
        </Variant>
      </>
    ),
  },
  {
    id: "split-view",
    title: "SplitView",
    group: "Structure",
    covers: ["SplitView"],
    render: () => (
      <Frame>
        <SplitView
          className="w-full"
          separatorLabel="Resize sidebar"
          defaultSize={200}
          minSize={160}
          maxSize={320}
          collapsible
          start={<div className="h-full bg-sidebar p-3 text-reading text-label-2">Start pane</div>}
          end={<div className="h-full p-3 text-reading text-label-2">End pane</div>}
        />
      </Frame>
    ),
  },
  {
    id: "table",
    title: "Table",
    group: "Structure",
    covers: ["Table"],
    render: () => (
      <>
        <Variant label="10,000 rows, sorted, two selected, striped">
          <Frame>
            <TableDemo rows={10000} />
          </Frame>
        </Variant>
        <Variant label="compact density">
          <Frame>
            <TableDemo rows={40} density="compact" />
          </Frame>
        </Variant>
        <Variant label="empty">
          <Frame>
            <TableDemo rows={0} />
          </Frame>
        </Variant>
      </>
    ),
  },
];
