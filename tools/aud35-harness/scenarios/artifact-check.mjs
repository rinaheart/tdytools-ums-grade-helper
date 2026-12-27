import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Expected immutable baseline v2026.12.27.0554 artifacts.
 */
export const BASELINE_0554 = {
  version: "2026.12.27.554",
  version_name: "2026.12.27.0554",
  file_tag: "v2026.12.27.0554",
  bookmarkletChars: 64834,
  bookmarkletSha256: "0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465",
  extensionZipBytes: 66462,
  extensionZipSha256: "36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189",
  rootPackageLockSha256: "119108dfcfdf9ed1bcafabccd8254249ca822a74e894baab5fcfcd2101652c82",
};

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

/**
 * Locates and verifies the repository's built extension artifacts from root `dist/`.
 * Never builds custom extension copies or mutates product source.
 */
export function verifyBaselineArtifacts(repoRoot) {
  const versionPath = path.join(repoRoot, "version.json");
  if (!fs.existsSync(versionPath)) {
    throw new Error(`Missing version.json at ${versionPath}`);
  }
  const versionMeta = JSON.parse(fs.readFileSync(versionPath, "utf8"));
  if (versionMeta.file_tag !== BASELINE_0554.file_tag) {
    throw new Error(`Version mismatch: expected ${BASELINE_0554.file_tag}, got ${versionMeta.file_tag}`);
  }

  const distDir = path.join(repoRoot, "dist");
  const extensionDir = path.join(distDir, "extension");
  const zipPath = path.join(distDir, `TdyTools-UMS-Grade-Helper-${versionMeta.file_tag}.zip`);
  const bookmarkletPath = path.join(distDir, `NhapDiem_${versionMeta.file_tag}_Bookmarklet.js`);
  const rootLockPath = path.join(repoRoot, "package-lock.json");

  for (const required of [
    extensionDir,
    path.join(extensionDir, "manifest.json"),
    path.join(extensionDir, "background.js"),
    path.join(extensionDir, "content.js"),
    zipPath,
    bookmarkletPath,
    rootLockPath,
  ]) {
    if (!fs.existsSync(required)) {
      throw new Error(
        `Missing required baseline artifact: ${path.relative(repoRoot, required)}. Run "npm run build" at repository root first.`
      );
    }
  }

  const zipBytes = fs.statSync(zipPath).size;
  const zipSha = sha256File(zipPath);
  const bmChars = fs.readFileSync(bookmarkletPath, "utf8").length;
  const bmSha = sha256File(bookmarkletPath);
  const lockSha = sha256File(rootLockPath);

  const checks = {
    extensionZipSizeMatch: zipBytes === BASELINE_0554.extensionZipBytes,
    extensionZipShaMatch: zipSha === BASELINE_0554.extensionZipSha256,
    bookmarkletLengthMatch: bmChars === BASELINE_0554.bookmarkletChars,
    bookmarkletShaMatch: bmSha === BASELINE_0554.bookmarkletSha256,
    rootPackageLockShaMatch: lockSha === BASELINE_0554.rootPackageLockSha256,
  };

  const allMatch = Object.values(checks).every(Boolean);
  if (!allMatch) {
    throw new Error(`Baseline 0554 artifact verification FAILED: ${JSON.stringify({ checks, zipBytes, zipSha, bmChars, bmSha, lockSha })}`);
  }

  return {
    status: "PASS",
    version: versionMeta.file_tag,
    extensionDir,
    zipPath,
    zipBytes,
    zipSha,
    bookmarkletPath,
    bmChars,
    bmSha,
    rootPackageLockSha: lockSha,
    checks,
  };
}
