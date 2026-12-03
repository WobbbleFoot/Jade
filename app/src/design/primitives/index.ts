/**
 * Design-system primitives (DESIGN_SYSTEM §3). App code imports the module, not this barrel:
 *   import { Button } from "../../design/primitives/Button";
 * A barrel import makes every primitive reachable from every lazy screen, so the bundler ships
 * them all with the first screen (SIZE-2; ESLint `no-restricted-imports` enforces it). Tests and
 * the dev gallery may import from here.
 * Props are a contract for the UI agents: additive changes only; breaking changes go via a CCR.
 */
export * from "./Badge";
export * from "./Button";
export * from "./Checkbox";
export * from "./ColorPicker";
export * from "./Combobox";
export * from "./Dialog";
export * from "./Disclosure";
export * from "./EmptyState";
export * from "./Field";
export * from "./InfoHover";
export * from "./filter";
export * from "./IconButton";
export * from "./Kbd";
export * from "./Menu";
export * from "./Popover";
export * from "./Progress";
export * from "./Radio";
export * from "./SearchField";
export * from "./TagInput";
export * from "./SegmentedControl";
export * from "./Select";
export * from "./selection";
export * from "./shortcut";
export * from "./Sidebar";
export * from "./Skeleton";
export * from "./Slider";
export * from "./Spinner";
export * from "./SplitView";
export * from "./Stepper";
export * from "./Table";
export * from "./Tabs";
export * from "./TextField";
export * from "./Tile";
export * from "./Toast";
export * from "./Toggle";
export * from "./Toolbar";
export * from "./Tooltip";
export * from "./tree";
export * from "./virtual";
export { cx } from "./cx";
export { useControllableState } from "./useControllableState";
