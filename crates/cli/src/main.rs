//! `athena-cli`: developer tool (commands arrive in P01.11).

fn main() {
    println!(
        "athena-cli {} (core {})",
        env!("CARGO_PKG_VERSION"),
        athena_core::CORE_VERSION
    );
}
