/**
 * A screen that failed to open (SCREEN-ERROR-BOUNDARY, DESIGN_SYSTEM §2.5 "Screen change"): its
 * code didn't load (a rejected lazy import) or it threw while rendering. `Screen` wraps each screen
 * in one boundary, keyed by its route, so the rest of the frame (sidebar, toolbar) stays usable and
 * leaving the screen and coming back starts clean.
 *
 * The error state stands in for the screen in the content area: a page-size EmptyState in an
 * alert, with Try Again. It reports the screen ready (a screen change into it doesn't wait on it),
 * and carries the page's h1 when the screen would have brought its own (§4: focus follows to it).
 */
import { Component, type ReactNode, useState } from "react";
import { Button } from "../design/primitives/Button";
import { EmptyState } from "../design/primitives/EmptyState";
import type { ScreenId } from "./navigation";
import { ReadyOnMount } from "./ScreenReady";
import { STRINGS } from "./strings";

export interface ScreenErrorProps {
  /** The page's h1, when the screen would have shown its own (screen-reader only). */
  heading?: string | undefined;
  /** Asks for the screen again; resolves false while it still can't open. Never rejects. */
  onRetry: () => Promise<boolean>;
}

/** The error state as it shows in the content area (the gallery renders it too). */
export function ScreenError({ heading, onRetry }: ScreenErrorProps) {
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    setRetrying(true);
    void onRetry().then((opened) => {
      // Opened: the boundary has put the screen back, and this state is gone.
      if (!opened) setRetrying(false);
    });
  };
  return (
    <>
      {heading !== undefined && <h1 className="sr-only">{heading}</h1>}
      <div role="alert" className="flex flex-1 flex-col">
        <EmptyState
          size="page"
          className="flex-1"
          title={STRINGS.screenError.title}
          description={STRINGS.screenError.body}
          action={
            <Button variant="primary" loading={retrying} onClick={retry}>
              {STRINGS.screenError.retry}
            </Button>
          }
        />
      </div>
      <ReadyOnMount />
    </>
  );
}

interface BoundaryProps {
  screen: ScreenId;
  /** See `ScreenErrorProps.heading`. */
  heading?: string | undefined;
  /** Fetches the screen's code again (fresh, past a rejected import); true once it can render. */
  reload: () => Promise<boolean>;
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

export class ScreenErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    // Frame context and the screen id only: the route's parameter (a search, a deck) stays out.
    console.error(`frame: the ${this.props.screen} screen failed to open`, error);
  }

  private retry = async (): Promise<boolean> => {
    const opened = await this.props.reload();
    // The screen renders again: a fresh lazy component after a failed import, or a remount.
    if (opened) this.setState({ failed: false });
    return opened;
  };

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <ScreenError heading={this.props.heading} onRetry={this.retry} />;
  }
}
