/**
 * Trouble spots (P18.05b1, plan §8.3): three titled lists. Each item is a link that hands the
 * item's own `search` string (built by core) to `onOpenBrowser`; nothing here builds a query.
 */
import { Skeleton } from "../../design/primitives/Skeleton";
import type { TroubleItem, TroubleSpots } from "../../ipc/bindings";
import { LoadError } from "./LoadError";
import { percent } from "./model";
import { STRINGS } from "./strings";
import type { Load } from "./useInsightsTree";

export const LINK_CLASS =
  "rounded-xs text-accent-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

interface TroubleProps {
  load: Load<TroubleSpots>;
  onRetry: () => void;
  onOpenBrowser: (search: string) => void;
  headingLevel: 2 | 3 | 4;
}

function detail(item: TroubleItem): string {
  const parts: string[] = [];
  if (item.wrongRate !== null) parts.push(STRINGS.trouble.wrong(percent(item.wrongRate)));
  if (item.lapses !== null) parts.push(STRINGS.trouble.forgotten(item.lapses));
  return parts.join(" · ");
}

function TroubleList({
  title,
  items,
  onOpenBrowser,
  headingLevel,
}: {
  title: string;
  items: readonly TroubleItem[];
  onOpenBrowser: (search: string) => void;
  headingLevel: 3 | 4;
}) {
  const Heading = `h${String(headingLevel)}` as "h3" | "h4";
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <Heading className="text-subheadline font-medium text-label-2">{title}</Heading>
      {items.length === 0 ? (
        <p className="text-body text-label-2">{STRINGS.trouble.nothing}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item, i) => (
            <li key={`${item.search}:${String(i)}`} className="flex min-w-0 flex-col">
              <a
                href="#browser"
                className={`${LINK_CLASS} min-w-0 text-body [overflow-wrap:anywhere]`}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenBrowser(item.search);
                }}
              >
                {item.label}
              </a>
              {detail(item) !== "" && (
                <span className="text-footnote text-label-2 tabular-nums">{detail(item)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function TroublePanel({ load, onRetry, onOpenBrowser, headingLevel }: TroubleProps) {
  const Heading = `h${String(headingLevel)}` as "h2" | "h3" | "h4";
  const inner = Math.min(headingLevel + 1, 4) as 3 | 4;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-separator bg-grouped-row p-4">
      <Heading className="text-headline">{STRINGS.trouble.title}</Heading>
      {load.state === "loading" && (
        <div
          role="status"
          aria-busy="true"
          aria-label={STRINGS.trouble.loading}
          className="grid gap-3"
        >
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      )}
      {load.state === "error" && (
        <LoadError error={load.error} onRetry={onRetry} headingLevel={inner} />
      )}
      {load.state === "ok" && (
        <div className="grid gap-6 @min-[48rem]:grid-cols-3">
          <TroubleList
            title={STRINGS.trouble.leeches}
            items={load.data.leeches}
            onOpenBrowser={onOpenBrowser}
            headingLevel={inner}
          />
          <TroubleList
            title={STRINGS.trouble.hardestCards}
            items={load.data.hardestCards}
            onOpenBrowser={onOpenBrowser}
            headingLevel={inner}
          />
          <TroubleList
            title={STRINGS.trouble.hardestTags}
            items={load.data.hardestTags}
            onOpenBrowser={onOpenBrowser}
            headingLevel={inner}
          />
        </div>
      )}
    </section>
  );
}
