/**
 * Design-system primitives (DESIGN_SYSTEM §3). Import from here:
 *   import { Button, IconButton, Toggle } from "@/design/primitives";   (or a relative path)
 * Props are a contract for the UI agents: additive changes only; breaking changes go via a CCR.
 */
export * from "./Badge";
export * from "./Button";
export * from "./Checkbox";
export * from "./IconButton";
export * from "./Kbd";
export * from "./Radio";
export * from "./SegmentedControl";
export * from "./shortcut";
export * from "./Spinner";
export * from "./Toggle";
export * from "./Tooltip";
export { cx } from "./cx";
export { useControllableState } from "./useControllableState";
