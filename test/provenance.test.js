import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createDatasetManifest,
  createLineageTemplate,
  createRunAttestation,
  prepareLineage,
  verifyRunAttestation,
} from "../lib/provenance.js";

function sha512(value) {
  return createHash("sha512").update(value).digest("hex");
}

function receiptFor(fingerprint, registryKey) {
  return {
    schema: "digitalownership-local-record-v1",
    status: "registered",
    documentHash: fingerprint.documentFingerprint,
    hashAlgorithm: fingerprint.hashAlgorithm,
    hashScope: fingerprint.hashScope,
    registryKey,
  };
}

test("provenance chain verifies a closed dataset inventory and rejects later changes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "digitalownership-provenance-"));
  await Promise.all([
    mkdir(path.join(root, "src")),
    mkdir(path.join(root, "data")),
    mkdir(path.join(root, "config")),
    mkdir(path.join(root, "environment")),
    mkdir(path.join(root, "evidence")),
    mkdir(path.join(root, "out")),
  ]);
  await Promise.all([
    writeFile(path.join(root, "src", "train.py"), "print('train')\n"),
    writeFile(path.join(root, "data", "training.csv"), "feature,label\n0.1,0\n"),
    writeFile(path.join(root, "config", "training.json"), '{"seed":7}\n'),
    writeFile(path.join(root, "environment", "requirements.lock"), "example==1.0.0\n"),
  ]);

  const dataset = await createDatasetManifest(path.join(root, "data"), { datasetId: "training-v1", baseDir: root });
  await writeFile(path.join(root, "evidence", "dataset.json"), `${JSON.stringify(dataset, null, 2)}\n`);

  const template = {
    schema: "digitalownership-run-lineage-template-v2",
    kind: "training-run",
    lineageId: "training-v1",
    declaredAt: "2026-10-21T12:00:00.000Z",
    purpose: "Test only.",
    artifacts: {
      trainingCode: { role: "source", path: "src/train.py", registryKey: null },
      trainingData: { role: "dataset_manifest", path: "evidence/dataset.json", registryKey: null },
      configuration: { role: "configuration", path: "config/training.json", registryKey: null },
      environment: { role: "environment", path: "environment/requirements.lock", registryKey: null },
    },
    run: { command: "python src/train.py", sourceRevision: "test", randomSeed: 7 },
    declaredOutputs: {
      model: { role: "model", path: "out/model.json", format: "json" },
      validationPlot: { role: "evaluation", path: "out/validation.png", format: "png" },
    },
  };
  const lineage = await prepareLineage(template, { baseDir: root });
  assert.equal(lineage.artifacts.trainingData.role, "dataset-manifest");
  const lineagePath = path.join(root, "evidence", "lineage.json");
  await writeFile(lineagePath, `${JSON.stringify(lineage, null, 2)}\n`);
  const lineageHash = sha512(await readFile(lineagePath));

  const modelPath = path.join(root, "out", "model.json");
  await writeFile(modelPath, `${JSON.stringify({ digitalownershipProvenance: { lineageSha512: lineageHash } }, null, 2)}\n`);
  const plotPath = path.join(root, "out", "validation.png");
  await writeFile(plotPath, "plot bytes");
  const lineageFingerprint = {
    documentFingerprint: lineageHash,
    hashAlgorithm: "SHA-512",
    hashScope: "digitalownership-exact-file-v1",
  };
  const modelFingerprint = {
    documentFingerprint: sha512(await readFile(modelPath)),
    hashAlgorithm: "SHA-512",
    hashScope: "digitalownership-exact-file-v1",
  };
  await writeFile(path.join(root, "evidence", "lineage.receipt.json"), JSON.stringify(receiptFor(lineageFingerprint, `0x${"a".repeat(64)}`)));
  await writeFile(path.join(root, "evidence", "model.receipt.json"), JSON.stringify(receiptFor(modelFingerprint, `0x${"b".repeat(64)}`)));
  await writeFile(path.join(root, "evidence", "plot.receipt.json"), JSON.stringify(receiptFor({
    ...modelFingerprint,
    documentFingerprint: sha512("plot bytes"),
  }, `0x${"c".repeat(64)}`)));
  const result = JSON.parse(execFileSync(process.execPath, [
    fileURLToPath(new URL("../bin/digitalownership.js", import.meta.url)),
    "provenance", "attest", "--base-dir", root,
    "--lineage", "evidence/lineage.json", "--lineage-receipt", "evidence/lineage.receipt.json",
    "--output-receipt", "model=evidence/model.receipt.json",
    "--output-receipt", "validationPlot=evidence/plot.receipt.json",
    "--out", "evidence/run.attestation.json",
  ], { encoding: "utf8" }));
  const attestation = result.provenance.attestation;

  const verified = await verifyRunAttestation(attestation, { baseDir: root });
  assert.equal(verified.verified, true);
  assert.equal(verified.outputs.model.embeddedLineageSha512, lineageHash);
  assert.equal(attestation.lineage.registryKey, `0x${"a".repeat(64)}`);
  assert.equal(attestation.outputs.model.registryKey, `0x${"b".repeat(64)}`);
  assert.equal(verified.artifacts.trainingData.dataset.files[0].relativePath, "data/training.csv");

  assert.equal(attestation.outputs.validationPlot.registryKey, `0x${"c".repeat(64)}`);
  assert.equal(verified.outputs.validationPlot.sha512, sha512("plot bytes"));
  const incomplete = structuredClone(attestation);
  delete incomplete.outputs.validationPlot;
  await assert.rejects(() => verifyRunAttestation(incomplete, { baseDir: root }), /outputs must match/);
  await writeFile(plotPath, "changed plot");
  await assert.rejects(() => verifyRunAttestation(attestation, { baseDir: root }), /Output validationPlot hash mismatch/);
  await unlink(plotPath);
  await assert.rejects(() => verifyRunAttestation(attestation, { baseDir: root }), /validation\.png/);
  await writeFile(plotPath, "plot bytes");

  await writeFile(path.join(root, "data", "undeclared.csv"), "feature,label\n0.5,1\n");
  await assert.rejects(
    () => verifyRunAttestation(attestation, { baseDir: root }),
    /Dataset contains an undeclared file: data\/undeclared\.csv/,
  );
  await unlink(path.join(root, "data", "undeclared.csv"));

  await writeFile(path.join(root, "data", "training.csv"), "feature,label\n0.9,1\n");
  await assert.rejects(
    () => verifyRunAttestation(attestation, { baseDir: root }),
    /Dataset hash mismatch: data\/training\.csv/,
  );
});

test("software-run profile creates and verifies a generic output attestation", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "digitalownership-software-run-"));
  await Promise.all(["src", "data", "config", "environment", "evidence", "out"].map((directory) => mkdir(path.join(root, directory))));
  await Promise.all([
    writeFile(path.join(root, "src", "main.js"), "console.log('run')\n"),
    writeFile(path.join(root, "data", "input.json"), '{"input":true}\n'),
    writeFile(path.join(root, "config", "run.json"), '{"mode":"test"}\n'),
    writeFile(path.join(root, "environment", "requirements.lock"), "node==22\n"),
  ]);
  const manifest = await createDatasetManifest(path.join(root, "data"), { datasetId: "inputs-v1", baseDir: root });
  await writeFile(path.join(root, "evidence", "input-data-v1.dataset-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const template = createLineageTemplate({ kind: "software-run", createdAt: "2026-11-23T12:00:00.000Z" });
  const lineage = await prepareLineage(template, { baseDir: root });
  assert.equal(lineage.kind, "software-run");
  assert.equal(lineage.artifacts.inputs.role, "dataset-manifest");
  assert.equal(lineage.declaredOutputs.result.role, "software-output");
  await writeFile(path.join(root, "evidence", "software-run-v1.lineage.json"), `${JSON.stringify(lineage, null, 2)}\n`);
  await writeFile(path.join(root, "out", "output.json"), '{"result":"ok"}\n');
  const attestation = await createRunAttestation("evidence/software-run-v1.lineage.json", { baseDir: root });
  assert.equal(attestation.schema, "digitalownership-run-attestation-v2");
  assert.equal(attestation.outputs.result.path, "out/output.json");
  const verified = await verifyRunAttestation(attestation, { baseDir: root });
  assert.equal(verified.verified, true);
  assert.equal(verified.outputs.result.path, "out/output.json");
});
