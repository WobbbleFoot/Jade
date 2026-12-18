//! Build-time feature switches (V1-HIDE-a, A-V1-NO-SYNC-PLUGINS). v1 ships without sync and
//! custom plugins; their code stays compiled and tested, and every way in is closed here while the
//! flag is off:
//!
//! * [`guard`] wraps the app's invoke handler and refuses the feature's commands with
//!   `NotImplemented` ("<feature> is not in this build", details `{ "feature": … }`);
//! * no capability file grants them: [`Features::runtime_grants`] lists what `run()` adds with
//!   `add_capability` at launch for a feature that is on (least privilege: off = never granted);
//! * the native menu leaves out File › Sync, Help › Help and Help › Keyboard Shortcuts
//!   (`shell::menu::layout_for`; A-V1-GAPS hides the last two: they have no screen in v1);
//! * the shell registers `jade-plugin://` only when plugins are on ([`Features::schemes`]).
//!
//! The flag is `app/src/platform/features.json`, read at compile time here and imported by the
//! frontend (`platform/features.ts`). It is never a setting or a collection key, so a synced or
//! imported config cannot turn a feature back on. A file that does not parse ships all off.

use std::sync::OnceLock;

use jade_core::{AppError, AppErrorKind};
use serde::Deserialize;
use tauri::Runtime;
use tauri::ipc::{CapabilityBuilder, Invoke};

use crate::protocols::csp::{PLUGIN_SCHEME, PROTOCOL_SCHEMES};

/// The flag file, shared with the frontend.
const FEATURES_JSON: &str = include_str!("../../src/platform/features.json");

/// A feature v1 can ship without.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Feature {
    Sync,
    Plugins,
    /// The Help menu's `{app} Help` item (A-V1-GAPS: no help content in v1).
    Help,
    /// The Keyboard Shortcuts sheet item (A-V1-GAPS: hidden in v1).
    Shortcuts,
}

impl Feature {
    /// The key in `features.json` (and in a refusal's details).
    pub const fn name(self) -> &'static str {
        match self {
            Feature::Sync => "sync",
            Feature::Plugins => "plugins",
            Feature::Help => "help",
            Feature::Shortcuts => "shortcuts",
        }
    }

    /// The feature an app command belongs to, if any. Sync: every `sync_*` command and the
    /// background close sync; plugins: every `plugins_*` command.
    pub fn of_command(command: &str) -> Option<Feature> {
        if command.starts_with("sync_") || command == "windows_close_sync_background" {
            Some(Feature::Sync)
        } else if command.starts_with("plugins_") {
            Some(Feature::Plugins)
        } else {
            None
        }
    }
}

/// Which features this build ships.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Features {
    pub sync: bool,
    pub plugins: bool,
    pub help: bool,
    pub shortcuts: bool,
}

/// A capability `run()` adds at launch for a feature that is on: `permissions` (app `cmds-*`
/// sets from `permissions/command-groups.toml`) for the `windows` labels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Grant {
    pub identifier: &'static str,
    pub windows: &'static [&'static str],
    pub permissions: &'static [&'static str],
}

impl Grant {
    /// The capability Tauri's runtime authority takes.
    pub fn capability(&self) -> CapabilityBuilder {
        let mut cap = CapabilityBuilder::new(self.identifier).windows(self.windows.iter().copied());
        for permission in self.permissions {
            cap = cap.permission(*permission);
        }
        cap
    }
}

/// Every feature grant. Account and plugin commands are for main and Settings; hiding main for
/// its close sync is main's alone.
const GRANTS: [(Feature, Grant); 3] = [
    (
        Feature::Sync,
        Grant {
            identifier: "feature-sync",
            windows: &["main", "settings"],
            permissions: &["cmds-sync"],
        },
    ),
    (
        Feature::Sync,
        Grant {
            identifier: "feature-sync-close",
            windows: &["main"],
            permissions: &["cmds-sync-close"],
        },
    ),
    (
        Feature::Plugins,
        Grant {
            identifier: "feature-plugins",
            windows: &["main", "settings"],
            permissions: &["cmds-plugins"],
        },
    ),
];

impl Features {
    pub const ALL_ON: Features = Features {
        sync: true,
        plugins: true,
        help: true,
        shortcuts: true,
    };
    pub const ALL_OFF: Features = Features {
        sync: false,
        plugins: false,
        help: false,
        shortcuts: false,
    };

    /// Parses a flag file. Anything but exactly `{ "sync", "plugins", "help", "shortcuts": bool }` ships every
    /// feature off: a broken file must never turn one on.
    pub fn parse(json: &str) -> Features {
        // Through an object first: serde also takes a struct from an array (`[true, true]`).
        serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(json)
            .and_then(|map| serde_json::from_value(serde_json::Value::Object(map)))
            .unwrap_or_else(|err| {
                eprintln!("features.json is invalid ({err}); every optional feature is off");
                Features::ALL_OFF
            })
    }

    /// Whether this build ships `feature`.
    pub const fn enabled(self, feature: Feature) -> bool {
        match feature {
            Feature::Sync => self.sync,
            Feature::Plugins => self.plugins,
            Feature::Help => self.help,
            Feature::Shortcuts => self.shortcuts,
        }
    }

    /// The switched-off feature `command` belongs to, if any: the guard refuses it.
    pub fn off_for(self, command: &str) -> Option<Feature> {
        Feature::of_command(command).filter(|f| !self.enabled(*f))
    }

    /// The capabilities `run()` adds at launch for the features that are on.
    pub fn runtime_grants(self) -> Vec<Grant> {
        GRANTS
            .iter()
            .filter(|(f, _)| self.enabled(*f))
            .map(|(_, g)| *g)
            .collect()
    }

    /// The custom protocols the shell registers: all of them, less `jade-plugin` while plugins
    /// are off.
    pub fn schemes(self) -> Vec<&'static str> {
        PROTOCOL_SCHEMES
            .into_iter()
            .filter(|s| self.plugins || *s != PLUGIN_SCHEME)
            .collect()
    }
}

/// The features of this build (`features.json`, parsed once).
pub fn shipped() -> Features {
    static SHIPPED: OnceLock<Features> = OnceLock::new();
    *SHIPPED.get_or_init(|| Features::parse(FEATURES_JSON))
}

/// The error a switched-off feature's command answers with.
pub fn refusal(feature: Feature) -> AppError {
    let name = feature.name();
    AppError::new(
        AppErrorKind::NotImplemented,
        format!("{name} is not in this build"),
    )
    .with_details(serde_json::json!({ "feature": name }))
}

/// Wraps the app's invoke handler: a command of a switched-off feature is answered with
/// [`refusal`] and never reaches its handler. Behind Tauri's access control, which already
/// denies it (no capability grants it while off), so this is the second barrier.
pub fn guard<R, H>(
    features: Features,
    handler: H,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static
where
    R: Runtime,
    H: Fn(Invoke<R>) -> bool + Send + Sync + 'static,
{
    move |invoke| match features.off_for(invoke.message.command()) {
        Some(feature) => {
            invoke.resolver.reject(refusal(feature));
            true
        }
        None => handler(invoke),
    }
}

#[cfg(test)]
mod tests;
