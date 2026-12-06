//! Themed stock CSS at render time (STUDY-CARD-THEME, core half).
//!
//! The stock CSS reads its five colours from `--jade-card-*` custom properties that the card
//! frame sets from the app theme, with the old literals as `var()` fallbacks, so it looks the same
//! anywhere those properties are unset (real Anki, exports). A note type whose stored CSS is
//! still a shipped stock CSS byte for byte is shown with the current one: the swap happens where
//! core hands the CSS to rendering, never in storage, so rows, mtime, usn, `col.mod`, sync and
//! export are untouched (master decision, review round 1). Any other CSS renders as stored.

use super::stock::{IO_CSS, STOCK_CSS};

/// The stock CSS shipped from P02.06 (8ec0bc89) until STUDY-CARD-THEME, frozen byte for byte.
pub(crate) const STOCK_CSS_V1: &str = include_str!("stock_css_v1.css");

/// The shared matcher: the current stock CSS for `css` if it is a shipped stock CSS (`V1` or
/// `V1 + IO_CSS`), byte for byte; `None` for anything else. A later shipped version is added
/// here as another frozen file.
pub(crate) fn upgraded_stock_css(css: &str) -> Option<String> {
    let rest = css.strip_prefix(STOCK_CSS_V1)?;
    if rest.is_empty() {
        Some(STOCK_CSS.to_owned())
    } else if rest == IO_CSS {
        Some(format!("{STOCK_CSS}{IO_CSS}"))
    } else {
        None
    }
}

/// The CSS to render for a note type whose stored CSS is `css`.
pub(crate) fn css_for_render(css: &str) -> String {
    upgraded_stock_css(css).unwrap_or_else(|| css.to_owned())
}
