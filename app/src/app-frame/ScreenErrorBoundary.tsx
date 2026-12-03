/**
 * A screen that failed to open (SCREEN-ERROR-BOUNDARY, DESIGN_SYSTEM §2.5 "Screen change"): its
 * code didn't load (a rejected lazy import) or it threw while rendering. `Screen` wraps each screen
 * in one boundary, keyed by its route, so the rest of the frame (sidebar, toolbar) stays usable and
 * leaving the screen and coming back mounts it again: it opens once the cause is gone (a new visit
 * makes a fresh attempt at code that failed to load, `renewIfFailed`; `screens.tsx` `feature`).
 *
 * The error state stands in for the screen in the content area: a page-size EmptyState in an
 * alert, with Try Again. It reports the screen ready (a screen change into it doesn't wait on it),
 * and carries the page's h1 when the screen would have brought its own (§4: focus follows to it).
 */
import { Component, type MouseEvent, type ReactNode, useState } from "react";
import { Button } from "../design/primitives/Button";
import { EmptyState } from "../design/primitives/EmptyState";
import { followHeading } from "./follow-heading";
import type { ScreenId } from "./navigation";
import { ReadyOnMount } from "./ScreenReady";
import { SrH1 } from "./SrH1";
import { STRINGS } from "./strings";

export interface ScreenErrorProps {
  /** The page's h1, when the screen would have shown its own (screen-reader only). */
  heading?: string | undefined;
  /**
   * Asks for the screen again, from the Try Again button pressed; resolves false while it still
   * can't open. Never rejects.
   */
  onRetry: (from: HTMLElement) => Promise<boolean>;
}

/** The error state as it shows in the content area (the gallery renders it too). */
export function ScreenError({ heading, onRetry }: ScreenErrorProps) {
  const [retrying, setRetrying] = useState(false);
  const retry = (event: MouseEvent<HTMLElement>) => {
    setRetrying(true);
    void onRetry(event.currentTarget).then((opened) => {
      // Opened: the boundary has put the screen back, and this state is gone.
      if (!opened) setRetrying(false);
    });
  };
  return (
    <>
      {heading !== undefined && <SrH1>{heading}</SrH1>}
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
  /**
   * Fetches the screen's code if it isn't in (a successful fetch renews a lazy whose import
   * failed); true once it is, and the screen can be mounted again. Never rejects.
   */
  reload: () => Promise<boolean>;
  /**
   * A fresh attempt at the screen's code if its last one failed (a no-op otherwise); called once
   * as the boundary mounts, a new visit, before the screen first renders.
   */
  renewIfFailed?: (() => void) | undefined;
  children: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

export class ScreenErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  constructor(props: BoundaryProps) {
    super(props);
    // A new visit: once per mount, before the children first render, so the screen renders a fresh
    // lazy (it loads as on any visit) instead of the failed one. Not in a render: React retries a
    // failed render, and each fresh lazy fetches. StrictMode's second construction finds nothing
    // failed and does nothing.
    props.renewIfFailed?.();
  }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  /** The page (`<main>`) a successful Try Again was pressed in, until the screen is back. */
  private page: HTMLElement | null = null;
  /** Ends the wait for the reopened screen's h1 (`followHeading`). */
  private stopFollow: (() => void) | undefined;

  override componentDidCatch(error: unknown): void {
    // To the local console only (nothing leaves the machine), with the error as React caught it:
    // its message or stack may name what the screen showed (a deck, a search).
    console.error(`frame: the ${this.props.screen} screen failed to open`, error);
  }

  override componentDidUpdate(_: BoundaryProps, previous: BoundaryState): void {
    if (!previous.failed || this.state.failed || !this.page) return;
    // The screen is back and the pressed button is gone, so focus fell to <body>: it goes to the
    // screen's h1, now or when it appears (§4). Focus the user has moved elsewhere stays.
    this.stopFollow?.();
    this.stopFollow = followHeading(this.page);
    this.page = null;
  }

  override componentWillUnmount(): void {
    this.stopFollow?.();
  }

  private retry = async (from: HTMLElement): Promise<boolean> => {
    const opened = await this.props.reload();
    // The screen mounts again (a lazy whose import failed was renewed by the fetch).
    if (opened) {
      this.page = from.closest("main");
      this.setState({ failed: false });
    }
    return opened;
  };

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <ScreenError heading={this.props.heading} onRetry={this.retry} />;
  }
}
