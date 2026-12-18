/**
 * This build's stamp (MOTION-LADDER-RESET): `<version>+<git short sha>`, or the version alone when
 * the sha can't be read (a tarball or fork build with no git or no .git). vite.config.ts defines it
 * as `__JADE_BUILD__` and writes it into index.html's `<meta name="jade-build">`; the motion ladder's
 * save carries it, so a new build measures the device again. Never throws: a build can't fail here.
 */
export function buildStamp(version: string, readSha: () => string): string {
  let sha = "";
  try {
    sha = readSha().trim();
  } catch {
    // No git: the version alone. Updates are then seen only when the version changes.
  }
  return sha ? `${version}+${sha}` : version;
}
