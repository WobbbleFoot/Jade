//! Cloze deletions (ANALYSIS §13 RULE).
//!
//! Owner: templates (P02.04). Contract: master.

use std::collections::BTreeSet;

use crate::error::Result;

/// Distinct cloze numbers in `text` (`{{c1::…}}`, `{{c1,2::…}}`, nested).
pub fn cloze_ordinals(text: &str) -> BTreeSet<u16> {
    let _ = text;
    BTreeSet::new() // STUB(P02.04)
}

/// Question-side HTML for cloze `ord` (exact span markup of §13).
pub fn render_cloze_question(text: &str, ord: u16) -> Result<String> {
    crate::stub!("P02.04", text, ord)
}

/// Answer-side HTML for cloze `ord`.
pub fn render_cloze_answer(text: &str, ord: u16) -> Result<String> {
    crate::stub!("P02.04", text, ord)
}

/// Only the active cloze answers (type-in, `cloze-only`).
pub fn cloze_only(text: &str, ord: u16) -> Result<String> {
    crate::stub!("P02.04", text, ord)
}
