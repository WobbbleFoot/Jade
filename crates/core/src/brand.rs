//! Product identity. The app name lives **only** here (and the mirrored `app/src/config/brand.ts`,
//! checked by a test against the generated bindings). Never use "Anki" in any of these.

/// User-visible product name.
pub const APP_NAME: &str = "Jade";

/// Reverse-DNS bundle identifier (owner-controlled GitHub namespace, OPEN_QUESTIONS Q5).
pub const APP_ID: &str = "io.github.wobbblefoot.athena";

#[cfg(test)]
mod tests {
    use super::*;

    /// The one place the product name is written as a literal in a test (A-NAME-JADE). Everything
    /// else (conf files, plist, About, i18n, server text) is checked against `APP_NAME`.
    #[test]
    fn product_name_is_jade_and_the_id_is_unchanged_in_part_a() {
        assert_eq!(APP_NAME, "Jade");
        assert_eq!(APP_ID, "io.github.wobbblefoot.athena");
    }

    #[test]
    fn brand_never_mentions_anki() {
        for value in [APP_NAME, APP_ID] {
            assert!(
                !value.to_lowercase().contains("anki"),
                "{value} mentions Anki"
            );
        }
    }
}
