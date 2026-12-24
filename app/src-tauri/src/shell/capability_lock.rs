//! Capability lock (P15.03 F5): app commands are denied to a window unless one of its
//! capabilities grants them through a `cmds-*` set in `permissions/command-groups.toml`.
//! These tests read the same files Tauri's build reads and resolve them per window, so a new
//! command, a new window or a widened grant fails here until it is assigned on purpose.

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::{BTreeMap, BTreeSet};
    use std::path::Path;

    use serde_json::Value;

    use crate::commands::windows::WindowKind;
    use crate::features::Features;
    use crate::shell::windows::label;

    pub(crate) type Set = BTreeSet<String>;

    /// Every command in the registry (the same text `build.rs` declares to Tauri).
    pub(crate) fn registry() -> Set {
        let src = include_str!("../commands/mod.rs");
        let body = src
            .split("collect_commands![")
            .nth(1)
            .and_then(|rest| rest.split(']').next())
            .unwrap();
        body.lines()
            .map(|l| l.trim().trim_end_matches(','))
            .filter(|l| !l.is_empty() && !l.starts_with("//"))
            .filter_map(|l| l.rsplit("::").next().map(str::to_owned))
            .collect()
    }

    /// `cmds-<group>` -> commands (snake_case), from the generated one-set-per-block TOML.
    fn groups() -> BTreeMap<String, Set> {
        let toml = include_str!("../../permissions/command-groups.toml");
        let mut out = BTreeMap::new();
        let mut id = String::new();
        for line in toml.lines() {
            if let Some(v) = line.strip_prefix("identifier = ") {
                id = v.trim_matches('"').to_owned();
            } else if let Some(v) = line.strip_prefix("permissions = [") {
                let cmds = v
                    .trim_end_matches(']')
                    .split(',')
                    .map(|p| {
                        let p = p.trim().trim_matches('"');
                        p.strip_prefix("allow-").expect(p).replace('-', "_")
                    })
                    .collect();
                out.insert(std::mem::take(&mut id), cmds);
            }
        }
        out
    }

    /// Window label -> commands it can call with `features`: every capability file plus the
    /// grants `run()` adds at launch for the features that are on (V1-HIDE-a).
    pub(crate) fn per_window_with(features: Features) -> BTreeMap<String, Set> {
        let groups = groups();
        let mut out = per_window();
        for grant in features.runtime_grants() {
            for w in grant.windows {
                let cmds = out.entry((*w).to_owned()).or_default();
                for p in grant.permissions {
                    cmds.extend(
                        groups
                            .get(*p)
                            .unwrap_or_else(|| panic!("unknown set {p}"))
                            .clone(),
                    );
                }
            }
        }
        out
    }

    /// Window label -> commands it can call, resolved from every capability file.
    pub(crate) fn per_window() -> BTreeMap<String, Set> {
        let groups = groups();
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut out: BTreeMap<String, Set> = BTreeMap::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let cap: Value =
                serde_json::from_str(&std::fs::read_to_string(entry.unwrap().path()).unwrap())
                    .unwrap();
            for w in cap["windows"].as_array().unwrap() {
                let cmds = out.entry(w.as_str().unwrap().to_owned()).or_default();
                for p in cap["permissions"].as_array().unwrap() {
                    let Some(p) = p.as_str() else { continue };
                    if p.starts_with("cmds-") {
                        cmds.extend(
                            groups
                                .get(p)
                                .unwrap_or_else(|| panic!("unknown set {p}"))
                                .clone(),
                        );
                    } else if let Some(name) = p.strip_prefix("allow-") {
                        cmds.insert(name.replace('-', "_"));
                    }
                }
            }
        }
        out
    }

    #[test]
    fn every_command_is_in_a_group_and_every_group_command_exists() {
        let all = registry();
        assert!(all.len() > 100);
        let grouped: Set = groups().into_values().flatten().collect();
        let unassigned: Vec<_> = all.difference(&grouped).collect();
        assert!(
            unassigned.is_empty(),
            "add these commands to a set in permissions/command-groups.toml: {unassigned:?}"
        );
        let stale: Vec<_> = grouped.difference(&all).collect();
        assert!(stale.is_empty(), "sets name unknown commands: {stale:?}");
    }

    /// Main can call every command of the features this build ships, and nothing of the ones
    /// it does not (V1-HIDE-a): no capability file grants a sync or plugin command.
    #[test]
    fn main_can_call_every_command_except_the_switched_off_features() {
        let shipped = crate::features::shipped();
        let expected: Set = registry()
            .into_iter()
            .filter(|c| shipped.off_for(c).is_none())
            .collect();
        assert_eq!(per_window_with(shipped)["main"], expected);
        let off = per_window_with(Features::ALL_OFF);
        for cmd in [
            "sync_status",
            "sync_login",
            "windows_close_sync_background",
            "plugins_list",
            "plugins_install",
        ] {
            for (w, cmds) in &off {
                assert!(
                    !cmds.contains(cmd),
                    "{w} can call {cmd} with the feature off"
                );
            }
        }
        assert!(off["main"].contains("app_info") && off["settings"].contains("export_backup_now"));
    }

    /// The all-on twin of the test above: with every feature on, main can call everything.
    #[test]
    fn every_window_has_a_command_capability_and_main_can_call_everything() {
        let windows = per_window_with(Features::ALL_ON);
        let all = registry();
        assert_eq!(windows["main"], all, "main = every command the UI may use");
        for kind in WindowKind::ALL {
            let w = windows.get(label(kind)).unwrap_or_else(|| {
                panic!(
                    "window {} has no command capability (commands-*.json)",
                    label(kind)
                )
            });
            assert!(w.contains("app_info"), "{kind:?} lost the base group");
        }
        let known: Set = WindowKind::ALL.map(|k| label(k).to_owned()).into();
        let granted: Set = windows.keys().cloned().collect();
        assert_eq!(
            granted, known,
            "capabilities target unknown or missing windows"
        );
        // Every set is used by some window, so a set cannot rot unreferenced.
        let used: Set = windows.into_values().flatten().collect();
        assert_eq!(used, all);
    }

    /// The stats window (and every secondary window) cannot replace or import a collection,
    /// switch or delete profiles, or reach destructive maintenance.
    #[test]
    fn secondary_windows_cannot_call_main_only_commands() {
        for features in [crate::features::shipped(), Features::ALL_ON] {
            secondary_windows_cannot_call_main_only_commands_with(features);
        }
    }

    fn secondary_windows_cannot_call_main_only_commands_with(features: Features) {
        let windows = per_window_with(features);
        let main_only = |c: &str| {
            c.starts_with("import_")
                || c.starts_with("profiles_")
                || c.starts_with("maintenance_")
                || c.starts_with("media_") && c != "media_add_file"
                || [
                    "export_colpkg",
                    "app_take_deep_links",
                    "menu_set_undo_labels",
                    "decks_remove",
                    "tags_remove",
                    "windows_close_sync_background",
                ]
                .contains(&c)
        };
        for (w, cmds) in &windows {
            if w == "main" {
                continue;
            }
            let leaked: Vec<_> = cmds.iter().filter(|c| main_only(c)).collect();
            assert!(leaked.is_empty(), "{w} can call main-only {leaked:?}");
        }
        let stats = &windows["stats"];
        for denied in [
            "import_colpkg",
            "import_apkg",
            "profiles_remove",
            "sync_full",
        ] {
            assert!(!stats.contains(denied), "stats can call {denied}");
        }
        assert!(stats.contains("stats_graphs"));
        // Account, plugin and backup commands belong to Settings alone.
        for (w, cmds) in &windows {
            if w == "main" || w == "settings" {
                continue;
            }
            let leaked: Vec<_> = cmds
                .iter()
                .filter(|c| {
                    c.starts_with("sync_")
                        || c.starts_with("plugins_")
                        || c.starts_with("export_backup")
                })
                .collect();
            assert!(leaked.is_empty(), "{w} can call settings-only {leaked:?}");
        }
    }

    /// BROWSE-WIRE: Card Info on Browse's selected row reads one card's figures (`cmds-stats-card`),
    /// so Browse holds that and none of the other statistics.
    #[test]
    fn card_info_figures_reach_only_the_windows_that_show_card_info() {
        let holders = |cmd: &str| -> Vec<String> {
            per_window()
                .into_iter()
                .filter(|(_, cmds)| cmds.contains(cmd))
                .map(|(w, _)| w)
                .collect()
        };
        assert_eq!(
            holders("stats_card"),
            ["browse", "card-info", "main", "stats"]
        );
        assert_eq!(holders("stats_graphs"), ["main", "stats"]);
    }

    /// SEC-CARD-NET (audit F5, least privilege): LaTeX generation runs external programs, and no
    /// screen asks for it yet. Main holds every command; Add and Browse get theirs back with the
    /// screen that needs it (GRANTS-TRIM; generation follows an add or save, ANKI_ANALYSIS §14).
    #[test]
    fn latex_generation_only_in_main() {
        for features in [crate::features::shipped(), Features::ALL_ON] {
            for (w, cmds) in per_window_with(features) {
                assert_eq!(cmds.contains("notes_generate_latex"), w == "main", "{w}");
            }
        }
        assert!(groups()["cmds-latex"].contains("notes_generate_latex"));
        assert!(!groups()["cmds-notes"].contains("notes_generate_latex"));
    }

    /// DROP-MEDIA: adding dropped files belongs to the windows with a note editor, and the others
    /// (Settings, Stats, ...) cannot ask for a file dropped on them.
    #[test]
    fn dropped_files_only_reach_the_windows_that_edit_notes() {
        for (w, cmds) in per_window() {
            let edits_notes = ["main", "add", "browse"].contains(&w.as_str());
            assert_eq!(
                cmds.contains("editor_add_dropped_media"),
                edits_notes,
                "{w}"
            );
        }
    }

    /// SYNC-ON-CLOSE-P: the main window destroys itself after its close sync (the JS side holds
    /// every close), so main holds `core:window:allow-destroy`. No other capability may: a
    /// secondary window has no close sync and needs no way around its own close request.
    #[test]
    fn window_destroy_is_granted_to_main_only() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut holders = Set::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let cap: Value =
                serde_json::from_str(&std::fs::read_to_string(entry.unwrap().path()).unwrap())
                    .unwrap();
            let grants = cap["permissions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p.as_str() == Some("core:window:allow-destroy"));
            if grants {
                for w in cap["windows"].as_array().unwrap() {
                    holders.insert(w.as_str().unwrap().to_owned());
                }
            }
        }
        assert_eq!(holders, Set::from(["main".to_owned()]));
    }

    /// ASK-BEFORE-LOSING: a page with unsaved work holds its window's close, and asks again to
    /// close once the user agreed (`app/src/platform/leave.ts`). Exactly the windows whose page
    /// does that may. Closing is only a request: another window's own guard still sees it, and
    /// destroying stays main's alone (above).
    #[test]
    fn window_close_is_granted_to_the_windows_that_ask_before_losing_work() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut holders = Set::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let cap: Value =
                serde_json::from_str(&std::fs::read_to_string(entry.unwrap().path()).unwrap())
                    .unwrap();
            let grants = cap["permissions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p.as_str() == Some("core:window:allow-close"));
            if grants {
                for w in cap["windows"].as_array().unwrap() {
                    holders.insert(w.as_str().unwrap().to_owned());
                }
            }
        }
        let expected = ["main", "add", "browse", "deck-options", "note-types"].map(str::to_owned);
        assert_eq!(holders, Set::from(expected));
    }

    /// OPTIONS-WINDOW b: only main and the windows Quit asks may drop a quit.
    #[test]
    fn only_the_windows_quit_asks_may_cancel_it() {
        let mut expected: Set = crate::shell::close::ASKED
            .map(|k| label(k).to_owned())
            .into();
        expected.insert("main".to_owned());
        let holders: Set = per_window()
            .into_iter()
            .filter(|(_, cmds)| cmds.contains("windows_cancel_quit"))
            .map(|(w, _)| w)
            .collect();
        assert_eq!(holders, expected);
    }

    /// OPTIONS-WINDOW b: only the windows opened for a deck read their target, and only Deck
    /// Options asks for the scheduler's day.
    #[test]
    fn window_targets_and_today_reach_only_the_windows_that_use_them() {
        let holders = |cmd: &str| -> Vec<String> {
            per_window()
                .into_iter()
                .filter(|(_, cmds)| cmds.contains(cmd))
                .map(|(w, _)| w)
                .collect()
        };
        assert_eq!(holders("windows_target"), ["add", "deck-options", "main"]);
        assert_eq!(holders("scheduler_today"), ["deck-options", "main"]);
        // TYPE-FOCUS: Study is only in main.
        assert_eq!(holders("windows_user_gesture"), ["main"]);
    }

    /// MENU-ZOOM: View > Zoom sets the zoom of the window's own webview, so every window (main
    /// and each secondary one) holds `core:webview:allow-set-webview-zoom`, and that is the ONLY
    /// `core:webview:` permission any capability grants (no webview creation, no reparenting, no
    /// devtools), and no frame label gets it.
    #[test]
    fn every_window_may_set_its_zoom_and_no_other_webview_permission_is_granted() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut holders = Set::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let cap: Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            let webview: Vec<&str> = cap["permissions"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|p| p.as_str())
                .filter(|p| p.starts_with("core:webview:"))
                .collect();
            for p in &webview {
                assert_eq!(*p, "core:webview:allow-set-webview-zoom", "{path:?}");
            }
            if !webview.is_empty() {
                for w in cap["windows"].as_array().unwrap() {
                    holders.insert(w.as_str().unwrap().to_owned());
                }
            }
        }
        let every_window: Set = per_window().keys().cloned().collect();
        assert!(every_window.contains("main") && every_window.len() > 5);
        assert_eq!(holders, every_window);
    }

    /// No capability may ever have a `remote` entry, and none may target a frame label. Why it
    /// matters (SEC-S01a): on Windows the frames of our protocols are expected to be kept from
    /// commands because Tauri counts their origin (`http://<scheme>.frame.localhost`) as remote
    /// (one of two barriers expected on every OS; what is proven is stated in `shell/frame_ipc.rs`,
    /// "Proof status"), and a remote origin gets exactly what a `remote` capability grants, which
    /// is nothing while none exists.
    /// A `remote` entry matching those hosts would give every card and plugin frame commands, so
    /// this assertion is a security barrier, not housekeeping. The frames' CSPs carry no IPC
    /// source either, but a CSP is not the IPC barrier (it stops exfiltration).
    #[test]
    fn frames_get_no_capability_and_no_ipc_source() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let cap: Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            assert!(cap.get("remote").is_none(), "{path:?} has remote access");
            assert!(cap.get("webviews").is_none(), "{path:?} targets webviews");
            for w in cap["windows"].as_array().unwrap() {
                let w = w.as_str().unwrap();
                assert!(
                    !["card", "card-frame", "plugin", "plugin-frame"].contains(&w),
                    "{path:?} grants IPC to a frame label"
                );
            }
        }
        for csp in [
            crate::protocols::csp::card_frame_csp(),
            crate::protocols::csp::plugin_frame_csp(),
        ] {
            assert!(
                !csp.contains("ipc:") && !csp.contains("ipc.localhost"),
                "{csp}"
            );
        }
    }
}
