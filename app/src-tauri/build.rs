/// Every app command, read from the `collect_commands![..]` registry so the list has one source
/// of truth. Declaring them makes Tauri deny any command a window's capability does not grant
/// (P15.03 F5). Fails the build if the registry format changes rather than silently allowing all.
fn registered_commands() -> Result<Vec<String>, String> {
    let src = std::fs::read_to_string("src/commands/mod.rs").map_err(|e| e.to_string())?;
    println!("cargo:rerun-if-changed=src/commands/mod.rs");
    let body = src
        .split("collect_commands![")
        .nth(1)
        .and_then(|rest| rest.split(']').next())
        .ok_or("collect_commands![..] not found in src/commands/mod.rs")?;
    let cmds: Vec<String> = body
        .lines()
        .map(|l| l.trim().trim_end_matches(','))
        .filter(|l| !l.is_empty() && !l.starts_with("//"))
        .filter_map(|l| l.rsplit("::").next().map(str::to_owned))
        .collect();
    if cmds.len() < 100 {
        return Err("command registry parse failed".to_owned());
    }
    Ok(cmds)
}

fn main() {
    // Tauri wants 'static names; a build script is short-lived, so leaking is fine.
    let commands = registered_commands().unwrap_or_else(|err| {
        println!("cargo:warning=command registry: {err}");
        std::process::exit(1)
    });
    let names: &'static [&'static str] = commands
        .into_iter()
        .map(|c| &*Box::leak(c.into_boxed_str()))
        .collect::<Vec<_>>()
        .leak();
    // Windows: embed ONE app manifest (Common-Controls v6 + per-monitor DPI) into every target,
    // including test binaries, which otherwise abort at load (Tauri's documented approach).
    let mut attrs = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(names));
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && let Ok(dir) = std::env::var("CARGO_MANIFEST_DIR")
    {
        attrs =
            attrs.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        let manifest = std::path::Path::new(&dir).join("windows-app.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    if let Err(err) = tauri_build::try_build(attrs) {
        println!("cargo:warning=tauri-build failed: {err}");
        std::process::exit(1);
    }
}
