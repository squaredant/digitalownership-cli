import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { fingerprintFile, HASH_ALGORITHM } from "./fingerprint.js";

const DATASET_SCHEMA = "digitalownership-dataset-manifest-v1";
const TEMPLATE_SCHEMA = "digitalownership-run-lineage-template-v2";
const LINEAGE_SCHEMA = "digitalownership-run-lineage-v2";
const ATTESTATION_SCHEMA = "digitalownership-run-attestation-v2";
const SHA512_PATTERN = /^[0-9a-f]{128}$/;
const REGISTRY_KEY_PATTERN = /^0x[0-9a-f]{64}$/i;

function sha512(bytes) {
  return createHash("sha512").update(bytes).digest("hex");
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requireString(value, label) {
  const result = String(value || "").trim();
  if (!result) throw new Error(`${label} is required.`);
  return result;
}

function requireSha512(value, label) {
  const result = String(value || "").trim().toLowerCase();
  if (!SHA512_PATTERN.test(result)) throw new Error(`${label} must be a lowercase SHA-512 hexadecimal value.`);
  return result;
}

function resolveRelative(baseDir, relativePath, label) {
  const raw = requireString(relativePath, label);
  if (path.isAbsolute(raw)) throw new Error(`${label} must be relative to the project base directory.`);
  const base = path.resolve(baseDir);
  const resolved = path.resolve(base, raw);
  const relation = path.relative(base, resolved);
  if (relation.startsWith(`..${path.sep}`) || relation === ".." || path.isAbsolute(relation)) {
    throw new Error(`${label} must remain inside the project base directory.`);
  }
  return resolved;
}

function portableRelative(baseDir, target) {
  return path.relative(path.resolve(baseDir), target).split(path.sep).join("/");
}

async function readJson(filePath, label) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read ${label}: ${error.message}`);
  }
}

export async function writeNewJson(outputPath, value, label = "output file") {
  try {
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`Refusing to overwrite existing ${label}: ${outputPath}`);
    throw new Error(`Cannot write ${label}: ${error.message}`);
  }
}

export function createLineageTemplate({ kind, createdAt = new Date().toISOString() } = {}) {
  if (!['training-run', 'software-run'].includes(kind)) {
    throw new Error("--kind must be training-run or software-run.");
  }
  if (kind === "software-run") {
    return {
      schema: TEMPLATE_SCHEMA,
      kind,
      lineageId: "software-run-v1",
      declaredAt: createdAt,
      purpose: "Describe one controlled software run and its selected output.",
      artifacts: {
        source: { role: "source", path: "src/main.js", registryKey: null },
        inputs: { role: "dataset-manifest", path: "evidence/input-data-v1.dataset-manifest.json", registryKey: null },
        configuration: { role: "configuration", path: "config/run.json", registryKey: null },
        environment: { role: "environment", path: "environment/requirements.lock", registryKey: null },
      },
      run: {
        command: "node src/main.js --config config/run.json",
        sourceRevision: "<full Git commit ID>",
        parameters: {},
      },
      declaredOutputs: { result: { role: "software-output", path: "out/output.json", format: "json" } },
    };
  }
  return {
    schema: TEMPLATE_SCHEMA,
    kind,
    lineageId: "training-v1",
    declaredAt: createdAt,
    purpose: "Describe the selected model training run.",
    artifacts: {
      trainingCode: { role: "source", path: "src/train.py", registryKey: null },
      trainingData: { role: "dataset-manifest", path: "evidence/training-data-v1.dataset-manifest.json", registryKey: null },
      configuration: { role: "configuration", path: "config/training.json", registryKey: null },
      environment: { role: "environment", path: "environment/requirements.lock", registryKey: null },
    },
    run: {
      command: "python -m pipeline.train --config config/training.json",
      sourceRevision: "<full Git commit ID>",
      randomSeed: 0,
      parameters: {},
    },
    declaredOutputs: { model: { role: "model", path: "out/model.onnx", format: "onnx" } },
  };
}

async function walkDataset(directory, root, files) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    const stat = await lstat(entryPath);
    if (stat.isSymbolicLink()) throw new Error(`Dataset directories cannot contain symbolic links: ${portableRelative(root, entryPath)}`);
    if (stat.isDirectory()) {
      await walkDataset(entryPath, root, files);
      continue;
    }
    if (!stat.isFile()) throw new Error(`Dataset directories can contain only regular files: ${portableRelative(root, entryPath)}`);
    files.push({
      relativePath: portableRelative(root, entryPath),
      sha512: sha512(await readFile(entryPath)),
      bytes: stat.size,
    });
  }
}

export async function createDatasetManifest(directory, { datasetId, baseDir = directory } = {}) {
  const datasetRoot = path.resolve(directory);
  const projectRoot = path.resolve(baseDir);
  const relation = path.relative(projectRoot, datasetRoot);
  if (relation.startsWith(`..${path.sep}`) || relation === ".." || path.isAbsolute(relation)) {
    throw new Error("Dataset directory must remain inside the project base directory.");
  }
  const stat = await lstat(datasetRoot).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`Dataset directory does not exist: ${directory}`);
  const files = [];
  await walkDataset(datasetRoot, projectRoot, files);
  if (!files.length) throw new Error("Dataset directory contains no regular files.");
  return {
    schema: DATASET_SCHEMA,
    datasetId: String(datasetId || path.basename(datasetRoot)).trim() || "dataset",
    root: portableRelative(projectRoot, datasetRoot) || ".",
    files,
  };
}

export async function validateDatasetManifest(manifest, { baseDir }) {
  if (!isPlainObject(manifest) || manifest.schema !== DATASET_SCHEMA) {
    throw new Error(`Dataset manifest schema must be ${DATASET_SCHEMA}.`);
  }
  const datasetRoot = resolveRelative(baseDir, manifest.root, "dataset root");
  const rootStat = await lstat(datasetRoot).catch(() => null);
  if (!rootStat?.isDirectory()) throw new Error(`Dataset root is not a directory: ${manifest.root}`);
  if (!Array.isArray(manifest.files) || !manifest.files.length) throw new Error("Dataset manifest must contain at least one file.");
  const checked = [];
  let previousPath = "";
  for (const entry of manifest.files) {
    if (!isPlainObject(entry)) throw new Error("Dataset manifest file entries must be objects.");
    const relativePath = requireString(entry.relativePath, "dataset file relativePath");
    if (previousPath && relativePath <= previousPath) throw new Error("Dataset manifest files must be sorted by relativePath.");
    previousPath = relativePath;
    const sourcePath = resolveRelative(baseDir, relativePath, `dataset file ${relativePath}`);
    const relationToRoot = path.relative(datasetRoot, sourcePath);
    if (relationToRoot.startsWith(`..${path.sep}`) || relationToRoot === ".." || path.isAbsolute(relationToRoot)) {
      throw new Error(`Dataset entry is outside dataset root: ${relativePath}`);
    }
    const stat = await lstat(sourcePath);
    if (!stat.isFile()) throw new Error(`Dataset entry is not a regular file: ${relativePath}`);
    const actual = sha512(await readFile(sourcePath));
    const expected = requireSha512(entry.sha512, `dataset hash for ${relativePath}`);
    if (actual !== expected) throw new Error(`Dataset hash mismatch: ${relativePath}`);
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw new Error(`Dataset byte count is invalid: ${relativePath}`);
    if (stat.size !== entry.bytes) throw new Error(`Dataset byte count mismatch: ${relativePath}`);
    checked.push({ relativePath, sha512: actual, bytes: stat.size });
  }
  const discovered = [];
  await walkDataset(datasetRoot, path.resolve(baseDir), discovered);
  const declaredPaths = new Set(checked.map((entry) => entry.relativePath));
  for (const entry of discovered) {
    if (!declaredPaths.has(entry.relativePath)) {
      throw new Error(`Dataset contains an undeclared file: ${entry.relativePath}`);
    }
  }
  if (discovered.length !== checked.length) {
    throw new Error("Dataset file inventory does not match the manifest.");
  }
  return { datasetId: String(manifest.datasetId || ""), root: portableRelative(baseDir, datasetRoot) || ".", files: checked };
}

function normalizeArtifactRegistryKey(artifact, label) {
  if (!Object.hasOwn(artifact, "registryKey") || artifact.registryKey === null) {
    return { registryKey: null };
  }
  if (typeof artifact.registryKey !== "string" || !REGISTRY_KEY_PATTERN.test(artifact.registryKey.trim())) {
    throw new Error(`${label}.registryKey must be null or a 32-byte 0x-prefixed registry key.`);
  }
  return { registryKey: artifact.registryKey.trim() };
}

function normalizeArtifactRole(value, label) {
  const role = requireString(value || "other", `${label}.role`).replaceAll("_", "-");
  if (!/^[a-z][a-z0-9-]*$/.test(role)) {
    throw new Error(`${label}.role must use lowercase letters, digits, hyphens, and underscores.`);
  }
  return role;
}

function normalizeAccount(account) {
  if (!isPlainObject(account)) return undefined;
  const expectedAccountEmail = String(account.expectedAccountEmail || "").trim().toLowerCase();
  if (!expectedAccountEmail) return {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(expectedAccountEmail)) {
    throw new Error("account.expectedAccountEmail must be a valid email address when provided.");
  }
  return { expectedAccountEmail };
}

function optionalRegistryKey(value, label) {
  const registryKey = String(value || "").trim();
  if (!registryKey) return {};
  if (!REGISTRY_KEY_PATTERN.test(registryKey)) throw new Error(`${label} must be a 32-byte 0x-prefixed registry key.`);
  return { registryKey };
}

async function registryKeyFromReceipt(receiptPath, record, { baseDir, label }) {
  const resolvedPath = path.resolve(baseDir, requireString(receiptPath, label));
  const receipt = await readJson(resolvedPath, `${label} JSON`);
  if (!isPlainObject(receipt) || !["registered", "already_registered"].includes(receipt.status)) {
    throw new Error(`${label} must be a completed DigitalOwnership local receipt.`);
  }
  if (receipt.documentHash !== record.sha512 || receipt.hashAlgorithm !== record.hashAlgorithm || receipt.hashScope !== record.hashScope) {
    throw new Error(`${label} does not match the local file fingerprint.`);
  }
  const registryKey = String(receipt.registryKey || "").trim();
  if (!REGISTRY_KEY_PATTERN.test(registryKey)) throw new Error(`${label} does not contain a valid registry key.`);
  return registryKey;
}

async function registrationReference(record, { baseDir, receiptPath, explicitRegistryKey, receiptLabel, keyLabel }) {
  const receiptRegistryKey = receiptPath
    ? await registryKeyFromReceipt(receiptPath, record, { baseDir, label: receiptLabel })
    : "";
  const explicit = optionalRegistryKey(explicitRegistryKey, keyLabel).registryKey || "";
  if (receiptRegistryKey && explicit && receiptRegistryKey.toLowerCase() !== explicit.toLowerCase()) {
    throw new Error(`${keyLabel} does not match ${receiptLabel}.`);
  }
  return receiptRegistryKey || explicit ? { registryKey: receiptRegistryKey || explicit } : {};
}

function normalizeDeclaredOutputs(outputs, baseDir) {
  if (!isPlainObject(outputs) || !Object.keys(outputs).length) {
    throw new Error("Declare at least one file in declaredOutputs.");
  }
  const paths = new Set();
  return Object.fromEntries(Object.entries(outputs).map(([name, output]) => {
    const label = `declaredOutputs.${name}`;
    if (!/^[a-zA-Z0-9_-]+$/.test(name) || !isPlainObject(output)) {
      throw new Error(`Invalid output declaration: ${label}.`);
    }
    const relativePath = portableRelative(baseDir, resolveRelative(baseDir, output.path, `${label}.path`));
    if (paths.has(relativePath)) throw new Error(`Duplicate declared output path: ${relativePath}.`);
    paths.add(relativePath);
    return [name, {
      role: normalizeArtifactRole(output.role, label),
      path: relativePath,
      format: requireString(output.format, `${label}.format`),
    }];
  }));
}

export async function prepareLineage(template, { baseDir } = {}) {
  if (!isPlainObject(template) || template.schema !== TEMPLATE_SCHEMA || !["training-run", "software-run"].includes(template.kind)) {
    throw new Error(`Lineage template schema must be ${TEMPLATE_SCHEMA} with kind training-run or software-run.`);
  }
  if (!isPlainObject(template.artifacts) || !Object.keys(template.artifacts).length) {
    throw new Error("Lineage template must contain artifacts.");
  }
  const artifacts = Object.create(null);
  for (const [name, artifact] of Object.entries(template.artifacts)) {
    if (!isPlainObject(artifact)) throw new Error(`Artifact ${name} must be an object.`);
    const sourcePath = resolveRelative(baseDir, artifact.path, `artifacts.${name}.path`);
    const fingerprint = await fingerprintFile(sourcePath);
    artifacts[name] = {
      role: normalizeArtifactRole(artifact.role, `artifacts.${name}`),
      path: portableRelative(baseDir, sourcePath),
      sha512: fingerprint.documentFingerprint,
      hashAlgorithm: fingerprint.hashAlgorithm,
      hashScope: fingerprint.hashScope,
      ...(artifact.containerImageDigest ? { containerImageDigest: String(artifact.containerImageDigest) } : {}),
      ...normalizeArtifactRegistryKey(artifact, `artifacts.${name}`),
    };
  }
  const account = normalizeAccount(template.account);
  return {
    schema: LINEAGE_SCHEMA,
    lineageId: requireString(template.lineageId, "lineageId"),
    declaredAt: requireString(template.declaredAt, "declaredAt"),
    purpose: requireString(template.purpose, "purpose"),
    ...(account && Object.keys(account).length ? { account } : {}),
    kind: template.kind,
    artifacts,
    run: isPlainObject(template.run) ? template.run : {},
    declaredOutputs: normalizeDeclaredOutputs(template.declaredOutputs, baseDir),
  };
}

export async function validateLineage(lineage, { baseDir } = {}) {
  if (!isPlainObject(lineage) || lineage.schema !== LINEAGE_SCHEMA) {
    throw new Error(`Lineage schema must be ${LINEAGE_SCHEMA}.`);
  }
  if (!isPlainObject(lineage.artifacts) || !Object.keys(lineage.artifacts).length) throw new Error("Lineage must contain artifacts.");
  const artifacts = Object.create(null);
  for (const [name, artifact] of Object.entries(lineage.artifacts)) {
    if (!isPlainObject(artifact)) throw new Error(`Lineage artifact ${name} must be an object.`);
    const sourcePath = resolveRelative(baseDir, artifact.path, `artifacts.${name}.path`);
    const fingerprint = await fingerprintFile(sourcePath);
    const expected = requireSha512(artifact.sha512, `artifacts.${name}.sha512`);
    if (fingerprint.documentFingerprint !== expected) throw new Error(`Lineage hash mismatch: ${artifact.path}`);
    if (artifact.hashAlgorithm !== fingerprint.hashAlgorithm || artifact.hashScope !== fingerprint.hashScope) {
      throw new Error(`Lineage fingerprint rule mismatch: ${artifact.path}`);
    }
    const registration = normalizeArtifactRegistryKey(artifact, `artifacts.${name}`);
    let dataset;
    if (normalizeArtifactRole(artifact.role, `artifacts.${name}`) === "dataset-manifest") {
      const content = await readJson(sourcePath, `dataset manifest ${artifact.path}`);
      dataset = await validateDatasetManifest(content, { baseDir });
    }
    artifacts[name] = { role: normalizeArtifactRole(artifact.role, `artifacts.${name}`), path: artifact.path, fingerprint, ...registration, ...(dataset ? { dataset } : {}) };
  }
  return { lineageId: requireString(lineage.lineageId, "lineageId"), artifacts, declaredOutputs: normalizeDeclaredOutputs(lineage.declaredOutputs, baseDir) };
}

function embeddedLineageSha512(model) {
  const value = model?.digitalownershipProvenance?.lineageSha512;
  return SHA512_PATTERN.test(String(value || "")) ? String(value).toLowerCase() : "";
}

async function fingerprintAndDescribe(filePath, baseDir, label) {
  const resolved = resolveRelative(baseDir, filePath, label);
  const fingerprint = await fingerprintFile(resolved);
  return {
    resolved,
    record: {
      path: portableRelative(baseDir, resolved),
      sha512: fingerprint.documentFingerprint,
      hashAlgorithm: fingerprint.hashAlgorithm,
      hashScope: fingerprint.hashScope,
    },
  };
}

async function describeOutput(declaration, baseDir, label, lineageHash) {
  const { resolved, record } = await fingerprintAndDescribe(declaration.path, baseDir, label);
  let embedded = "";
  if (path.extname(resolved).toLowerCase() === ".json") {
    try {
      embedded = embeddedLineageSha512(JSON.parse(await readFile(resolved, "utf8")));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  if (embedded && embedded !== lineageHash) {
    throw new Error(`${label} metadata lineage SHA-512 does not match the lineage declaration.`);
  }
  return {
    ...record,
    role: declaration.role,
    format: declaration.format,
    ...(embedded ? { embeddedLineageSha512: embedded } : {}),
  };
}

export async function createRunAttestation(lineagePath, {
  baseDir,
  attestationId,
  createdAt = new Date().toISOString(),
  lineageRegistryKey,
  lineageReceiptPath,
  outputReceipts = new Map(),
} = {}) {
  const lineageFile = await fingerprintAndDescribe(lineagePath, baseDir, "--lineage");
  const lineage = await readJson(lineageFile.resolved, "lineage JSON");
  const checkedLineage = await validateLineage(lineage, { baseDir });
  for (const name of outputReceipts.keys()) {
    if (!Object.hasOwn(checkedLineage.declaredOutputs, name)) {
      throw new Error(`Receipt refers to an undeclared output: ${name}.`);
    }
  }
  const outputs = Object.fromEntries(await Promise.all(
    Object.entries(checkedLineage.declaredOutputs).map(async ([name, declaration]) => {
      const record = await describeOutput(declaration, baseDir, `Output ${name}`, lineageFile.record.sha512);
      const registration = await registrationReference(record, {
        baseDir,
        receiptPath: outputReceipts.get(name),
        receiptLabel: `--output-receipt ${name}`,
      });
      return [name, { ...record, ...registration }];
    }),
  ));
  const lineageRegistration = await registrationReference(lineageFile.record, {
    baseDir,
    receiptPath: lineageReceiptPath,
    explicitRegistryKey: lineageRegistryKey,
    receiptLabel: "--lineage-receipt",
    keyLabel: "--lineage-registry-key",
  });
  return {
    schema: ATTESTATION_SCHEMA,
    attestationId: String(attestationId || `${checkedLineage.lineageId}-attestation`).trim(),
    createdAt,
    lineage: { ...lineageFile.record, ...lineageRegistration },
    outputs,
    runner: { type: "local-cli" },
    claim: "This attestation declares the relationship between the listed output files and the recorded lineage.",
  };
}

function compareFingerprint(record, fingerprint, label) {
  if (!isPlainObject(record)) throw new Error(`${label} record is required.`);
  const actualHash = fingerprint.documentFingerprint || fingerprint.sha512;
  if (requireSha512(record.sha512, `${label}.sha512`) !== actualHash) throw new Error(`${label} hash mismatch.`);
  if (record.hashAlgorithm !== fingerprint.hashAlgorithm || record.hashScope !== fingerprint.hashScope) {
    throw new Error(`${label} fingerprint rule mismatch.`);
  }
}

export async function verifyRunAttestation(attestation, { baseDir } = {}) {
  if (!isPlainObject(attestation) || attestation.schema !== ATTESTATION_SCHEMA) {
    throw new Error(`Run attestation schema must be ${ATTESTATION_SCHEMA}.`);
  }
  const lineagePath = resolveRelative(baseDir, attestation.lineage?.path, "attestation.lineage.path");
  const lineageFingerprint = await fingerprintFile(lineagePath);
  compareFingerprint(attestation.lineage, lineageFingerprint, "Lineage");
  const lineage = await readJson(lineagePath, "lineage JSON");
  const checkedLineage = await validateLineage(lineage, { baseDir });
  const declarations = Object.entries(checkedLineage.declaredOutputs);
  if (!isPlainObject(attestation.outputs) || Object.keys(attestation.outputs).length !== declarations.length) {
    throw new Error("Attestation outputs must match the declared outputs.");
  }
  const outputs = Object.fromEntries(await Promise.all(declarations.map(async ([name, declaration]) => {
    const expected = Object.hasOwn(attestation.outputs, name) ? attestation.outputs[name] : null;
    if (expected?.path !== declaration.path || expected.role !== declaration.role || expected.format !== declaration.format) {
      throw new Error(`Output ${name} does not match its declaration.`);
    }
    const actual = await describeOutput(declaration, baseDir, `Output ${name}`, attestation.lineage.sha512);
    compareFingerprint(expected, actual, `Output ${name}`);
    if (actual.embeddedLineageSha512 !== expected.embeddedLineageSha512) {
      throw new Error(`Output ${name} embedded lineage SHA-512 does not match the attestation.`);
    }
    return [name, actual];
  })));
  return {
    verified: true,
    outputs,
    lineage: { path: attestation.lineage.path, sha512: attestation.lineage.sha512 },
    artifacts: checkedLineage.artifacts,
  };
}

export async function readProvenanceJson(filePath, label) {
  return readJson(filePath, label);
}
