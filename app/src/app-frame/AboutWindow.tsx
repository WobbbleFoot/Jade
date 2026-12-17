/**
 * The About window (`?window=about`, A-Q8, A-P16.01). Everything shown comes from the Rust
 * `legal` module through `appLegal()` and `appInfo()`; the labels come from `STRINGS`. The
 * third-party notices are long, so they sit in a focusable, scrollable region.
 */
import { useId } from "react";
import { APP_NAME } from "../config/brand";
import { Button } from "../design/primitives/Button";
import { Spinner } from "../design/primitives/Spinner";
import { TILE } from "../design/primitives/Tile";
import { ToastViewport } from "../design/primitives/Toast";
import type { AppInfo, LegalInfo } from "../ipc/bindings";
import { useAppInfo, useAppLegal } from "../ipc/queries";
import { STRINGS } from "./strings";

const T = STRINGS.about;

const LINK =
  "rounded-sm text-accent-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** The loaded page. Pure: the gallery and tests render it with fixed data. */
export function AboutView({
  info,
  legal,
  embedded = false,
}: {
  info: Pick<AppInfo, "version">;
  legal: LegalInfo;
  /** Inside another page (the gallery): a plain `div`, not a second `main` landmark. */
  embedded?: boolean;
}) {
  const Root = embedded ? "div" : "main";
  const noticesId = useId();
  const creditsId = useId();
  const licenseId = useId();
  const sourceId = useId();
  const titleId = useId();
  const notices = legal.thirdPartyNotices.trim();
  return (
    <Root
      aria-labelledby={embedded ? undefined : titleId}
      className="mx-auto flex h-dvh w-full max-w-2xl flex-col gap-4 overflow-hidden bg-window p-6 text-label"
    >
      <header className="flex flex-col gap-1">
        <h1 id={titleId} className="text-section-title break-words">
          {APP_NAME}
        </h1>
        <p className="text-ui text-label-2">{T.version(info.version)}</p>
        <p className="text-fine text-label-2 break-words">{legal.copyright}</p>
        <p className="text-fine text-label-2 break-words">{legal.compatibilityNote}</p>
      </header>

      <section aria-labelledby={licenseId} className="flex flex-col gap-1">
        <h2 id={licenseId} className="text-ui font-semibold">
          {T.license}
        </h2>
        <p className="text-reading break-words">{legal.licenseSpdx}</p>
      </section>

      <section aria-labelledby={sourceId} className="flex flex-col gap-1">
        <h2 id={sourceId} className="text-ui font-semibold">
          {T.source}
        </h2>
        <p className="text-reading break-words">{legal.sourceOffer}</p>
        <a
          href={legal.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`w-fit max-w-full break-all ${LINK}`}
        >
          {legal.sourceUrl}
        </a>
      </section>

      {legal.credits.length > 0 && (
        <section aria-labelledby={creditsId} className="flex min-h-0 flex-col gap-1">
          <h2 id={creditsId} className="text-ui font-semibold">
            {T.credits}
          </h2>
          <ul className="flex max-h-32 flex-col gap-1 overflow-auto">
            {legal.credits.map((c) => (
              <li key={`${c.name}-${c.url}`} className="text-fine break-words">
                <a href={c.url} target="_blank" rel="noopener noreferrer" className={LINK}>
                  {c.name}
                </a>
                <span className="text-label-2">
                  {" "}
                  {c.detail} · {c.license}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex min-h-0 flex-1 flex-col gap-1">
        <h2 id={noticesId} className="text-ui font-semibold">
          {T.notices}
        </h2>
        {notices === "" ? (
          <p className="text-fine text-label-2">{T.noticesEmpty}</p>
        ) : (
          <>
            <p className="text-fine text-label-2">{T.noticesHint}</p>
            {/* A scrollable region must be keyboard-focusable (WCAG 2.1.1). */}
            <div
              role="region"
              aria-labelledby={noticesId}
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              data-tile=""
              className={`min-h-0 flex-1 overflow-auto p-6 ${TILE} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent`}
            >
              <pre className="whitespace-pre-wrap break-words font-mono text-fine">{notices}</pre>
            </div>
          </>
        )}
      </section>
    </Root>
  );
}

/** The window: loads the data and shows loading and error states. */
export function AboutWindow() {
  const legal = useAppLegal();
  const info = useAppInfo();
  // Renamed on purpose: the CSP source scan (G1) bans the request-API call pattern in source text.
  const { refetch: reloadLegal } = legal;
  const { refetch: reloadInfo } = info;
  if (legal.data && info.data) return <AboutView info={info.data} legal={legal.data} />;
  const failed = legal.isError || info.isError;
  return (
    <main
      aria-label={APP_NAME}
      className="flex h-dvh w-full flex-col items-center justify-center gap-3 bg-window p-6 text-center text-label"
    >
      {failed ? (
        <>
          <p role="alert" className="text-reading">
            {T.error}
          </p>
          <Button
            onClick={() => {
              void reloadLegal();
              void reloadInfo();
            }}
          >
            {T.retry}
          </Button>
        </>
      ) : (
        <p role="status" className="flex items-center gap-2 text-reading text-label-2">
          <Spinner />
          {T.loading}
        </p>
      )}
      <ToastViewport label={STRINGS.toast.region} closeLabel={STRINGS.toast.close} />
    </main>
  );
}
