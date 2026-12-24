/**
 * Shows the recovery screen instead of the app while no collection can be opened
 * (DAMAGED-WAY-OUT D). Main window only (main.tsx).
 *
 * A healthy start waits for nothing here: the app renders at once, the question goes out after the
 * first paint's render, and the screen's code is fetched only when there is a problem. Until it is
 * in, the app stays, with the error states its screens have anyway.
 *
 * When a profile opens, everything below mounts again from nothing, query client included, so
 * nothing that was read (or failed) without a collection is left.
 */
import {
  type ComponentType,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ThemeProvider } from "../design/theme";
import type { OpenProblem } from "../ipc/bindings";
import { nextCollection } from "../ipc/collection-epoch";
import { followHealth } from "./collection-health";
import { followHeading } from "./follow-heading";

/** What the recovery screen gets from here. (Its own file is only imported when needed.) */
interface ScreenProps {
  problem: OpenProblem;
  onOpened: () => void;
}

export function RecoveryGate({ children }: { children: ReactNode }) {
  const [problem, setProblem] = useState<OpenProblem | null>(null);
  const [Screen, setScreen] = useState<ComponentType<ScreenProps> | null>(null);
  /** How often a profile was opened from the recovery screen. */
  const [opened, setOpened] = useState(0);
  const current = useRef<OpenProblem | null>(null);

  const settle = useCallback((next: OpenProblem | null) => {
    if (current.current !== null && next === null) {
      // Nobody down there heard `profile_switched`: it is all gone while the screen is up.
      nextCollection();
      setOpened((n) => n + 1);
    }
    current.current = next;
    setProblem(next);
    if (next === null) return;
    void import("../features/profiles/RecoveryScreen").then(
      (m) => {
        setScreen(() => m.default);
      },
      (error: unknown) => {
        console.error("frame: the recovery screen failed to load", error);
      },
    );
  }, []);

  useEffect(
    () =>
      followHealth(({ openProblem }) => {
        settle(openProblem);
      }),
    [settle],
  );

  // The pressed button went with the recovery screen: focus goes to the new screen's h1 (§4).
  useEffect(() => {
    if (opened > 0) return followHeading(document.body);
  }, [opened]);

  if (problem !== null && Screen !== null) {
    return (
      <ThemeProvider>
        <Screen
          problem={problem}
          onOpened={() => {
            settle(null);
          }}
        />
      </ThemeProvider>
    );
  }
  return <Fragment key={opened}>{children}</Fragment>;
}
