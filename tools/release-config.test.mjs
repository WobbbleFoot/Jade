// node --test tools/release-config.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { releaseConfig } from "./release-config.mjs";

test("no secrets: empty overlay, every feature skipped, nothing fails", () => {
  const { overlay, log, unset } = releaseConfig({});
  assert.deepEqual(overlay, {});
  assert.deepEqual(unset, []);
  assert.equal(log.length, 4);
  assert.ok(log.every((l) => l.includes("skipped")));
  assert.ok(log.some((l) => l.startsWith("Updater: skipped") && l.includes("will not auto-update")));
});

test("empty strings count as absent (GitHub sets missing secrets to '')", () => {
  const { overlay, unset } = releaseConfig({
    APPLE_SIGNING_IDENTITY: "",
    TAURI_SIGNING_PRIVATE_KEY: "  ",
    ATHENA_WINDOWS_SIGN_COMMAND: "",
  });
  assert.deepEqual(overlay, {});
  assert.deepEqual(unset, []);
});

test("updater needs key, pubkey and endpoint; a lone private key is unset", () => {
  const partial = releaseConfig({ TAURI_SIGNING_PRIVATE_KEY: "k", TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "p" });
  assert.deepEqual(partial.overlay, {});
  assert.deepEqual(partial.unset.sort(), ["TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"]);

  const full = releaseConfig({
    TAURI_SIGNING_PRIVATE_KEY: "k",
    ATHENA_UPDATER_PUBKEY: "pub",
    ATHENA_UPDATER_ENDPOINT: "https://example.invalid/latest.json",
  });
  assert.equal(full.overlay.bundle.createUpdaterArtifacts, true);
  assert.deepEqual(full.overlay.plugins.updater, {
    pubkey: "pub",
    endpoints: ["https://example.invalid/latest.json"],
  });
  assert.deepEqual(full.unset, []);
});

test("notarisation needs a signing identity and one complete credential set", () => {
  const noIdentity = releaseConfig({ APPLE_ID: "a", APPLE_PASSWORD: "b", APPLE_TEAM_ID: "c" });
  assert.ok(noIdentity.log.some((l) => l.startsWith("macOS notarisation: skipped")));
  assert.deepEqual(noIdentity.unset.sort(), ["APPLE_ID", "APPLE_PASSWORD", "APPLE_TEAM_ID"]);

  const incomplete = releaseConfig({ APPLE_SIGNING_IDENTITY: "Dev ID", APPLE_ID: "a" });
  assert.deepEqual(incomplete.unset, ["APPLE_ID"]);

  const ok = releaseConfig({ APPLE_SIGNING_IDENTITY: "Dev ID", APPLE_API_KEY: "k", APPLE_API_ISSUER: "i", APPLE_API_KEY_PATH: "/p" });
  assert.ok(ok.log.includes("macOS notarisation: enabled (API key)"));
  assert.ok(ok.log.includes("macOS signing: enabled (APPLE_SIGNING_IDENTITY)"));
  assert.deepEqual(ok.unset, []);
});

test("half a certificate pair is ignored", () => {
  const { unset } = releaseConfig({ APPLE_CERTIFICATE: "base64" });
  assert.deepEqual(unset, ["APPLE_CERTIFICATE"]);
});

test("Windows signing only with a sign command", () => {
  const { overlay } = releaseConfig({ ATHENA_WINDOWS_SIGN_COMMAND: "trusted-signing-cli %1" });
  assert.equal(overlay.bundle.windows.signCommand, "trusted-signing-cli %1");
});
