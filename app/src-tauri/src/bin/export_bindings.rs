//! `just bindings`: regenerate `app/src/ipc/bindings.ts` from the Rust command signatures.

fn main() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(jade_app_lib::BINDINGS_PATH);
    if let Err(err) = jade_app_lib::export_bindings(&path) {
        eprintln!("{err}");
        std::process::exit(1);
    }
    println!("wrote {}", path.display());
}
