#!/usr/bin/env node
// Decides which secret-dependent release features to enable (P16.08).
//
// Prints a Tauri config overlay (JSON) on stdout and one log line per feature on stderr.
// Nothing here ever fails a build: a feature whose env vars are absent is skipped. A feature
// with only SOME of its vars set is also skipped (and those vars are listed for unsetting), so
// a half-configured fork never ends in a failed signing/notarisation step.
//
//   node tools/release-config.mjs > target/release-overlay.json
//
// Feature            Needs (all of)                                              Effect
// macOS signing      APPLE_SIGNING_IDENTITY (+ APPLE_CERTIFICATE[_PASSWORD] in CI)  Tauri signs
// macOS notarising   APPLE_ID + APPLE_PASSWORD + APPLE_TEAM_ID, or
//                    APPLE_API_KEY + APPLE_API_ISSUER + APPLE_API_KEY_PATH           Tauri notarises
// Windows signing    ATHENA_WINDOWS_SIGN_COMMAND (e.g. a trusted-signing command)    bundle.windows.signCommand
// Updater            TAURI_SIGNING_PRIVATE_KEY + ATHENA_UPDATER_PUBKEY
//                    + ATHENA_UPDATER_ENDPOINT                                       updater artifacts + plugin config
//
// Self-built binaries therefore ship with the updater disabled unless the builder supplies
// their own key pair and endpoint.

import { pathToFileURL } from "node:url";

const present = (env, name) => typeof env[name] === "string" && env[name].trim() !== "";

/** Returns `{ overlay, log, unset }` for the given environment. Pure; exported for tests. */
export function releaseConfig(env) {
  const overlay = {};
  const log = [];
  const unset = [];

  const group = (label, names, enabledMsg, skippedMsg) => {
    const have = names.filter((n) => present(env, n));
    if (have.length === names.length) {
      log.push(`${label}: enabled (${enabledMsg})`);
      return true;
    }
    if (have.length === 0) {
      log.push(`${label}: skipped (${skippedMsg})`);
    } else {
      const missing = names.filter((n) => !present(env, n));
      log.push(
        `${label}: skipped (incomplete: missing ${missing.join(", ")}; ignoring ${have.join(", ")})`,
      );
      unset.push(...have);
    }
    return false;
  };

  // macOS code signing: Tauri signs only when an identity is given.
  group("macOS signing", ["APPLE_SIGNING_IDENTITY"], "APPLE_SIGNING_IDENTITY", "no APPLE_SIGNING_IDENTITY; unsigned build");
  if (present(env, "APPLE_CERTIFICATE") !== present(env, "APPLE_CERTIFICATE_PASSWORD")) {
    log.push("macOS certificate import: skipped (need both APPLE_CERTIFICATE and APPLE_CERTIFICATE_PASSWORD)");
    unset.push(...["APPLE_CERTIFICATE", "APPLE_CERTIFICATE_PASSWORD"].filter((n) => present(env, n)));
  }

  // Notarisation: either credential set, complete, and only with a signing identity.
  const appleId = ["APPLE_ID", "APPLE_PASSWORD", "APPLE_TEAM_ID"];
  const apiKey = ["APPLE_API_KEY", "APPLE_API_ISSUER", "APPLE_API_KEY_PATH"];
  const all = [...appleId, ...apiKey];
  const complete = (names) => names.every((n) => present(env, n));
  if (!present(env, "APPLE_SIGNING_IDENTITY") || !(complete(appleId) || complete(apiKey))) {
    const stray = all.filter((n) => present(env, n));
    log.push(
      stray.length === 0
        ? "macOS notarisation: skipped (no Apple credentials)"
        : `macOS notarisation: skipped (incomplete or unsigned; ignoring ${stray.join(", ")})`,
    );
    unset.push(...stray);
  } else {
    log.push(`macOS notarisation: enabled (${complete(appleId) ? "Apple ID" : "API key"})`);
  }

  // Windows signing through a custom command (Azure Trusted Signing, signtool, …).
  if (group("Windows signing", ["ATHENA_WINDOWS_SIGN_COMMAND"], "custom sign command", "no ATHENA_WINDOWS_SIGN_COMMAND; unsigned build")) {
    overlay.bundle = { ...overlay.bundle, windows: { signCommand: env.ATHENA_WINDOWS_SIGN_COMMAND } };
  }

  // Updater: needs the builder's own key pair and endpoint.
  const updater = ["TAURI_SIGNING_PRIVATE_KEY", "ATHENA_UPDATER_PUBKEY", "ATHENA_UPDATER_ENDPOINT"];
  if (group("Updater", updater, "own key and endpoint", "no updater key; self-built binary will not auto-update")) {
    overlay.bundle = { ...overlay.bundle, createUpdaterArtifacts: true };
    overlay.plugins = {
      updater: { pubkey: env.ATHENA_UPDATER_PUBKEY, endpoints: [env.ATHENA_UPDATER_ENDPOINT] },
    };
  } else {
    // A lone private key would make Tauri try to sign updater artifacts.
    if (present(env, "TAURI_SIGNING_PRIVATE_KEY") && !unset.includes("TAURI_SIGNING_PRIVATE_KEY")) {
      unset.push("TAURI_SIGNING_PRIVATE_KEY");
    }
    if (present(env, "TAURI_SIGNING_PRIVATE_KEY_PASSWORD")) unset.push("TAURI_SIGNING_PRIVATE_KEY_PASSWORD");
  }

  return { overlay, log, unset: [...new Set(unset)] };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { overlay, log, unset } = releaseConfig(process.env);
  for (const line of log) console.error(`[release] ${line}`);
  if (process.argv.includes("--unset")) {
    process.stdout.write(unset.join("\n") + (unset.length ? "\n" : ""));
  } else {
    process.stdout.write(JSON.stringify(overlay) + "\n");
  }
}
