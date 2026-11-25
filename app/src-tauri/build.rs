fn main() {
    // Windows: embed ONE app manifest (Common-Controls v6 + per-monitor DPI) into every target,
    // including test binaries, which otherwise abort at load (Tauri's documented approach).
    let mut attrs = tauri_build::Attributes::new();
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
