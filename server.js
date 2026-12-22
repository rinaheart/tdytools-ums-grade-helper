const express = require("express");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const docsDir = path.join(__dirname, "docs");
const distDir = path.join(__dirname, "dist");

app.use(express.static(docsDir));
app.use("/dist", express.static(distDir));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use((_req, res) => {
  res.status(404).sendFile(path.join(docsDir, "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`TdyTools - UMS Grade Helper docs server listening on http://${HOST}:${PORT}`);
});
