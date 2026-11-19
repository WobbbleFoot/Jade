# Open questions

Decisions taken during the build that the owner should review. Agents propose entries in their reports; the master copies them here.

| ID | Question | Decision taken | Step | Status |
|---|---|---|---|---|
| Q1 | CI matrix has not run on GitHub yet: pushing needs the owner's go-ahead. | Validated locally with `just check`; CI goes green-on-3-OS when first pushed. | P00.03 | open: needs push |
| Q2 | TypeScript 7 (native port) is `latest` on npm. | Stay on TS 6.0.x: typescript-eslint 8.73 supports `<6.1`. Revisit when it supports 7. | P00.02 | decided |
| Q3 | `eslint-plugin-jsx-a11y` 6.10.2 declares peer ESLint ≤ 9; ESLint 9 is end-of-life. | Use ESLint 10 with a pnpm `peerDependencyRules` override; verified the a11y rules fire. | P00.02 | decided |
| Q4 | App icons are Tauri's default placeholders. | Kept until P16.01 creates the original icon. | P00.01 | open |
| Q5 | Bundle identifier. | `app.athena.desktop` (from the P16.01 example); confirm with the trademark/domain check. | P00.01 | open |
| Q6 | i64 values (ids, mtime, usn) in IPC. | Exported as TS `number` via `dangerously_cast_bigints_to_number`: Anki ids are ms timestamps (~1.7e12) ≪ 2^53. Revisit if any field can exceed 2^53. | P00.05 | decided |
| Q7 | Command error shape in TS. | tauri-specta `ErrorHandlingMode::Result`: `{status:"ok",data}` / `{status:"error",error:AppError}`. | P00.05 | decided |
| Q8 | The P00.05 AppInfo page has hard-coded English strings ("Loading…", "Version"). | Temporary dev page; replaced by the app frame (P10.08) before i18n (P15.05). | P00.05 | decided |
