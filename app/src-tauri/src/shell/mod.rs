//! The native shell (P09.05): the action catalogue and shortcut table, the native menu bar and
//! the window manager. DESIGN_SYSTEM §4 and §6.

pub mod actions;
pub mod capability_lock;
pub mod carriers;
pub mod close;
pub mod dropped;
#[cfg(test)]
pub(crate) mod frame_ipc;
pub(crate) mod ipc_bootstrap;
pub mod legal;
pub mod media_permission;
pub mod menu;
#[cfg(desktop)]
pub mod moving;
pub mod navigation;
pub mod open;
#[cfg(target_os = "linux")]
pub mod sound_plugins;
pub mod webrtc;
#[cfg(target_os = "linux")]
pub mod window_size;
// Not on macOS: only `examples/webrtc_probe.rs` runs it there.
#[cfg(test)]
mod card_media_proof;
#[cfg(test)]
mod script_sandbox_proof;
#[cfg(all(test, any(windows, target_os = "linux")))]
mod webrtc_harness;
#[cfg(test)]
mod webrtc_proof;
#[cfg(test)]
mod webview_proof;
#[cfg(test)]
mod window_proof;
pub mod windows;

#[cfg(all(test, any(windows, target_os = "linux")))]
use crate::protocols;

/// The two shortcut/menu flavours of DESIGN_SYSTEM §6: macOS (⌘, full App menu) and everything
/// else (Ctrl).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Mac,
    Other,
}

impl Os {
    /// The flavour of the running binary.
    pub const fn current() -> Os {
        if cfg!(target_os = "macos") {
            Os::Mac
        } else {
            Os::Other
        }
    }
}
