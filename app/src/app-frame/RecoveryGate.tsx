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
import { commands, events, type OpenProblem } from "../ipc/bindings";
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
    if (current.current !== null && next === null) setOpened((n) => n + 1);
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

  useEffect(() => {
    let live = true;
    /** The event is newer than an answer that is still on its way. */
    let told = false;
    void commands.profilesHealth().then(
      (r) => {
        if (live && !told && r.status === "ok") settle(r.data.openProblem);
      },
      () => undefined,
    );
    const listening = events.collectionHealth.listen(({ payload }) => {
      told = true;
      if (live) settle(payload.openProblem);
    });
    // Rejects outside Tauri (a plain browser): nothing changes there.
    listening.catch(() => undefined);
    return () => {
      live = false;
      // `stop` is async inside, so its result is awaited here for the catch.
      void listening.then((stop: () => unknown) => stop()).catch(() => undefined);
    };
  }, [settle]);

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
