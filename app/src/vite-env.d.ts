/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `mock` runs the UI against the in-memory mock backend (P00.08). */
  readonly VITE_IPC?: "mock" | "tauri";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
