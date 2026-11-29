"""PERF-AUDIT app prototype: one type-erased spawn_blocking for every command."""
import sys, pathlib
p = pathlib.Path(sys.argv[1]) / "profile/state.rs"
s = p.read_text()
old = """        let state = self.clone();
        tauri::async_runtime::spawn_blocking(move || f(&state))
            .await
            .map_err(|err| AppError::internal(format!("blocking task failed: {err}")))?
    }"""
new = """        let state = self.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        spawn_erased(Box::new(move || {
            let _ = tx.send(f(&state));
        }));
        rx.await
            .map_err(|err| AppError::internal(format!("blocking task failed: {err}")))?
    }"""
assert s.count(old) == 1
s = s.replace(old, new)
s = s.replace("/// Tauri-managed state:", """/// One `spawn_blocking` instantiation for every command (PERF-AUDIT prototype).
fn spawn_erased(job: Box<dyn FnOnce() + Send + 'static>) {
    drop(tauri::async_runtime::spawn_blocking(job));
}

/// Tauri-managed state:""", 1)
p.write_text(s)
print("applied run_blocking erasure")
c = pathlib.Path(sys.argv[1]).parent / "Cargo.toml"
t = c.read_text()
anchor = "serde.workspace = true\nserde_json.workspace = true\n"
assert t.count(anchor) == 1
t = t.replace(anchor, anchor + "# PERF-AUDIT prototype: oneshot for the erased blocking bridge (already in the tree via tauri).\ntokio = { version = \"1\", default-features = false, features = [\"sync\"] }\n", 1)
c.write_text(t)
print("added tokio sync dep")
import shutil
src_dir = pathlib.Path(sys.argv[1])
shutil.copy(pathlib.Path(__file__).parent / "app_probe.rs.txt", src_dir / "probe_audit.rs")
lib = src_dir / "lib.rs"
l = lib.read_text()
if "mod probe_audit;" not in l:
    l = l + "\n#[cfg(test)]\nmod probe_audit;\n"
    lib.write_text(l)
print("added app probe")
