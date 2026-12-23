/**
 * The form of the filtered-deck sheet and of Custom Study, once it has loaded. It arrives after its
 * sheet opened (`initialFocus="surface"`), so it takes the focus itself: the first field, or the
 * chosen radio. Focus the user has moved to a control meanwhile stays where it is.
 */
import { type ReactNode, useEffect, useRef } from "react";

export function FormBody({
  first,
  children,
}: {
  /** Selector of the field the keyboard starts on. */
  first: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = root.current?.closest('[role="dialog"]');
    const active = document.activeElement;
    // Outside the sheet: it is still opening, or the Retry that was pressed is gone.
    if (sheet && (active === sheet || !sheet.contains(active)))
      root.current?.querySelector<HTMLElement>(first)?.focus();
  }, [first]);
  return (
    <div ref={root} className="flex flex-col gap-4">
      {children}
    </div>
  );
}
