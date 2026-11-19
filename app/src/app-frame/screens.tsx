/**
 * The main window's screens. Today, Decks, Browse and Stats are placeholders until their owners
 * (ui-study, ui-authoring) replace them; About shows what the core reports (the former start
 * page, P00.06).
 */
import { CalendarCheck, ChartColumn, Layers, Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { APP_NAME } from "../config/brand";
import { EmptyState } from "../design/primitives/EmptyState";
import { Spinner } from "../design/primitives/Spinner";
import { type AppInfo, commands } from "../ipc/bindings";
import type { ScreenId } from "./navigation";
import { STRINGS } from "./strings";

export const SCREEN_ICONS: Readonly<Record<Exclude<ScreenId, "about">, ReactNode>> = {
  today: <CalendarCheck aria-hidden="true" />,
  decks: <Layers aria-hidden="true" />,
  browse: <Search aria-hidden="true" />,
  stats: <ChartColumn aria-hidden="true" />,
};

type InfoState =
  { status: "loading" } | { status: "ok"; info: AppInfo } | { status: "error"; message: string };

/** About / diagnostics: the app and core versions from `app_info`. */
export function AboutView() {
  const [state, setState] = useState<InfoState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    commands.appInfo().then(
      (info) => {
        if (!cancelled) setState({ status: "ok", info });
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: "error", message: String(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="flex min-h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <h2 className="text-large-title text-label">{APP_NAME}</h2>
      {state.status === "loading" && (
        <p aria-busy="true" className="flex items-center gap-2 text-body text-label-2">
          <Spinner />
          {STRINGS.about.loading}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className="text-body text-danger-text">
          {STRINGS.about.error(state.message)}
        </p>
      )}
      {state.status === "ok" && (
        <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-body">
          <dt className="text-end text-label-2">{STRINGS.about.version}</dt>
          <dd className="text-start font-mono text-label">{state.info.version}</dd>
          <dt className="text-end text-label-2">{STRINGS.about.core}</dt>
          <dd className="text-start font-mono text-label">{state.info.coreVersion}</dd>
          <dt className="text-end text-label-2">{STRINGS.about.platform}</dt>
          <dd className="text-start font-mono text-label">{state.info.platform}</dd>
        </dl>
      )}
    </section>
  );
}

/** Stand-in for a screen its owner hasn't built yet. */
export function PlaceholderScreen({ screen }: { screen: Exclude<ScreenId, "about"> }) {
  return (
    <EmptyState
      icon={SCREEN_ICONS[screen]}
      title={STRINGS.screens[screen]}
      description={STRINGS.placeholders[screen]}
    />
  );
}

export function Screen({ screen }: { screen: ScreenId }) {
  return screen === "about" ? <AboutView /> : <PlaceholderScreen screen={screen} />;
}
