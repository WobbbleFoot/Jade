import { useId } from "react";
import { BUILT_IN_THEME_IDS } from "../../design/theme";
import { type GallerySection } from "./layout";
import { GALLERY_THEMES, type GalleryParams, galleryHref } from "./params";
import { GALLERY_SECTIONS, findSection } from "./registry";

const LINK = "text-ui text-accent-text underline-offset-2 hover:underline";

function SectionView({ section, params }: { section: GallerySection; params: GalleryParams }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-gallery-section={section.id}
      className={
        section.onPage === true
          ? "flex flex-col gap-4 px-6 py-2"
          : "flex flex-col gap-4 rounded-xl bg-grouped-row p-6"
      }
    >
      <h2 id={id} className="text-reading font-semibold text-label">
        <a href={galleryHref({ ...params, section: section.id })} className="hover:underline">
          {section.title}
        </a>
      </h2>
      {section.render()}
    </section>
  );
}

function ThemeLinks({ params }: { params: GalleryParams }) {
  return (
    <ul className="flex flex-wrap gap-3">
      {GALLERY_THEMES.map((theme) => (
        <li key={theme}>
          <a
            className={LINK}
            aria-current={theme === params.theme ? "page" : undefined}
            href={galleryHref({ ...params, theme })}
          >
            {theme}
          </a>
        </li>
      ))}
      {BUILT_IN_THEME_IDS.map((palette) => (
        <li key={palette}>
          <a
            className={LINK}
            aria-current={palette === params.palette ? "page" : undefined}
            href={galleryHref({ ...params, palette })}
          >
            {palette}
          </a>
        </li>
      ))}
      <li>
        <a className={LINK} href={galleryHref({ ...params, reduceMotion: !params.reduceMotion })}>
          {params.reduceMotion ? "allow motion" : "reduce motion"}
        </a>
      </li>
      <li>
        <a className={LINK} href={galleryHref({ ...params, compare: true })}>
          compare themes
        </a>
      </li>
    </ul>
  );
}

/** Light, dark and high-contrast side by side (semantic tokens resolve on <html>: one iframe each). */
function Compare({ params }: { params: GalleryParams }) {
  return (
    <main className="flex h-screen flex-col gap-3 bg-window p-4">
      <h1 className="text-tile-title font-semibold text-label">Theme comparison</h1>
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-3">
        {(["light", "dark", "light-hc"] as const).map((theme) => (
          <iframe
            key={theme}
            title={`Gallery in ${theme}`}
            src={galleryHref({ ...params, theme, compare: false })}
            className="h-full w-full rounded-lg border border-separator"
          />
        ))}
      </div>
    </main>
  );
}

export function Gallery({ params }: { params: GalleryParams }) {
  if (params.compare) return <Compare params={params} />;

  const single = findSection(params.section);
  if (single?.id === "frame") return <>{single.render()}</>;
  if (single) {
    return (
      <main className="min-h-screen bg-window p-8" data-gallery-ready>
        <h1 className="sr-only">{single.title}</h1>
        <SectionView section={single} params={params} />
      </main>
    );
  }

  const groups = [...new Set(GALLERY_SECTIONS.map((s) => s.group))];
  return (
    <div className="flex min-h-screen bg-window">
      <nav
        aria-label="Gallery sections"
        className="sticky top-0 h-screen w-56 shrink-0 overflow-y-auto border-e border-separator bg-sidebar p-4"
      >
        {groups.map((group) => (
          <div key={group} className="mb-4">
            <h2 className="mb-1 text-fine font-semibold text-label-2">{group}</h2>
            <ul className="flex flex-col gap-1">
              {GALLERY_SECTIONS.filter((s) => s.group === group).map((s) => (
                <li key={s.id}>
                  <a
                    className={LINK}
                    href={s.isolated ? galleryHref({ ...params, section: s.id }) : `#${s.id}`}
                  >
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-6 p-8" data-gallery-ready>
        <header className="flex flex-col gap-2">
          <h1 className="text-section-title text-label">Component gallery</h1>
          <ThemeLinks params={params} />
        </header>
        {GALLERY_SECTIONS.filter((s) => !s.isolated).map((s) => (
          <div key={s.id} id={s.id}>
            <SectionView section={s} params={params} />
          </div>
        ))}
      </main>
    </div>
  );
}
