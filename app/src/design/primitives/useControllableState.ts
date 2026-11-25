import { useState } from "react";

/**
 * Controlled/uncontrolled state: `value` wins when defined, otherwise internal state seeded with
 * `defaultValue`. `setValue` updates the internal state and always calls `onChange`.
 */
export function useControllableState<T>(
  value: T | undefined,
  defaultValue: T,
  onChange?: (next: T) => void,
): [T, (next: T) => void] {
  const [internal, setInternal] = useState(defaultValue);
  const current = value === undefined ? internal : value;
  const setValue = (next: T) => {
    if (value === undefined) setInternal(next);
    onChange?.(next);
  };
  return [current, setValue];
}
