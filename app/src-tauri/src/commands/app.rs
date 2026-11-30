//! App-level commands (owner: platform).

use serde::Serialize;
use specta::Type;

/// Static information about the running app, shown in About and diagnostics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// Product name (`brand::APP_NAME`).
    pub name: String,
    /// App (shell) version.
    pub version: String,
    /// `athena-core` version.
    pub core_version: String,
    /// Operating system: `macos`, `windows`, `linux`, `ios` or `android`.
    pub platform: String,
}

/// Builds the [`AppInfo`] for this binary.
pub fn current_app_info() -> AppInfo {
    AppInfo {
        name: athena_core::brand::APP_NAME.to_owned(),
        version: env!("CARGO_PKG_VERSION").to_owned(),
        core_version: athena_core::CORE_VERSION.to_owned(),
        platform: std::env::consts::OS.to_owned(),
    }
}

/// Returns static information about the running app.
#[tauri::command]
#[specta::specta]
pub fn app_info() -> AppInfo {
    current_app_info()
}

/// A credited upstream work (About window).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CreditInfo {
    pub name: String,
    pub detail: String,
    pub license: String,
    pub url: String,
}

/// Licence, source offer, credits and third-party notices for the About window (P16.01).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LegalInfo {
    /// SPDX id of the app's licence.
    pub license_spdx: String,
    /// AGPL source-offer sentence.
    pub source_offer: String,
    /// Where the Corresponding Source lives.
    pub source_url: String,
    pub copyright: String,
    /// Factual "imports Anki files / not affiliated" statement.
    pub compatibility_note: String,
    pub credits: Vec<CreditInfo>,
    /// Generated third-party notices (Markdown).
    pub third_party_notices: String,
}

/// Builds the [`LegalInfo`] from `shell::legal`.
pub fn current_legal_info() -> LegalInfo {
    use crate::shell::legal;
    LegalInfo {
        license_spdx: legal::LICENSE_SPDX.to_owned(),
        source_offer: legal::source_offer(),
        source_url: legal::SOURCE_URL.to_owned(),
        copyright: legal::COPYRIGHT.to_owned(),
        compatibility_note: legal::COMPATIBILITY_NOTE.to_owned(),
        credits: legal::CREDITS
            .iter()
            .map(|c| CreditInfo {
                name: c.name.to_owned(),
                detail: c.detail.to_owned(),
                license: c.license.to_owned(),
                url: c.url.to_owned(),
            })
            .collect(),
        third_party_notices: legal::THIRD_PARTY_NOTICES.to_owned(),
    }
}

/// Licence and credits for the About window.
#[tauri::command]
#[specta::specta]
pub fn app_legal() -> LegalInfo {
    current_legal_info()
}

/// Deep links that arrived before the UI was listening (first-launch file arguments), and
/// marks the UI ready so later links arrive as `deep_link` events (P09.06). Call once on start.
#[tauri::command]
#[specta::specta]
pub fn app_take_deep_links(
    pending: tauri::State<'_, crate::shell::open::PendingLinks>,
) -> Vec<String> {
    pending.take()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_legal_exposes_shell_legal() {
        let info = current_legal_info();
        assert_eq!(info.license_spdx, "AGPL-3.0-or-later");
        assert!(info.source_offer.contains(&info.source_url));
        assert!(info.credits.iter().any(|c| c.name.starts_with("FSRS")));
        assert!(info.third_party_notices.contains("## Licence texts"));
    }

    #[test]
    fn app_info_reports_brand_and_versions() {
        let info = current_app_info();
        assert_eq!(info.name, athena_core::brand::APP_NAME);
        assert_eq!(info.core_version, athena_core::CORE_VERSION);
        assert_eq!(info.platform, std::env::consts::OS);
    }
}
