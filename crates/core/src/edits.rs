//! Saving only what a screen changed (DECK-SAVE-KEEPS).

/// Copies into `$current` each field of `$edited` that differs from `$base`, the value the screen
/// started from; the others keep what is stored now. Every field of the struct must be named, so
/// a new one can't be forgotten here.
macro_rules! apply_edits {
    ($ty:ident { $($field:ident),+ $(,)? }, $edited:expr, $base:expr => $current:expr) => {{
        let $ty { $($field),+ } = $edited;
        $(if $field != $base.$field {
            $current.$field = $field;
        })+
    }};
}
pub(crate) use apply_edits;
