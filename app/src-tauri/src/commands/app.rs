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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_brand_and_versions() {
        let info = current_app_info();
        assert_eq!(info.name, "Athena");
        assert_eq!(info.core_version, athena_core::CORE_VERSION);
        assert_eq!(info.platform, std::env::consts::OS);
    }
}
