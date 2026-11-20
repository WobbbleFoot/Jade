fn main() {
    // Windows: Tauri embeds the Common-Controls v6 manifest only into the app binary. Test
    // binaries of this lib need it too, or they abort at load (STATUS_ENTRYPOINT_NOT_FOUND).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && let Ok(dir) = std::env::var("CARGO_MANIFEST_DIR")
    {
        let manifest = std::path::Path::new(&dir).join("windows-test.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg-tests=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-tests=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
    tauri_build::build()
}
