const express = require("express");
const fs = require("node:fs");
const path = require("node:path");

const app = express();
app.disable("x-powered-by");
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "127.0.0.1";

const previewDir = path.join(__dirname, "preview");
const docsDir = path.join(__dirname, "docs");
const distDir = path.join(__dirname, "dist");
const corePath = path.join(__dirname, "src", "core", "ums-grade-helper.js");
const versionPath = path.join(__dirname, "version.json");

let logicModPromise = null;
function getPreviewLogic() {
  if (!logicModPromise) {
    logicModPromise = import("./preview/preview-logic.mjs");
  }
  return logicModPromise;
}

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/preview/api/version", (_req, res) => {
  try {
    const pkgVer = JSON.parse(fs.readFileSync(versionPath, "utf8"));
    res.setHeader("Cache-Control", "no-store");
    res.json(pkgVer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Serve live-instrumented core script strictly in memory for the local UI/UX preview.
// Never mutates src/core/ums-grade-helper.js and never ships in dist/ releases.
app.get("/preview/api/core.js", async (_req, res) => {
  try {
    const { instrumentCoreForPreview } = await getPreviewLogic();
    const rawCore = fs.readFileSync(corePath, "utf8");
    const pkgVer = JSON.parse(fs.readFileSync(versionPath, "utf8"));
    const code = instrumentCoreForPreview(rawCore, pkgVer);
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(code);
  } catch (err) {
    res.status(500).type("text/plain").send("Failed to load core preview script: " + err.message);
  }
});

const staticOptions = {
  setHeaders(res, filePath) {
    if (filePath.endsWith(".mjs")) {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    }
  },
};

app.use("/preview", express.static(previewDir, staticOptions));
app.use("/docs", express.static(docsDir));
app.use("/dist", express.static(distDir));

app.get("/", (_req, res) => {
  res.sendFile(path.join(previewDir, "index.html"));
});

// Preserve direct access to docs assets if visited at root paths
app.use(express.static(docsDir));

app.get(/^\/giangvien(\/|$)/i, async (req, res) => {
  try {
    const { resolvePreviewScreenForUrl } = await getPreviewLogic();
    const screen = resolvePreviewScreenForUrl(req.path) || "other";
    res.redirect("/preview/sandbox.html?screen=" + encodeURIComponent(screen));
  } catch (_) {
    res.redirect("/preview/sandbox.html?screen=other");
  }
});

app.use((_req, res) => {
  res.status(404).type("text/plain").send("Not found");
});

app.listen(PORT, HOST, () => {
  console.log(`TdyTools UI/UX Preview Studio listening on http://${HOST}:${PORT}`);
});
