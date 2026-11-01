#!/usr/bin/env node

import { access, chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { emailAnchoredRegistryKey, fingerprintFile } from "../lib/fingerprint.js";
import { doctor, verifyFile } from "../lib/verification.js";
import { getAccount, getBalance, issueAccessToken, registerFile, requestApprovalFile, waitForApproval, waitForRegistration } from "../lib/pipeline-api.js";
import { archiveFileName, writeArchiveReceipt } from "../lib/archive.js";
import { createPublicationManifest } from "../lib/publication-manifest.js";
import { createDatasetManifest, createLineageTemplate, createRunAttestation, prepareLineage, readProvenanceJson, verifyRunAttestation, writeNewJson } from "../lib/provenance.js";

const HELP = `DigitalOwnership CLI (pre-release)

Usage:
  digitalownership fingerprint <file>
  digitalownership verify <file> [--email <registration-email>] [--verification-url <url>]
  digitalownership doctor [--verification-url <url>]
  digitalownership token [--pipeline-api-url <url>]
  digitalownership balance [--pipeline-api-url <url>]
  digitalownership register <file> --account --approval none|required [--wait] [--dry-run] [--archive-dir <private-directory>] [--no-archive --receipt-out <path>]
  digitalownership publication manifest --receipt <receipt.json> --archive <registered-file> --url <https-url> --label <label> --publisher <publisher> --out <manifest.json> [--email <public-account-email>] [--published-at <ISO-8601>]
  digitalownership publication publish <content.json-or-md> --account --url <https-url> --label <label> --publisher <publisher> --approval required --wait --manifest-out <manifest.json> --receipt-dir <private-directory> [--published-at <ISO-8601>]
  digitalownership publication retain --receipt <receipt.json> --file <registered-file> --out <private-copy>
  digitalownership provenance init --kind training-run --out <template.json> [--created-at <ISO-8601>]
  digitalownership provenance dataset-manifest <directory> --out <manifest.json> [--dataset-id <id>] [--base-dir <directory>]
  digitalownership provenance prepare --template <template.json> --out <lineage.json> [--base-dir <directory>]
  digitalownership provenance attest --lineage <lineage.json> --model <model> --out <attestation.json> [--metrics <report>] [--lineage-receipt <receipt.json>] [--model-receipt <receipt.json>] [--metrics-receipt <receipt.json>] [--base-dir <directory>] [--attestation-id <id>] [--created-at <ISO-8601>]
  digitalownership provenance verify --model <model> --attestation <attestation.json> [--base-dir <directory>]

Environment:
  DIGITALOWNERSHIP_VERIFICATION_URL  Public verification endpoint.
  DIGITALOWNERSHIP_PIPELINE_CREDENTIAL  Pipeline credential, read only by \`token\`.
  DIGITALOWNERSHIP_PIPELINE_TOKEN  Five-minute pipeline access token.
  DIGITALOWNERSHIP_REGISTRY_ADDRESS / DIGITALOWNERSHIP_CHAIN_ID  Registration target.
`;

function fail(message, exitCode = 2) {
  process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exitCode = exitCode;
}

function parseOptions(args) {
  const options = {};
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (!value.startsWith("--")) {
      positional.push(value);
      continue;
    }
    const name = value.slice(2);
    if (!new Set(["email", "verification-url", "pipeline-api-url", "approval", "account", "dry-run", "no-archive", "receipt-out", "archive-dir", "wait", "receipt", "archive", "file", "url", "label", "publisher", "out", "manifest-out", "receipt-dir", "published-at", "kind", "created-at", "dataset-id", "template", "base-dir", "lineage", "model", "metrics", "attestation", "attestation-id", "lineage-registry-key", "model-registry-key", "metrics-registry-key", "lineage-receipt", "model-receipt", "metrics-receipt"]).has(name)) {
      throw new Error(`Unknown option: ${value}`);
    }
    if (new Set(["account", "dry-run", "no-archive", "wait"]).has(name)) {
      options[name] = true;
      continue;
    }
    const optionValue = args[index + 1];
    if (!optionValue || optionValue.startsWith("--")) throw new Error(`Missing value for ${value}.`);
    options[name] = optionValue;
    index += 1;
  }
  return { options, positional };
}

function isExpiredTokenError(error) {
  return /invalid or expired/i.test(error?.message || "");
}

async function requestApprovalWithRefresh(sourcePath, { token, url } = {}) {
  try {
    return await requestApprovalFile(sourcePath, { token, url });
  } catch (error) {
    if (!isExpiredTokenError(error) || !process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL) throw error;
    const { accessToken } = await issueAccessToken({ url });
    return requestApprovalFile(sourcePath, { token: accessToken, url });
  }
}

async function accountIdentityWithRefresh({ url } = {}) {
  let token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN;
  try {
    const result = await getAccount({ token, url });
    return { email: String(result?.account?.email || "").trim().toLowerCase(), token };
  } catch (error) {
    if (!isExpiredTokenError(error) || !process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL) throw error;
    token = (await issueAccessToken({ url })).accessToken;
    const result = await getAccount({ token, url });
    return { email: String(result?.account?.email || "").trim().toLowerCase(), token };
  }
}

async function registerFileWithRefresh(sourcePath, { approvalMode, dryRun, token, url } = {}) {
  try {
    return await registerFile(sourcePath, { approvalMode, dryRun, token, url });
  } catch (error) {
    if (!isExpiredTokenError(error) || !process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL) throw error;
    const refreshedToken = (await issueAccessToken({ url })).accessToken;
    return registerFile(sourcePath, { approvalMode, dryRun, token: refreshedToken, url });
  }
}

function showApproval(approval, label) {
  if (!approval?.approvalUrl) throw new Error("Pipeline approval did not include an approval URL.");
  process.stderr.write(`${label}: ${approval.approvalUrl}\n`);
}

async function registerWithRequiredApproval(sourcePath, { accountEmail, receiptOut, archiveDir, noArchive = false, token, url, label = "Open the browser approval URL" } = {}) {
  const result = await requestApprovalWithRefresh(sourcePath, { token, url });
  const approval = result.response.approval;
  showApproval(approval, label);
  const approved = await waitForApproval(approval.id, { token, url });
  if (approved.status !== "approved" || !approved.registrationRequestId) {
    throw new Error(`Pipeline approval is ${approved.status || "not approved"}.`);
  }
  const registration = await waitForRegistration(approved.registrationRequestId, { token, url });
  if (registration.status !== "completed") throw new Error(registration.error || "Registration failed.");
  const archive = await writeArchiveReceipt({
    sourcePath,
    fingerprint: result.fingerprint,
    registration,
    accountEmail,
    noArchive,
    receiptOut,
    archiveDir,
  });
  return { ...result, approval: approved, registration, archive };
}

async function assertNewFile(targetPath, label) {
  try {
    await access(targetPath);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw new Error(`Cannot access ${label}: ${error.message}`);
  }
  throw new Error(`Refusing to overwrite existing ${label}: ${targetPath}`);
}

async function publishPublication(contentPath, options, identity) {
  const { email, token } = identity;
  const receiptDir = path.resolve(options["receipt-dir"]);
  const manifestPath = path.resolve(options["manifest-out"]);
  const archiveDir = path.join(receiptDir, "archive");
  const recordsDir = path.join(archiveDir, ".DigitalOwnershipRecords");
  const contentFingerprint = await fingerprintFile(contentPath);
  const contentArchiveName = archiveFileName(contentPath, contentFingerprint, emailAnchoredRegistryKey(contentFingerprint.documentFingerprint, email));
  const contentArchivePath = path.join(archiveDir, contentArchiveName);
  const contentReceiptPath = path.join(recordsDir, `${contentArchiveName}.digitalownership.json`);
  await mkdir(receiptDir, { recursive: true });
  await mkdir(archiveDir, { recursive: true });
  await mkdir(path.dirname(manifestPath), { recursive: true });
  await assertNewFile(contentArchivePath, "content archive");
  await assertNewFile(contentReceiptPath, "content receipt");
  await assertNewFile(manifestPath, "manifest");

  const content = await registerWithRequiredApproval(contentPath, {
    accountEmail: email,
    archiveDir,
    token,
    url: options["pipeline-api-url"],
    label: "Approve canonical content registration",
  });
  const manifest = createPublicationManifest({
    receipt: content.archive.receipt,
    archiveFingerprint: await fingerprintFile(content.archive.archivePath),
    url: options.url,
    label: options.label,
    publisher: options.publisher,
    email,
    publishedAt: options["published-at"],
  });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  const manifestFingerprint = await fingerprintFile(manifestPath);
  const manifestArchiveName = archiveFileName(manifestPath, manifestFingerprint, emailAnchoredRegistryKey(manifestFingerprint.documentFingerprint, email));
  const manifestArchivePath = path.join(archiveDir, manifestArchiveName);
  const manifestReceiptPath = path.join(recordsDir, `${manifestArchiveName}.digitalownership.json`);
  await assertNewFile(manifestArchivePath, "manifest archive");
  await assertNewFile(manifestReceiptPath, "manifest receipt");
  const manifestRegistration = await registerWithRequiredApproval(manifestPath, {
    accountEmail: email,
    archiveDir,
    token,
    url: options["pipeline-api-url"],
    label: "Approve publication manifest registration",
  });
  return {
    content: { path: path.resolve(contentPath), receiptPath: contentReceiptPath, registration: content.registration },
    manifest: { path: manifestPath, receiptPath: manifestReceiptPath, registration: manifestRegistration.registration },
  };
}

async function retainPublicationFile(options) {
  let receipt;
  try {
    receipt = JSON.parse(await readFile(options.receipt, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read receipt JSON: ${error.message}`);
  }
  const fingerprint = await fingerprintFile(options.file);
  if (receipt.status !== "registered" || receipt.documentHash !== fingerprint.documentFingerprint || receipt.hashAlgorithm !== fingerprint.hashAlgorithm || receipt.hashScope !== fingerprint.hashScope) {
    throw new Error("The file does not match the completed registration receipt.");
  }
  const outputPath = path.resolve(options.out);
  await assertNewFile(outputPath, "retained evidence copy");
  await mkdir(path.dirname(outputPath), { recursive: true });
  await copyFile(options.file, outputPath);
  await chmod(outputPath, 0o444);
  return { sourcePath: path.resolve(options.file), outputPath, fingerprint };
}

function provenanceBaseDir(options) {
  return path.resolve(options["base-dir"] || process.cwd());
}

function provenancePath(value, baseDir) {
  return path.isAbsolute(value) ? value : path.resolve(baseDir, value);
}

async function provenanceCommand(positional, options) {
  const [action, directory] = positional;
  const baseDir = provenanceBaseDir(options);
  if (action === "init") {
    if (positional.length !== 1 || !options.kind || !options.out) {
      throw new Error("Usage: digitalownership provenance init --kind training-run --out <template.json> [--created-at <ISO-8601>]");
    }
    const template = createLineageTemplate({ kind: options.kind, createdAt: options["created-at"] });
    const outputPath = provenancePath(options.out, baseDir);
    await writeNewJson(outputPath, template, "provenance template");
    return { templatePath: outputPath, template };
  }
  if (action === "dataset-manifest") {
    if (positional.length !== 2 || !options.out) {
      throw new Error("Usage: digitalownership provenance dataset-manifest <directory> --out <manifest.json> [--dataset-id <id>] [--base-dir <directory>]");
    }
    const manifest = await createDatasetManifest(provenancePath(directory, baseDir), { datasetId: options["dataset-id"], baseDir });
    const outputPath = provenancePath(options.out, baseDir);
    await writeNewJson(outputPath, manifest, "dataset manifest");
    return { manifestPath: outputPath, manifest };
  }
  if (action === "prepare") {
    if (positional.length !== 1 || !options.template || !options.out) {
      throw new Error("Usage: digitalownership provenance prepare --template <template.json> --out <lineage.json> [--base-dir <directory>]");
    }
    const template = await readProvenanceJson(provenancePath(options.template, baseDir), "provenance template JSON");
    const lineage = await prepareLineage(template, { baseDir });
    const outputPath = provenancePath(options.out, baseDir);
    await writeNewJson(outputPath, lineage, "lineage declaration");
    return { lineagePath: outputPath, baseDir, lineage };
  }
  if (action === "attest") {
    if (positional.length !== 1 || !options.lineage || !options.model || !options.out) {
      throw new Error("Usage: digitalownership provenance attest --lineage <lineage.json> --model <model> --out <attestation.json> [--metrics <report>] [--lineage-receipt <receipt.json>] [--model-receipt <receipt.json>] [--metrics-receipt <receipt.json>] [--base-dir <directory>]");
    }
    const attestation = await createRunAttestation(options.lineage, options.model, {
      baseDir,
      metricsPath: options.metrics,
      attestationId: options["attestation-id"],
      createdAt: options["created-at"],
      lineageRegistryKey: options["lineage-registry-key"],
      modelRegistryKey: options["model-registry-key"],
      metricsRegistryKey: options["metrics-registry-key"],
      lineageReceiptPath: options["lineage-receipt"],
      modelReceiptPath: options["model-receipt"],
      metricsReceiptPath: options["metrics-receipt"],
    });
    const outputPath = provenancePath(options.out, baseDir);
    await writeNewJson(outputPath, attestation, "run attestation");
    return { attestationPath: outputPath, baseDir, attestation };
  }
  if (action === "verify") {
    if (positional.length !== 1 || !options.model || !options.attestation) {
      throw new Error("Usage: digitalownership provenance verify --model <model> --attestation <attestation.json> [--base-dir <directory>]");
    }
    const attestation = await readProvenanceJson(provenancePath(options.attestation, baseDir), "run attestation JSON");
    return { baseDir, ...(await verifyRunAttestation(attestation, options.model, { baseDir })) };
  }
  throw new Error("Usage: digitalownership provenance <init|dataset-manifest|prepare|attest|verify> ...");
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help" || command === "-h") {
    process.stdout.write(HELP);
    return;
  }
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }

  const { options, positional } = parseOptions(args);
  const url = options["verification-url"];

  if (command === "provenance") {
    process.stdout.write(`${JSON.stringify({ ok: true, provenance: await provenanceCommand(positional, options) })}\n`);
    return;
  }

  if (command === "publication") {
    if (positional[0] === "retain") {
      if (positional.length !== 1 || !options.receipt?.trim() || !options.file?.trim() || !options.out?.trim()) {
        throw new Error("Usage: digitalownership publication retain --receipt <receipt.json> --file <registered-file> --out <private-copy>");
      }
      process.stdout.write(`${JSON.stringify({ ok: true, retained: await retainPublicationFile(options) })}\n`);
      return;
    }
    if (positional[0] === "publish") {
      if (positional.length !== 2 || !options.account || options.approval !== "required" || !options.wait) {
        throw new Error("Usage: digitalownership publication publish <content.json-or-md> --account --url <https-url> --label <label> --publisher <publisher> --approval required --wait --manifest-out <manifest.json> --receipt-dir <private-directory>");
      }
      if (options.email) throw new Error("--email is not used for account registration. The authenticated pipeline account supplies the private receipt email.");
      for (const name of ["url", "label", "publisher", "manifest-out", "receipt-dir"]) {
        if (!options[name]?.trim()) throw new Error(`--${name} is required for publication publish.`);
      }
      const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
      if (!identity.email) throw new Error("The authenticated pipeline account has no usable email address.");
      const result = await publishPublication(positional[1], options, identity);
      process.stdout.write(`${JSON.stringify({ ok: true, publication: result })}\n`);
      return;
    }
    if (positional.length !== 1 || positional[0] !== "manifest") {
      throw new Error("Usage: digitalownership publication manifest --receipt <receipt.json> --archive <registered-file> --url <https-url> --label <label> --publisher <publisher> --out <manifest.json>");
    }
    for (const name of ["receipt", "archive", "url", "label", "publisher", "out"]) {
      if (!options[name]?.trim()) throw new Error(`--${name} is required for publication manifest.`);
    }
    let receipt;
    try {
      receipt = JSON.parse(await readFile(options.receipt, "utf8"));
    } catch (error) {
      throw new Error(`Cannot read receipt JSON: ${error.message}`);
    }
    const archiveFingerprint = await fingerprintFile(options.archive);
    const manifest = createPublicationManifest({
      receipt,
      archiveFingerprint,
      url: options.url,
      label: options.label,
      publisher: options.publisher,
      email: options.email,
      publishedAt: options["published-at"],
    });
    try {
      await writeFile(options.out, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST") throw new Error(`Refusing to overwrite existing manifest: ${options.out}`);
      throw new Error(`Cannot write manifest: ${error.message}`);
    }
    process.stdout.write(`${JSON.stringify({ ok: true, manifestPath: options.out, archive: { path: options.archive, fingerprint: archiveFingerprint }, manifest })}\n`);
    return;
  }
  if (command === "fingerprint") {
    if (positional.length !== 1) throw new Error("Usage: digitalownership fingerprint <file>");
    process.stdout.write(`${JSON.stringify({ ok: true, fingerprint: await fingerprintFile(positional[0]) })}\n`);
    return;
  }
  if (command === "verify") {
    if (positional.length !== 1) throw new Error("Usage: digitalownership verify <file> [--email <registration-email>]");
    const result = await verifyFile(positional[0], { email: options.email || "", url });
    process.stdout.write(`${JSON.stringify({ ok: result.verified, ...result })}\n`);
    if (!result.verified) process.exitCode = 1;
    return;
  }
  if (command === "doctor") {
    if (positional.length) throw new Error("Usage: digitalownership doctor [--verification-url <url>]");
    process.stdout.write(`${JSON.stringify({ ok: true, doctor: await doctor({ url }) })}\n`);
    return;
  }
  if (command === "token") {
    if (positional.length) throw new Error("Usage: digitalownership token [--pipeline-api-url <url>]");
    const result = await issueAccessToken({ url: options["pipeline-api-url"] });
    process.stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`);
    return;
  }
  if (command === "balance") {
    if (positional.length) throw new Error("Usage: digitalownership balance [--pipeline-api-url <url>]");
    process.stdout.write(`${JSON.stringify({ ok: true, ...(await getBalance({ url: options["pipeline-api-url"] })) })}\n`);
    return;
  }
  if (command === "register") {
    if (positional.length !== 1 || !options.account) {
      throw new Error("Usage: digitalownership register <file> --account --approval none|required [--wait] [--dry-run] [--archive-dir <private-directory>] [--no-archive --receipt-out <path>]");
    }
    if (options.email) throw new Error("--email is not used for account registration. The authenticated pipeline account supplies the private receipt email.");
    if (options["no-archive"] && !options["receipt-out"]) {
      throw new Error("--no-archive requires --receipt-out <path> so the registration receipt is retained.");
    }
    if (options["no-archive"] && options["archive-dir"]) {
      throw new Error("--archive-dir cannot be used with --no-archive.");
    }
    if (options.approval === "required") {
      if (options["dry-run"]) throw new Error("--dry-run is available only with --approval none.");
      const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
      if (!identity.email) throw new Error("The authenticated pipeline account has no usable email address.");
      const result = await requestApprovalWithRefresh(positional[0], { token: identity.token, url: options["pipeline-api-url"] });
      const approval = result.response.approval;
      if (!options.wait) {
        process.stdout.write(`${JSON.stringify({ ok: true, ...result, approval })}\n`);
        return;
      }
      showApproval(approval, "Open the browser approval URL");
      const approved = await waitForApproval(approval.id, { token: identity.token, url: options["pipeline-api-url"] });
      if (approved.status !== "approved" || !approved.registrationRequestId) throw new Error(`Pipeline approval is ${approved.status || "not approved"}.`);
      const registration = await waitForRegistration(approved.registrationRequestId, { token: identity.token, url: options["pipeline-api-url"] });
      if (registration.status !== "completed") throw new Error(registration.error || "Registration failed.");
      const archive = await writeArchiveReceipt({ sourcePath: positional[0], fingerprint: result.fingerprint, registration, accountEmail: identity.email, noArchive: Boolean(options["no-archive"]), receiptOut: options["receipt-out"], archiveDir: options["archive-dir"] });
      process.stdout.write(`${JSON.stringify({ ok: true, ...result, approval: approved, registration, archive })}\n`);
      return;
    }
    const identity = options["dry-run"] ? null : await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    if (identity && !identity.email) throw new Error("The authenticated pipeline account has no usable email address.");
    const result = await registerFileWithRefresh(positional[0], {
      approvalMode: options.approval,
      dryRun: Boolean(options["dry-run"]),
      token: identity?.token,
      url: options["pipeline-api-url"],
    });
    if (options["dry-run"]) {
      process.stdout.write(`${JSON.stringify({ ok: true, ...result })}\n`);
      return;
    }
    const registration = await waitForRegistration(result.response.registration.id, { token: identity.token, url: options["pipeline-api-url"] });
    if (registration.status !== "completed") throw new Error(registration.error || "Registration failed.");
    const archive = await writeArchiveReceipt({
      sourcePath: positional[0],
      fingerprint: result.fingerprint,
      registration,
      accountEmail: identity.email,
      noArchive: Boolean(options["no-archive"]),
      receiptOut: options["receipt-out"],
      archiveDir: options["archive-dir"],
    });
    process.stdout.write(`${JSON.stringify({ ok: true, ...result, registration, archive })}\n`);
    return;
  }
  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => fail(error.message || "Command failed."));
