import { cleanExternalRuntimeProfiles } from "./runtime-paths.mjs";

try {
  const result = cleanExternalRuntimeProfiles();
  console.log(JSON.stringify({ status: "OK", ...result }, null, 2));
} catch (err) {
  console.error(
    JSON.stringify({ status: "ERROR", error: err?.message || String(err) }, null, 2)
  );
  process.exit(1);
}
