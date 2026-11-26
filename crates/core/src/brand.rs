//! Product identity. The app name lives **only** here (and the mirrored `app/src/config/brand.ts`,
//! checked by a test against the generated bindings). Never use "Anki" in any of these.

/// User-visible product name.
pub const APP_NAME: &str = "Athena";

/// Reverse-DNS bundle identifier (owner-controlled GitHub namespace, OPEN_QUESTIONS Q5).
pub const APP_ID: &str = "io.github.wobbblefoot.athena";

/// Internal project codename. Never shown in the shipped UI.
pub const PROJECT_NAME: &str = "Project Hercules";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brand_never_mentions_anki() {
        for value in [APP_NAME, APP_ID, PROJECT_NAME] {
            assert!(
                !value.to_lowercase().contains("anki"),
                "{value} mentions Anki"
            );
        }
    }
}
