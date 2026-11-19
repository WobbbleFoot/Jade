//! Athena desktop shell. Commands are thin adapters over `athena-core` (ADR-0001).

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!());
    if let Err(err) = result {
        // No logger yet (P09.x); stderr is the only channel before the window exists.
        eprintln!("failed to run Athena: {err}");
        std::process::exit(1);
    }
}
