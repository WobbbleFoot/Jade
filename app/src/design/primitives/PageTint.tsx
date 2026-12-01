/**
 * The page tint (DESIGN_SYSTEM §2.1): one still, decorative layer behind everything in a window.
 * Put it first inside the window's root, which must be `relative isolate` and paint the page
 * colour (`bg-window`) itself. Nothing between the root and the screens may paint an opaque
 * fill, or the tint is hidden there. Its colours and strength are tokens (`--tint-*`); it is off
 * under increased contrast and in themes that set no tint.
 */
export function PageTint() {
  return (
    <div
      aria-hidden="true"
      data-page-tint=""
      // Mirrored in RTL so the "top start corner" colour stays at the start.
      className="absolute inset-0 -z-10 bg-page-tint rtl:-scale-x-100"
    />
  );
}
