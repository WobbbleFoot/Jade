import type { ReactNode } from "react";

/**
 * The page's h1 for screen readers only, where nothing visible carries it (one h1 per page): a
 * screen without its own, the loading fallback and the error state of one that has its own.
 */
export function SrH1({ children }: { children: ReactNode }) {
  return <h1 className="sr-only">{children}</h1>;
}
