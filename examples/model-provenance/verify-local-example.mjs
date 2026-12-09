import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { validateDatasetManifest } from "../../lib/provenance.js";

const root = path.dirname(fileURLToPath(import.meta.url));

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(root, relativePath), "utf8"));
}

async function sha512(relativePath) {
  const bytes = await readFile(path.join(root, relativePath));
  return createHash("sha512").update(bytes).digest("hex");
}

const dataset = await readJson("evidence/training-data-v1.dataset-manifest.json");
const lineage = await readJson("evidence/training-v1.lineage.json");
const model = await readJson("artifacts/model-v1.json");
const attestation = await readJson("evidence/training-v1.run-attestation.json");

assert.equal(dataset.schema, "digitalownership-dataset-manifest-v1");
await validateDatasetManifest(dataset, { baseDir: root });

assert.equal(lineage.schema, "digitalownership-run-lineage-v2");
for (const artifact of Object.values(lineage.artifacts)) {
  assert.equal(artifact.sha512, await sha512(artifact.path), `lineage hash mismatch: ${artifact.path}`);
  assert.equal(artifact.registryKey, null, "the local fixture must not claim live registration");
}

const lineageHash = await sha512("evidence/training-v1.lineage.json");
const modelHash = await sha512("artifacts/model-v1.json");
assert.equal(model.digitalownershipProvenance.lineageSha512, lineageHash);
assert.equal(attestation.lineage.sha512, lineageHash);
assert.equal(attestation.outputs.model.sha512, modelHash);
assert.equal(attestation.outputs.model.embeddedLineageSha512, lineageHash);

console.log("Local model provenance example is internally consistent.");
console.log(`lineage SHA-512: ${lineageHash}`);
console.log(`model SHA-512:   ${modelHash}`);
