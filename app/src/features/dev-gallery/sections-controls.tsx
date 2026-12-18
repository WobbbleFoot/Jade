import { AlignCenter, AlignLeft, Bold, Inbox, Plus, Star, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  CountPill,
  EmptyState,
  FormRow,
  FormSection,
  IconButton,
  Kbd,
  ProgressBar,
  ProgressRing,
  SessionBar,
  Radio,
  RadioGroup,
  SegmentedControl,
  Skeleton,
  Spinner,
  Tile,
  Toggle,
  Tooltip,
} from "../../design/primitives";
import { Column, type GallerySection, Variant } from "./layout";

const VARIANTS = ["primary", "secondary", "plain", "destructive", "tinted"] as const;

export const CONTROL_SECTIONS: GallerySection[] = [
  {
    id: "button",
    title: "Button",
    group: "Controls",
    covers: ["Button"],
    render: () => (
      <>
        {VARIANTS.map((variant) => (
          <Variant key={variant} label={variant}>
            <Button variant={variant} size="sm">
              Small
            </Button>
            <Button variant={variant}>Regular</Button>
            <Button variant={variant} size="lg">
              Large
            </Button>
            <Button variant={variant} icon={<Plus />}>
              With icon
            </Button>
            <Button variant={variant} disabled>
              Disabled
            </Button>
            <Button variant={variant} loading>
              Loading
            </Button>
          </Variant>
        ))}
        <Variant label="full width">
          <Column>
            <Button fullWidth>Study Now</Button>
          </Column>
        </Variant>
        <Variant label="plain navigation link: chevron (mirrors in right to left)">
          <Button variant="plain" size="sm" chevron>
            All decks
          </Button>
          <Button variant="plain" chevron>
            Custom study
          </Button>
        </Variant>
      </>
    ),
  },
  {
    id: "icon-button",
    title: "IconButton",
    group: "Controls",
    covers: ["IconButton"],
    render: () => (
      <>
        <Variant label="plain: sm, md, lg">
          <IconButton label="Add" size="sm">
            <Plus />
          </IconButton>
          <IconButton label="Add">
            <Plus />
          </IconButton>
          <IconButton label="Add" size="lg">
            <Plus />
          </IconButton>
        </Variant>
        <Variant label="secondary, pressed, disabled, shortcut">
          <IconButton label="Star" variant="secondary">
            <Star />
          </IconButton>
          <IconButton label="Bold" pressed>
            <Bold />
          </IconButton>
          <IconButton label="Bold" pressed={false}>
            <Bold />
          </IconButton>
          <IconButton label="Delete" disabled>
            <Trash2 />
          </IconButton>
          <IconButton label="Delete" shortcut="Mod+Backspace">
            <Trash2 />
          </IconButton>
        </Variant>
      </>
    ),
  },
  {
    id: "toggle",
    title: "Toggle",
    group: "Controls",
    covers: ["Toggle"],
    render: () => (
      <>
        <Variant label="md: off, on, disabled off, disabled on">
          <Toggle aria-label="Off" />
          <Toggle aria-label="On" defaultChecked />
          <Toggle aria-label="Disabled off" disabled />
          <Toggle aria-label="Disabled on" defaultChecked disabled />
        </Variant>
        <Variant label="sm, with labels">
          <Toggle size="sm" aria-label="Small" defaultChecked />
          <Toggle label="Label after" defaultChecked />
          <Toggle label="Label before" labelPosition="start" />
        </Variant>
      </>
    ),
  },
  {
    id: "checkbox",
    title: "Checkbox",
    group: "Controls",
    covers: ["Checkbox", "CheckIcon"],
    render: () => (
      <Variant label="unchecked, checked, mixed, disabled">
        <Checkbox label="Unchecked" />
        <Checkbox label="Checked" defaultChecked />
        <Checkbox label="Mixed" indeterminate />
        <Checkbox label="Disabled" disabled />
        <Checkbox label="Disabled checked" disabled defaultChecked />
      </Variant>
    ),
  },
  {
    id: "radio",
    title: "RadioGroup",
    group: "Controls",
    covers: ["RadioGroup", "Radio"],
    render: () => (
      <>
        <Variant label="vertical">
          <RadioGroup label="New card order" defaultValue="due">
            <Radio value="due" label="In order added" />
            <Radio value="random" label="Random" />
            <Radio value="off" label="Unavailable" disabled />
          </RadioGroup>
        </Variant>
        <Variant label="horizontal, disabled group">
          <RadioGroup label="Size" orientation="horizontal" defaultValue="s" disabled>
            <Radio value="s" label="Small" />
            <Radio value="l" label="Large" />
          </RadioGroup>
        </Variant>
        <Variant label="grouped (form rows)">
          <RadioGroup aria-label="Format" variant="grouped" defaultValue="apkg">
            <Radio value="apkg" label="Deck package" />
            <Radio value="csv" label="Plain text" />
            <Radio value="off" label="Unavailable" disabled />
          </RadioGroup>
        </Variant>
      </>
    ),
  },
  {
    id: "segmented",
    title: "SegmentedControl",
    group: "Controls",
    covers: ["SegmentedControl"],
    render: () => (
      <>
        <Variant label="md, sm, disabled option">
          <SegmentedControl
            aria-label="Period"
            defaultValue="month"
            options={[
              { value: "month", label: "1 month" },
              { value: "year", label: "1 year" },
              { value: "all", label: "Deck life" },
            ]}
          />
          <SegmentedControl
            aria-label="View"
            size="sm"
            defaultValue="a"
            options={[
              { value: "a", label: "Cards" },
              { value: "b", label: "Notes" },
              { value: "c", label: "Off", disabled: true },
            ]}
          />
        </Variant>
        <Variant label="disabled, full width">
          <SegmentedControl
            aria-label="Disabled"
            disabled
            defaultValue="a"
            options={[
              { value: "a", label: "One" },
              { value: "b", label: "Two" },
            ]}
          />
          <Column>
            <SegmentedControl
              aria-label="Full width"
              fullWidth
              defaultValue="a"
              options={[
                { value: "a", label: "Left" },
                { value: "b", label: "Right" },
              ]}
            />
          </Column>
        </Variant>
        <Variant label="inside FormRow: group named by the row, segments by their text">
          <Column>
            <FormSection header="Appearance">
              <FormRow label="Theme" description="Follows the system when automatic.">
                <SegmentedControl
                  size="sm"
                  defaultValue="auto"
                  options={[
                    { value: "light", label: "Light" },
                    { value: "dark", label: "Dark" },
                    { value: "auto", label: "Automatic" },
                  ]}
                />
              </FormRow>
              <FormRow label="Alignment">
                <SegmentedControl
                  size="sm"
                  defaultValue="left"
                  options={[
                    { value: "left", icon: <AlignLeft />, "aria-label": "Left" },
                    { value: "center", icon: <AlignCenter />, "aria-label": "Centre" },
                  ]}
                />
              </FormRow>
            </FormSection>
          </Column>
        </Variant>
      </>
    ),
  },
  {
    id: "badge",
    title: "Badge and CountPill",
    group: "Controls",
    covers: ["Badge", "CountPill"],
    render: () => (
      <>
        <Variant label="badge tones">
          <Badge>Neutral</Badge>
          <Badge tone="accent">Accent</Badge>
          <Badge tone="success">Success</Badge>
          <Badge tone="warning">Warning</Badge>
          <Badge tone="danger">Danger</Badge>
        </Variant>
        <Variant label="count pills: new, learn, review, neutral, zero, overflow">
          <CountPill kind="new" count={20} label="20 new" />
          <CountPill kind="learn" count={7} label="7 learning" />
          <CountPill kind="review" count={143} label="143 to review" />
          <CountPill count={3} label="3 cards" />
          <CountPill kind="review" count={0} label="Nothing to review" />
          <CountPill kind="review" count={123456} label="123456 to review" />
        </Variant>
      </>
    ),
  },
  {
    id: "kbd",
    title: "Kbd",
    group: "Controls",
    covers: ["Kbd"],
    render: () => (
      <>
        <Variant label="chip: linux, mac, windows">
          <Kbd shortcut="Mod+Shift+K" platform="linux" />
          <Kbd shortcut="Mod+Shift+K" platform="mac" />
          <Kbd shortcut="Mod+Alt+D" platform="win" />
        </Variant>
        <Variant label="subtle, keys">
          <Kbd shortcut="Mod+Z" variant="subtle" platform="mac" />
          <Kbd keys={["1", "2", "3", "4"]} />
        </Variant>
        <Variant label="onButton, plain (Study)">
          <Button variant="tinted">
            Show answer
            <Kbd keys={["Space"]} variant="onButton" aria-hidden="true" />
          </Button>
          <span className="text-fine text-label-2">
            <Kbd keys={["3"]} variant="plain" />
          </span>
        </Variant>
      </>
    ),
  },
  {
    id: "tooltip",
    title: "Tooltip",
    group: "Controls",
    covers: ["Tooltip"],
    isolated: true,
    render: () => (
      <div className="flex gap-24 p-12">
        <Tooltip content="Add a note" shortcut="Mod+N" defaultOpen>
          <Button variant="secondary">Open tooltip</Button>
        </Tooltip>
        <Tooltip content="Shown below" side="bottom">
          <Button variant="secondary">Hover me</Button>
        </Tooltip>
      </div>
    ),
  },
  {
    id: "progress",
    title: "Progress, Spinner and Skeleton",
    group: "Controls",
    covers: ["ProgressBar", "ProgressRing", "SessionBar", "Spinner", "Skeleton"],
    render: () => (
      <>
        <Variant label="bar: 0 %, 40 %, 100 %, indeterminate">
          <Column>
            <div className="flex flex-col gap-3">
              <ProgressBar label="Empty" value={0} />
              <ProgressBar label="Importing" value={40} />
              <ProgressBar label="Done" value={100} />
              <ProgressBar label="Waiting" value={null} />
            </div>
          </Column>
        </Variant>
        <Variant label="session bar (Study): 0 %, 35 % after Good, 60 % after Again, 100 % after Easy">
          <Column>
            <div className="flex flex-col gap-3">
              <SessionBar label="Not started" value={0} />
              <SessionBar label="After Good" value={0.35} last="bg-good" />
              <SessionBar label="After Again" value={0.6} last="bg-again" />
              <SessionBar label="Done" value={1} last="bg-easy" />
            </div>
          </Column>
        </Variant>
        <Variant label="ring: sm, md, lg, indeterminate; spinner">
          <ProgressRing label="Small" value={25} size="sm" />
          <ProgressRing label="Medium" value={60} />
          <ProgressRing label="Large" value={90} size="lg" />
          <ProgressRing label="Waiting" value={null} />
          <Spinner />
        </Variant>
        <Variant label="ring xl (Today's hero): empty, part, full; the number inside">
          <ProgressRing label="Empty" value={0} max={14} size="xl">
            <span className="text-tile-title tabular-nums">0</span>
            <span className="text-fine text-label-2">of 14</span>
          </ProgressRing>
          <ProgressRing label="Part" value={6} max={14} size="xl">
            <span className="text-tile-title tabular-nums">6</span>
            <span className="text-fine text-label-2">of 14</span>
          </ProgressRing>
          <ProgressRing label="Full" value={14} max={14} size="xl">
            <span className="text-tile-title tabular-nums">14</span>
            <span className="text-fine text-label-2">of 14</span>
          </ProgressRing>
        </Variant>
        <Variant label="ring xl sweeping 20 % → 70 %">
          <ProgressRing label="Sweeping" value={7} max={10} sweepFrom={0.2} size="xl">
            <span className="text-tile-title tabular-nums">7</span>
            <span className="text-fine text-label-2">of 10</span>
          </ProgressRing>
        </Variant>
        <Variant label="skeleton: block, text (3 lines), circle">
          <Skeleton delayMs={0} className="h-12 w-32" />
          <Column>
            <Skeleton shape="text" lines={3} delayMs={0} />
          </Column>
          <Skeleton shape="circle" delayMs={0} className="size-10" />
        </Variant>
      </>
    ),
  },
  {
    id: "empty-state",
    title: "EmptyState",
    group: "Controls",
    covers: ["EmptyState"],
    render: () => (
      <>
        <Variant label="page">
          <EmptyState
            icon={<Inbox />}
            title="No decks yet"
            description="Create a deck or import a shared deck to start studying."
            action={<Button>Create Deck</Button>}
            secondaryAction={<Button variant="plain">Import File…</Button>}
          />
        </Variant>
        <Variant label="inline">
          <EmptyState size="inline" headingLevel={4} title="No matching cards" />
        </Variant>
      </>
    ),
  },
  {
    id: "tile",
    title: "Tile",
    group: "Controls",
    covers: ["Tile"],
    onPage: true,
    render: () => (
      <>
        <Variant label="default (24 px)">
          <Tile className="w-72">
            <p className="text-tile-title font-semibold">Coming up</p>
            <p className="text-reading text-label-2">12 cards tomorrow, 40 this week.</p>
          </Tile>
        </Variant>
        <Variant label="hero (32 px)">
          <Tile padding="lg" as="section" aria-label="Summary" className="w-96">
            <p className="text-section-title font-semibold">Good evening</p>
            <p className="text-lead text-label-2">24 cards are due in 3 decks.</p>
          </Tile>
        </Variant>
        <Variant label="no padding (rows pad themselves)">
          <Tile padding="none" className="w-72 divide-y divide-separator">
            <p className="px-6 py-3 text-reading">First row</p>
            <p className="px-6 py-3 text-reading">Second row</p>
          </Tile>
        </Variant>
      </>
    ),
  },
];
