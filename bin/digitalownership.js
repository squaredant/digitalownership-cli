#!/usr/bin/env node

import { access, chmod, copyFile, cp, lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { emailAnchoredRegistryKey, fingerprintFile } from "../lib/fingerprint.js";
import { doctor, verifyFile } from "../lib/verification.js";
import { getAccount, getBalance, getV2Preflight, getV2Registration, issueAccessToken, registerFile, requestApprovalFile, requestV2AccountApproval, submitV2DeviceAddition, submitV2DeviceRevocation, submitV2Registration, waitForApproval, waitForRegistration, waitForV2Registration } from "../lib/pipeline-api.js";
import { archiveFileName, writeArchiveReceipt } from "../lib/archive.js";
import { createTimeCapsule } from "../lib/time-capsule.js";
import { createPublicationManifest } from "../lib/publication-manifest.js";
import { createDatasetManifest, createLineageTemplate, createRunAttestation, prepareLineage, readProvenanceJson, verifyRunAttestation, writeNewJson } from "../lib/provenance.js";
import { createAccountApproval, createDeviceAdditionApproval, createDeviceAdditionIntent, createDeviceKey, createDeviceRevocation, createInitialEnrollment, createRegistrationIntent, defaultDeviceFile, DeviceRole, encodeEnrollmentReview, newEnrollmentRequestId, readDeviceStatus } from "../lib/device-key.js";

const HELP = `DigitalOwnership CLI (pre-release)

Usage:
  digitalownership fingerprint <file>
  digitalownership v2 create-time-capsule <file> --receipt <receipt.json> --out <capsule.zip> [--rpc-url <url>]
  digitalownership verify <file> [--email <registration-email>] [--verification-url <url>]
  digitalownership doctor [--verification-url <url>]
  digitalownership token [--pipeline-api-url <url>]
  digitalownership balance [--pipeline-api-url <url>]
  digitalownership device create [--device-file <private-key-file>]
  digitalownership device enroll --account [--device-file <private-key-file>] [--device-label <label>] [--account-url <https-url>]
  digitalownership device status --account [--device-file <private-key-file>]
  digitalownership device prepare-add --account --role pipeline|delegated|approval --approval-device-address <address> --out <prepared-add.json> [--device-file <new-device-key-file>]
  digitalownership device approve-add <prepared-add.json> --account --out <approved-add.json> [--device-file <approval-key-file>]
  digitalownership device submit-add <approved-add.json> --account --result-out <added-device-result.json>
  digitalownership device revoke --account --device-address <address> --out <prepared-revoke.json> [--device-file <approval-key-file>]
  digitalownership device submit-revoke <prepared-revoke.json> --account --result-out <revoked-device-result.json>
  digitalownership v2 prepare-registration <file> --account --out <prepared.json> [--approval-window-seconds <1-604800>] [--device-file <private-key-file>] [--verbose]
  digitalownership v2 review-registration <prepared.json>
  digitalownership v2 request-approval <prepared.json> --account
  digitalownership v2 approve-registration <prepared.json> --account --confirm-sha512 <SHA-512> --out <account-approval.json> [--device-file <approval-key-file>]
  digitalownership v2 submit-registration <prepared.json> --approval-file <approval.json> --account [--wait] [--file <original-file>] [--archive-dir <private-directory>] [--no-archive --receipt-out <path>] [--out <result.json>] [--verbose]
  digitalownership v2 archive-registration <original-file> --request-id <completed-request-id> --account [--archive-dir <private-directory>] [--no-archive --receipt-out <path>] [--out <result.json>] [--verbose]
  digitalownership v2 preflight --account [--device-file <private-key-file> [--role pipeline|delegated]]
  digitalownership v2 register <file> --account --approval none [--wait] [--device-file <delegated-key-file>] [--archive-dir <private-directory>] [--no-archive --receipt-out <path>] [--out <result.json>] [--verbose]
  digitalownership register <file> --account --approval none|required [--wait] [--dry-run] [--archive-dir <private-directory>] [--no-archive --receipt-out <path>]
  digitalownership publication manifest --receipt <receipt.json> --archive <registered-file> --url <https-url> --label <label> --publisher <publisher> --out <manifest.json> [--email <public-account-email>] [--published-at <ISO-8601>]
  digitalownership publication publish <content.json-or-md> --account --url <https-url> --label <label> --publisher <publisher> --approval required --wait --manifest-out <manifest.json> --receipt-dir <private-directory> [--published-at <ISO-8601>]
  digitalownership publication retain --receipt <receipt.json> --file <registered-file> --out <private-copy>
  digitalownership provenance scaffold <empty-directory>
  digitalownership provenance project init <empty-directory> [--kind training-run|software-run] [--created-at <ISO-8601>]
  digitalownership provenance init --kind training-run|software-run --out <template.json> [--created-at <ISO-8601>]
  digitalownership provenance dataset-manifest <directory> --out <manifest.json> [--dataset-id <id>] [--base-dir <directory>]
  digitalownership provenance prepare --template <template.json> --out <lineage.json> [--base-dir <directory>]
  digitalownership provenance attest --lineage <lineage.json> --output <file> --out <attestation.json> [--metrics <report>] [--lineage-receipt <receipt.json>] [--output-receipt <receipt.json>] [--metrics-receipt <receipt.json>] [--base-dir <directory>] [--attestation-id <id>] [--created-at <ISO-8601>]
  digitalownership provenance verify --output <file> --attestation <attestation.json> [--base-dir <directory>]

All JSON-producing commands accept [--result-out <result.json>]. The CLI writes
that result itself and refuses to overwrite an existing file.

Environment:
  DIGITALOWNERSHIP_VERIFICATION_URL  Public verification endpoint.
  DIGITALOWNERSHIP_PIPELINE_CREDENTIAL  Pipeline credential, read only by \`token\`.
  DIGITALOWNERSHIP_PIPELINE_TOKEN  Five-minute pipeline access token.
  DIGITALOWNERSHIP_REGISTRY_ADDRESS / DIGITALOWNERSHIP_CHAIN_ID  Registration target.
  DIGITALOWNERSHIP_DEVICE_PASSPHRASE  Encrypts/decrypts the local V2 device key.
  DIGITALOWNERSHIP_V2_CHAIN_ID / DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS / DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS  V2 target contracts.
  DIGITALOWNERSHIP_V2_RPC_URL  RPC endpoint used for read-only V2 device status checks.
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
    if (name === "rpc-url") {
      const rpc = args[++index];
      if (!rpc || rpc.startsWith("--")) throw new Error("Missing value for --rpc-url.");
      options[name] = rpc;
      continue;
    }
    if (!new Set(["email", "verification-url", "pipeline-api-url", "approval", "approval-file", "approval-device-address", "device-address", "role", "account", "dry-run", "no-archive", "receipt-out", "archive-dir", "wait", "verbose", "receipt", "archive", "file", "url", "label", "publisher", "out", "result-out", "manifest-out", "receipt-dir", "published-at", "kind", "created-at", "dataset-id", "template", "base-dir", "lineage", "output", "metrics", "attestation", "attestation-id", "lineage-registry-key", "output-registry-key", "metrics-registry-key", "lineage-receipt", "output-receipt", "metrics-receipt", "device-file", "device-label", "account-url", "request-id", "confirm-sha512"]).has(name)) {
      throw new Error(`Unknown option: ${value}`);
    }
    if (new Set(["account", "dry-run", "no-archive", "wait", "verbose"]).has(name)) {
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

function v2FingerprintSummary(fingerprint) {
  return {
    fileName: fingerprint.fileName,
    hashAlgorithm: fingerprint.hashAlgorithm,
    documentFingerprint: fingerprint.documentFingerprint,
    hashScope: fingerprint.hashScope,
  };
}

function v2ApprovalReview(prepared, { chainId, registryAddress } = {}) {
  const request = prepared.request || {};
  const deadline = Number(request.deadline);
  return {
    title: "Approve this exact file registration",
    fileName: prepared.fingerprint?.fileName || "Unknown file",
    sha512: prepared.fingerprint?.documentFingerprint || "",
    sourceFingerprintCommitment: request.sourceFingerprintCommitment || "",
    registryKey: prepared.registryKey || "",
    pipelineDevice: request.deviceAddress || "",
    expiresAt: Number.isSafeInteger(deadline) ? new Date(deadline * 1000).toISOString() : "",
    chainId: String(chainId || ""),
    registryAddress: String(registryAddress || ""),
    instruction: "Read the proposed file separately and calculate its SHA-512 locally. This review does not create an approval signature.",
  };
}

function printV2ApprovalReview(review, { signing = false } = {}) {
  const instruction = signing
    ? "The supplied SHA-512 confirmation matches this request. Creating the local Approval-device signature now."
    : "Read the proposed file separately and calculate its SHA-512 locally. No approval signature is created by this review command.";
  process.stderr.write(`\nDigitalOwnership ${signing ? "approval signature" : "account approval review"}\n\n`
    + `File: ${review.fileName}\n`
    + `SHA-512: ${review.sha512}\n`
    + `Pipeline device: ${review.pipelineDevice}\n`
    + `Registry key: ${review.registryKey}\n`
    + `Expires: ${review.expiresAt}\n`
    + `Network: chain ${review.chainId}, registry ${review.registryAddress}\n\n`
    + `${instruction}\n\n`);
}

function v2RegistrationSummary({ fingerprint, intent, registration, archive }) {
  const result = registration?.result || {};
  const relay = result.relay || {};
  const settled = result.registration || {};
  const user = result.user || {};
  return {
    action: registration?.status === "completed" ? "registered" : "queued-registration",
    requestId: registration?.id || "",
    status: registration?.status || "queued",
    fingerprint: v2FingerprintSummary(fingerprint),
    registryKey: relay.registryKey || intent.registryKey,
    ...(settled.allowance ? { allowance: settled.allowance } : {}),
    ...(relay.transactionHash || settled.transactionHash ? { transactionHash: relay.transactionHash || settled.transactionHash } : {}),
    ...(relay.registeredAt ? { registeredAt: relay.registeredAt } : {}),
    ...(relay.blockNumber ? { blockNumber: relay.blockNumber } : {}),
    ...(Number.isFinite(Number(settled.creditsSpent)) ? { creditsSpent: Number(settled.creditsSpent) } : {}),
    ...(Number.isFinite(Number(user.creditBalance)) ? { creditsRemaining: Number(user.creditBalance) } : {}),
    ...(archive ? { archive: archiveSummary(archive) } : {}),
  };
}

function archiveSummary(archive) {
  return {
    archivePath: archive.archivePath,
    receiptPath: archive.receiptPath,
  };
}

async function archiveV2Registration(sourcePath, fingerprint, registration, accountEmail, options) {
  const localFingerprint = await fingerprintFile(sourcePath, { hashScope: fingerprint.hashScope });
  if (localFingerprint.documentFingerprint !== fingerprint.documentFingerprint) {
    throw new Error("The requested V2 archive file does not match the fingerprint that was registered.");
  }
  if (registration?.sourceHash && String(registration.sourceHash).toLowerCase() !== fingerprint.documentFingerprint) {
    throw new Error("The completed V2 request was registered for a different file fingerprint.");
  }
  return writeArchiveReceipt({
    sourcePath,
    fingerprint,
    registration,
    accountEmail,
    archiveDir: options["archive-dir"],
    receiptOut: options["receipt-out"],
    noArchive: Boolean(options["no-archive"]),
  });
}

function requireDurableV2ArchiveDestination(sourcePath, options) {
  if (options["archive-dir"] || options["no-archive"]) return;
  const temporaryDirectory = path.resolve(os.tmpdir());
  const source = path.resolve(sourcePath);
  if (source === temporaryDirectory || source.startsWith(`${temporaryDirectory}${path.sep}`)) {
    throw new Error("The source file is in a temporary directory. Use --archive-dir <durable-private-directory> so the V2 evidence copy is not stored in temporary storage.");
  }
}

function requireV2ArchiveSource(options, sourcePath = "") {
  const archiveRequested = Boolean(options["archive-dir"] || options["receipt-out"] || options["no-archive"]);
  const archiveSource = sourcePath || options.file || "";
  if (archiveRequested && !archiveSource) {
    throw new Error("Use --file <original-file> when archiving a completed prepared V2 registration.");
  }
  return archiveSource;
}

function v2Environment() {
  const chainId = String(process.env.DIGITALOWNERSHIP_V2_CHAIN_ID || "").trim();
  const directoryAddress = String(process.env.DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS || "").trim();
  if (!chainId || !directoryAddress) {
    throw new Error("Set DIGITALOWNERSHIP_V2_CHAIN_ID and DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS before enrolling a V2 device.");
  }
  return { chainId, directoryAddress };
}

function accountReviewUrl(accountUrl, enrollment) {
  const destination = new URL(accountUrl || process.env.DIGITALOWNERSHIP_ACCOUNT_URL || "https://digitalownership.squaredant.com/account");
  destination.searchParams.set("v2DeviceEnrollment", encodeEnrollmentReview(enrollment));
  return destination.toString();
}

async function deviceCommand(positional, options) {
  const [action] = positional;
  const deviceFile = options["device-file"] || defaultDeviceFile();
  if (action === "create") {
    if (positional.length !== 1) throw new Error("Usage: digitalownership device create [--device-file <private-key-file>]");
    return { action: "created", ...(await createDeviceKey({ deviceFile })) };
  }
  if (action === "enroll") {
    if (positional.length !== 1 || !options.account) {
      throw new Error("Usage: digitalownership device enroll --account [--device-file <private-key-file>] [--device-label <label>] [--account-url <https-url>]");
    }
    const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    if (!identity.email) throw new Error("The authenticated pipeline account has no usable email address.");
    const { chainId, directoryAddress } = v2Environment();
    const enrollment = await createInitialEnrollment({
      email: identity.email,
      directoryAddress,
      chainId,
      deviceFile,
      label: options["device-label"] || "DigitalOwnership CLI",
    });
    const review = { version: 1, requestId: newEnrollmentRequestId(), ...enrollment };
    return {
      action: "review-required",
      emailClaimHash: enrollment.request.emailClaimHash,
      device: enrollment.device,
      expiresAt: enrollment.request.deadline,
      reviewUrl: accountReviewUrl(options["account-url"], review),
      note: "Open reviewUrl in a browser and sign in again if requested. The account page will enrol this exact public device key; the encrypted private key remains local.",
    };
  }
  if (action === "status") {
    if (positional.length !== 1 || !options.account) {
      throw new Error("Usage: digitalownership device status --account [--device-file <private-key-file>]");
    }
    const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    if (!identity.email) throw new Error("The authenticated pipeline account has no usable email address.");
    const { chainId, directoryAddress } = v2Environment();
    return {
      action: "status",
      chainId,
      directoryAddress,
      ...(await readDeviceStatus({
        email: identity.email,
        chainId,
        directoryAddress,
        rpcUrl: process.env.DIGITALOWNERSHIP_V2_RPC_URL,
        deviceFile,
      })),
    };
  }
  if (action === "prepare-add") {
    if (positional.length !== 1 || !options.account || !options.role || !options["approval-device-address"] || !options.out) throw new Error("Usage: digitalownership device prepare-add --account --role pipeline|delegated|approval --approval-device-address <address> --out <prepared-add.json> [--device-file <new-device-key-file>]");
    const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    const { chainId, directoryAddress } = v2Environment();
    return { action: "prepared-device-addition", ...(await createDeviceAdditionIntent({ email: identity.email, chainId, directoryAddress, rpcUrl: process.env.DIGITALOWNERSHIP_V2_RPC_URL, deviceFile, approvalDeviceAddress: options["approval-device-address"], role: options.role })) };
  }
  if (action === "approve-add") {
    if (positional.length !== 2 || !options.account || !options.out) throw new Error("Usage: digitalownership device approve-add <prepared-add.json> --account --out <approved-add.json> [--device-file <approval-key-file>]");
    const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    const { chainId, directoryAddress } = v2Environment();
    const serialized = JSON.parse(await readFile(positional[1], "utf8"));
    const prepared = serialized?.device || serialized;
    return { action: "approved-device-addition", ...(await createDeviceAdditionApproval({ prepared, email: identity.email, chainId, directoryAddress, rpcUrl: process.env.DIGITALOWNERSHIP_V2_RPC_URL, deviceFile })) };
  }
  if (action === "submit-add") {
    if (positional.length !== 2 || !options.account || !options["result-out"]) throw new Error("Usage: digitalownership device submit-add <approved-add.json> --account --result-out <added-device-result.json>");
    const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    const serialized = JSON.parse(await readFile(positional[1], "utf8"));
    const approved = serialized?.device || serialized;
    if (!approved?.request || !approved?.authorizingDeviceSignature || !approved?.newDevicePossessionSignature) throw new Error("The approved device-addition JSON is invalid.");
    return { action: "added-device", ...(await submitV2DeviceAddition(approved, { token: identity.token, url: options["pipeline-api-url"] })) };
  }
  if (action === "revoke") {
    if (positional.length !== 1 || !options.account || !options["device-address"] || !options.out) throw new Error("Usage: digitalownership device revoke --account --device-address <address> --out <prepared-revoke.json> [--device-file <approval-key-file>]");
    const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    const { chainId, directoryAddress } = v2Environment();
    return { action: "prepared-device-revocation", ...(await createDeviceRevocation({ email: identity.email, chainId, directoryAddress, rpcUrl: process.env.DIGITALOWNERSHIP_V2_RPC_URL, deviceFile, deviceToRevoke: options["device-address"] })) };
  }
  if (action === "submit-revoke") {
    if (positional.length !== 2 || !options.account || !options["result-out"]) throw new Error("Usage: digitalownership device submit-revoke <prepared-revoke.json> --account --result-out <revoked-device-result.json>");
    const identity = await accountIdentityWithRefresh({ url: options["pipeline-api-url"] });
    const serialized = JSON.parse(await readFile(positional[1], "utf8"));
    const prepared = serialized?.device || serialized;
    if (!prepared?.request || !prepared?.authorizingDeviceSignature) throw new Error("The prepared device-revocation JSON is invalid.");
    return { action: "revoked-device", ...(await submitV2DeviceRevocation(prepared, { token: identity.token, url: options["pipeline-api-url"] })) };
  }
  throw new Error("Usage: digitalownership device <create|enroll|status|prepare-add|approve-add|submit-add|revoke|submit-revoke> ...");
}

async function v2Command(positional, options) {
  const [action, sourcePath] = positional;
  const url = options["pipeline-api-url"];
  const deviceFile = options["device-file"];
  const rpcUrl = process.env.DIGITALOWNERSHIP_V2_RPC_URL;
  if (action === "preflight") {
    const roles = new Map([["pipeline", DeviceRole.PIPELINE], ["delegated", DeviceRole.DELEGATED]]);
    if (!options.account || positional.length !== 1 || (options.role && (!deviceFile || !roles.has(options.role)))) {
      throw new Error("Usage: digitalownership v2 preflight --account [--device-file <private-key-file> [--role pipeline|delegated]]");
    }
    const identity = await accountIdentityWithRefresh({ url });
    const preflight = await getV2Preflight({ token: identity.token, url });
    if (!deviceFile) return preflight;

    const device = await readDeviceStatus({
      email: identity.email, chainId: preflight.chainId,
      directoryAddress: preflight.directoryAddress, rpcUrl, deviceFile,
    });
    const issues = [...preflight.issues];
    if (!device.active) {
      issues.push(`Device ${device.deviceAddress} is inactive for this account on Directory ${preflight.directoryAddress}. Authorize a registration device on this Directory before continuing.`);
    } else if (options.role ? device.role !== roles.get(options.role) : device.role !== DeviceRole.PIPELINE && device.role !== DeviceRole.DELEGATED) {
      issues.push(`Device ${device.deviceAddress} has role ${device.roleName}. This workflow requires ${options.role || "a Pipeline or Delegated device"}.`);
    }
    return { ...preflight, ready: preflight.ready && issues.length === 0, issues, device };
  }
  if (!new Set(["prepare-registration", "review-registration", "request-approval", "approve-registration", "submit-registration", "archive-registration", "register"]).has(action) || positional.length !== 2 || (action !== "review-registration" && !options.account)) {
    throw new Error("Usage: digitalownership v2 <prepare-registration|review-registration|request-approval|approve-registration|submit-registration|archive-registration|register> <file-or-json> [--account]");
  }
  let registryAddress = String(process.env.DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS || "").trim();
  let chainId;
  let directoryAddress;
  let identity;
  if (action === "prepare-registration" || action === "register") {
    identity = await accountIdentityWithRefresh({ url });
    const preflight = await getV2Preflight({ token: identity.token, url });
    const envDirectory = process.env.DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS?.trim();
    const envChain = process.env.DIGITALOWNERSHIP_V2_CHAIN_ID?.trim();
    if ((registryAddress && registryAddress.toLowerCase() !== preflight.registryAddress.toLowerCase()) ||
        (envDirectory && envDirectory.toLowerCase() !== preflight.directoryAddress.toLowerCase()) ||
        (envChain && BigInt(envChain) !== BigInt(preflight.chainId))) {
      throw new Error(`CLI target differs from the service. Expected chain ${preflight.chainId}, Registry ${preflight.registryAddress}, Directory ${preflight.directoryAddress}.`);
    }
    if (!preflight.ready) throw new Error(preflight.issues.join(" "));
    ({ chainId, registryAddress, directoryAddress } = preflight);
    if (["overage", "approved_additional"].includes(preflight.allowance.nextSource)) {
      process.stderr.write(`Registration uses billable allowance at CHF ${preflight.allowance.overageRateChf} per completed registration.\n`);
    }
  } else {
    if (!registryAddress) throw new Error("Set DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS before using this V2 command.");
    ({ chainId, directoryAddress } = v2Environment());
  }
  if (action === "review-registration") {
    if (options.out) throw new Error("review-registration does not create a workflow artifact. Use --result-out <review.json> to retain its read-only result.");
    const serialized = JSON.parse(await readFile(sourcePath, "utf8"));
    const prepared = serialized?.v2 || serialized;
    if (!prepared?.request || !prepared?.fingerprint?.documentFingerprint) throw new Error("The prepared registration JSON is invalid.");
    const review = v2ApprovalReview(prepared, { chainId, registryAddress });
    printV2ApprovalReview(review);
    return {
      action: "reviewed-registration",
      review,
      fingerprint: v2FingerprintSummary(prepared.fingerprint),
      registryKey: prepared.registryKey,
      note: "Read the original file separately and recalculate its SHA-512. No approval signature was created.",
    };
  }
  if (action === "approve-registration" && (!options.out || !options["confirm-sha512"])) {
    throw new Error("Usage: digitalownership v2 approve-registration <prepared.json> --account --confirm-sha512 <reviewed-SHA-512> --out <account-approval.json> [--device-file <approval-key-file>]");
  }
  identity ||= await accountIdentityWithRefresh({ url });
  if (!identity.email) throw new Error("The authenticated pipeline account has no usable email address.");
  if (action === "archive-registration") {
    if (!options["request-id"]) throw new Error("Use --request-id <completed-request-id> to archive a completed V2 registration.");
    const response = await getV2Registration(options["request-id"], { token: identity.token, url: options["pipeline-api-url"] });
    const registration = response?.registration;
    if (registration?.status !== "completed") throw new Error("Only a completed V2 registration can be archived.");
    const fingerprint = await fingerprintFile(sourcePath, { hashScope: registration.hashScope });
    requireDurableV2ArchiveDestination(sourcePath, options);
    const archive = await archiveV2Registration(sourcePath, fingerprint, registration, identity.email, options);
    const result = {
      action: "archived-completed-registration",
      requestId: registration.id,
      fingerprint: v2FingerprintSummary(fingerprint),
      registryKey: registration?.result?.relay?.registryKey || "",
      ...(registration.approvalMode === "required" ? { authorizationMode: "account-approved", approvalDeviceAddress: registration.approvalDeviceAddress || "" } : registration.approvalMode === "none" ? { authorizationMode: "delegated" } : {}),
      archive: archiveSummary(archive),
    };
    return options.verbose ? { ...result, registration } : result;
  }
  if (action === "request-approval") {
    const serialized = JSON.parse(await readFile(sourcePath, "utf8"));
    const prepared = serialized?.v2 || serialized;
    if (!prepared?.request || !prepared?.fingerprint?.documentFingerprint || !prepared?.deviceSignature) {
      throw new Error("The prepared registration JSON is invalid.");
    }
    const submitted = await requestV2AccountApproval({ fingerprint: prepared.fingerprint, intent: prepared }, { token: identity.token, url: options["pipeline-api-url"] });
    return {
      action: "requested-browser-approval",
      fingerprint: v2FingerprintSummary(prepared.fingerprint),
      registryKey: prepared.registryKey,
      requestId: submitted?.registration?.id || "",
      status: submitted?.registration?.status || "",
      reviewUrl: submitted?.reviewUrl || "",
      note: "Open reviewUrl in the account browser to review and approve this exact registration.",
    };
  }
  if (action === "approve-registration") {
    const serialized = JSON.parse(await readFile(sourcePath, "utf8"));
    const prepared = serialized?.v2 || serialized;
    if (!prepared?.request || !prepared?.fingerprint?.documentFingerprint) throw new Error("The prepared registration JSON is invalid.");
    const review = v2ApprovalReview(prepared, { chainId, registryAddress });
    const expectedSha512 = String(prepared.fingerprint.documentFingerprint).toLowerCase();
    const confirmedSha512 = String(options["confirm-sha512"] || "").trim().toLowerCase();
    if (confirmedSha512 !== expectedSha512) {
      throw new Error("--confirm-sha512 does not match the reviewed file SHA-512. No approval signature was created.");
    }
    printV2ApprovalReview(review, { signing: true });
    const approval = await createAccountApproval({
      request: prepared.request, email: identity.email, chainId, registryAddress, directoryAddress,
      rpcUrl: process.env.DIGITALOWNERSHIP_V2_RPC_URL, deviceFile: options["device-file"] || defaultDeviceFile(),
    });
    return { action: "account-approved-registration", review, fingerprint: v2FingerprintSummary(prepared.fingerprint), registryKey: prepared.registryKey, ...approval };
  }
  if (action === "submit-registration") {
    if (!options["approval-file"]) throw new Error("Use --approval-file <approval.json> to submit an account-approved V2 registration.");
    const serialized = JSON.parse(await readFile(sourcePath, "utf8"));
    const prepared = serialized?.v2 || serialized;
    const approvalSerialized = JSON.parse(await readFile(options["approval-file"], "utf8"));
    const approval = approvalSerialized?.v2 || approvalSerialized;
    if (!prepared?.fingerprint || !prepared?.request || !prepared?.deviceSignature || !approval?.approvalSignature || !approval?.approvalDeviceAddress) throw new Error("The prepared registration or approval JSON is invalid.");
    if (JSON.stringify(approval.request) !== JSON.stringify(prepared.request)) throw new Error("The approval does not cover this exact prepared registration request.");
    const submitted = await submitV2Registration({ fingerprint: prepared.fingerprint, intent: prepared, approvalMode: "required", approvalSignature: approval.approvalSignature, approvalDeviceAddress: approval.approvalDeviceAddress }, { token: identity.token, url: options["pipeline-api-url"] });
    const result = { action: "queued-account-approved-registration", fingerprint: prepared.fingerprint, intent: prepared, registration: submitted.registration };
    if (!options.wait) return options.verbose ? result : v2RegistrationSummary(result);
    const registration = await waitForV2Registration(submitted.registration.id, { token: identity.token, url: options["pipeline-api-url"] });
    if (registration.status !== "completed") throw new Error(registration.error || "V2 registration failed.");
    const archiveSource = requireV2ArchiveSource(options);
    if (archiveSource) requireDurableV2ArchiveDestination(archiveSource, options);
    const archive = archiveSource ? await archiveV2Registration(archiveSource, prepared.fingerprint, registration, identity.email, options) : null;
    const completed = { ...result, registration, ...(archive ? { archive } : {}) };
    return options.verbose ? completed : v2RegistrationSummary(completed);
  }
  const fingerprint = await fingerprintFile(sourcePath);
  const prepared = {
    action: "prepared-registration",
    fingerprint,
    ...(await createRegistrationIntent({
      documentFingerprint: fingerprint.documentFingerprint,
      email: identity.email,
      chainId,
      registryAddress,
      directoryAddress,
      rpcUrl,
      deviceFile: deviceFile || defaultDeviceFile(),
      // Account review should have time to cross devices and time zones. A
      // Delegated registration retains the short default in createRegistrationIntent.
      lifetimeSeconds: action === "prepare-registration" ? Number(options["approval-window-seconds"] || 259200) : undefined,
      requiredRole: action === "register" ? DeviceRole.DELEGATED : DeviceRole.PIPELINE,
    })),
    note: "Prepared locally. This does not upload the file, spend a credit, or submit a blockchain transaction.",
  };
  if (action === "prepare-registration") {
    if (!options.out) throw new Error("Usage: digitalownership v2 prepare-registration <file> --account --out <prepared.json> [--approval-window-seconds <1-604800>] [--device-file <private-key-file>] [--verbose]");
    if (options.verbose || options.out) return prepared;
    return {
      action: prepared.action,
      fingerprint: v2FingerprintSummary(fingerprint),
      registryKey: prepared.registryKey,
      note: prepared.note,
    };
  }
  if (options.approval !== "none") throw new Error("For account approval, run prepare-registration, approve-registration on the approval device, then submit-registration. Direct register requires --approval none.");
  const submitted = await submitV2Registration({ fingerprint, intent: prepared, approvalMode: "none" }, { token: identity.token, url: options["pipeline-api-url"] });
  const result = { action: "queued-registration", fingerprint, intent: prepared, registration: submitted.registration };
  if (!options.wait) return options.verbose ? result : v2RegistrationSummary(result);
  const registration = await waitForV2Registration(submitted.registration.id, { token: identity.token, url: options["pipeline-api-url"] });
  if (registration.status !== "completed") throw new Error(registration.error || "V2 registration failed.");
  const archiveSource = requireV2ArchiveSource(options, sourcePath);
  requireDurableV2ArchiveDestination(archiveSource, options);
  const archive = await archiveV2Registration(archiveSource, fingerprint, registration, identity.email, options);
  const completed = { ...result, registration, archive };
  return options.verbose ? completed : v2RegistrationSummary(completed);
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
  if (!token && process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL) {
    token = (await issueAccessToken({ url })).accessToken;
  }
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

async function writeWorkflowArtifact(outputPath, payload, label) {
  const destination = path.resolve(outputPath);
  await mkdir(path.dirname(destination), { recursive: true });
  try {
    await writeFile(destination, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`Refusing to overwrite existing ${label}: ${destination}`);
    throw new Error(`Cannot write ${label}: ${error.message}`);
  }
  return destination;
}

async function emitJson(payload, options = {}) {
  if (!options["result-out"]) {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
    return;
  }
  await assertNewFile(path.resolve(options["result-out"]), "command result");
  const resultPath = await writeWorkflowArtifact(options["result-out"], payload, "command result");
  process.stdout.write(`${JSON.stringify({
    ok: payload.ok !== false,
    resultPath,
    note: "Command result written without overwriting an existing file.",
  })}\n`);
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

const provenanceExampleDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../examples/model-provenance",
);

async function scaffoldProvenanceWorkspace(destination) {
  const { workspacePath, reusedEmptyDirectory } = await createEmptyProvenanceWorkspace(destination);

  const entries = await readdir(provenanceExampleDirectory);
  for (const entry of entries) {
    await cp(
      path.join(provenanceExampleDirectory, entry),
      path.join(workspacePath, entry),
      { recursive: true, errorOnExist: true, force: false },
    );
  }

  return {
    action: "scaffolded",
    workspacePath,
    reusedEmptyDirectory,
    nextCommand: "digitalownership provenance verify --base-dir . --output artifacts/model-v1.json --attestation evidence/training-v1.run-attestation.json",
  };
}

async function createEmptyProvenanceWorkspace(destination) {
  const workspacePath = path.resolve(destination);
  let existed = false;
  try {
    const stat = await lstat(workspacePath);
    if (!stat.isDirectory()) throw new Error(`Provenance workspace path is not a directory: ${workspacePath}`);
    existed = true;
    if ((await readdir(workspacePath)).length) {
      throw new Error(`Refusing to scaffold into a non-empty directory: ${workspacePath}`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await mkdir(workspacePath, { recursive: true });
  }

  return { workspacePath, reusedEmptyDirectory: existed };
}

function provenanceProjectReadme(kind) {
  const isTraining = kind === "training-run";
  const templateName = isTraining ? "training.template.json" : "software-run.template.json";
  const dataManifestName = isTraining ? "training-data-v1.dataset-manifest.json" : "input-data-v1.dataset-manifest.json";
  const outputDescription = isTraining ? "model output" : "software output";
  const dataDescription = isTraining ? "training input" : "input";
  const dataArtifactName = isTraining ? "trainingData" : "inputs";
  return `# Run Provenance Workspace

This folder is a blank workspace for one declared ${isTraining ? "training" : "software"} run.
Files become provenance evidence only when they are explicitly listed in the
lineage declaration or a generated dataset manifest.

1. Add ${dataDescription} files only under \`data/\`.
2. Add the actual source code under \`src/\`.
3. Add the fixed run configuration under \`config/\` and dependency lock file
   or environment declaration under \`environment/\`.
4. Keep notes in \`docs/\`; they are not evidence unless you explicitly add
   them to the lineage template.

## First evidence-building action: create the dataset manifest

After the ${dataDescription} files have been placed in \`data/\`, run:

   \`digitalownership provenance dataset-manifest ./data --base-dir . --dataset-id <id> --out evidence/${dataManifestName}\`

This writes a JSON inventory of every regular file in \`data/\`, including its
relative path, byte count, and SHA-512. It does not upload data or register
anything. Later provenance verification re-inventories \`data/\` and fails if
a listed file changed or an undeclared file was added or removed.

5. Edit \`evidence/${templateName}\` with the actual paths, source
   revision, command, parameters, purpose, and intended ${outputDescription}. Its
   \`${dataArtifactName}\` path should point to the manifest you just created.
6. Prepare the lineage declaration before running the job. After the job,
   register the output, create the run attestation, register it, and retain the
   files and receipts together.

See the provenance pipeline quick start in the DigitalOwnership CLI repository
for the complete reviewed and Delegated registration flows.
`;
}

async function initializeProvenanceProject(destination, { kind, createdAt } = {}) {
  const { workspacePath, reusedEmptyDirectory } = await createEmptyProvenanceWorkspace(destination);
  const directories = ["data", "src", "config", "environment", "docs", "out", "evidence/receipts"];
  for (const directory of directories) await mkdir(path.join(workspacePath, directory), { recursive: true });
  const template = createLineageTemplate({ kind, createdAt });
  const templateName = kind === "software-run" ? "software-run.template.json" : "training.template.json";
  const templatePath = path.join(workspacePath, "evidence", templateName);
  await writeNewJson(templatePath, template, "provenance template");
  await writeFile(path.join(workspacePath, "README.md"), provenanceProjectReadme(kind), { encoding: "utf8", flag: "wx" });
  await writeFile(path.join(workspacePath, ".gitignore"), ".env\nevidence/receipts/\nDigitalOwnershipArchive/\n", { encoding: "utf8", flag: "wx" });

  return {
    action: "project-initialized",
    workspacePath,
    reusedEmptyDirectory,
    templatePath,
    directories,
    nextCommand: `Add the real data, code, configuration, and environment files; then edit evidence/${templateName}.`,
  };
}

async function provenanceCommand(positional, options) {
  const [action, directory, target] = positional;
  const baseDir = provenanceBaseDir(options);
  if (action === "scaffold") {
    if (positional.length !== 2) {
      throw new Error("Usage: digitalownership provenance scaffold <empty-directory>");
    }
    return scaffoldProvenanceWorkspace(provenancePath(directory, baseDir));
  }
  if (action === "project") {
    if (directory !== "init" || positional.length !== 3) {
      throw new Error("Usage: digitalownership provenance project init <empty-directory> [--kind training-run|software-run] [--created-at <ISO-8601>]");
    }
    return initializeProvenanceProject(provenancePath(target, baseDir), {
      kind: options.kind || "training-run",
      createdAt: options["created-at"],
    });
  }
  if (action === "init") {
    if (positional.length !== 1 || !options.kind || !options.out) {
      throw new Error("Usage: digitalownership provenance init --kind training-run|software-run --out <template.json> [--created-at <ISO-8601>]");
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
    if (positional.length !== 1 || !options.lineage || !options.output || !options.out) {
      throw new Error("Usage: digitalownership provenance attest --lineage <lineage.json> --output <file> --out <attestation.json> [--metrics <report>] [--lineage-receipt <receipt.json>] [--output-receipt <receipt.json>] [--metrics-receipt <receipt.json>] [--base-dir <directory>]");
    }
    const attestation = await createRunAttestation(options.lineage, options.output, {
      baseDir,
      metricsPath: options.metrics,
      attestationId: options["attestation-id"],
      createdAt: options["created-at"],
      lineageRegistryKey: options["lineage-registry-key"],
      outputRegistryKey: options["output-registry-key"],
      metricsRegistryKey: options["metrics-registry-key"],
      lineageReceiptPath: options["lineage-receipt"],
      outputReceiptPath: options["output-receipt"],
      metricsReceiptPath: options["metrics-receipt"],
    });
    const outputPath = provenancePath(options.out, baseDir);
    await writeNewJson(outputPath, attestation, "run attestation");
    return { attestationPath: outputPath, baseDir, attestation };
  }
  if (action === "verify") {
    if (positional.length !== 1 || !options.output || !options.attestation) {
      throw new Error("Usage: digitalownership provenance verify --output <file> --attestation <attestation.json> [--base-dir <directory>]");
    }
    const attestation = await readProvenanceJson(provenancePath(options.attestation, baseDir), "run attestation JSON");
    return { baseDir, ...(await verifyRunAttestation(attestation, options.output, { baseDir })) };
  }
  throw new Error("Usage: digitalownership provenance <scaffold|project|init|dataset-manifest|prepare|attest|verify> ...");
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
  if (options.out && options["result-out"] && path.resolve(options.out) === path.resolve(options["result-out"])) {
    throw new Error("--out and --result-out must name different files.");
  }
  if (options["result-out"]) await assertNewFile(path.resolve(options["result-out"]), "command result");

  if (command === "provenance") {
    await emitJson({ ok: true, provenance: await provenanceCommand(positional, options) }, options);
    return;
  }

  if (command === "device") {
    const artifactActions = new Set(["prepare-add", "approve-add", "revoke"]);
    if (artifactActions.has(positional[0]) && options.out) await assertNewFile(path.resolve(options.out), "workflow artifact");
    const device = await deviceCommand(positional, options);
    if (artifactActions.has(positional[0])) {
      const artifactPath = await writeWorkflowArtifact(options.out, { ok: true, device }, "workflow artifact");
      await emitJson({ ok: true, device: { action: device.action, artifactPath, note: "Workflow artifact written without overwriting an existing file." } }, options);
      return;
    }
    await emitJson({ ok: true, device }, options);
    return;
  }

  if (command === "v2") {
    if (positional[0] === "create-time-capsule") {
      if (positional.length !== 2) throw new Error("Provide exactly one registered file for create-time-capsule.");
      if (options.out) await assertNewFile(path.resolve(options.out), "time capsule");
      await emitJson({ ok: true, v2: await createTimeCapsule(positional[1], options) }, { ...options, out: undefined });
      return;
    }
    const artifactActions = new Set(["prepare-registration", "approve-registration"]);
    if (artifactActions.has(positional[0]) && options.out) await assertNewFile(path.resolve(options.out), "workflow artifact");
    const v2 = await v2Command(positional, options);
    if (artifactActions.has(positional[0])) {
      const artifactPath = await writeWorkflowArtifact(options.out, { ok: true, v2 }, "workflow artifact");
      await emitJson({ ok: true, v2: { action: v2.action, artifactPath, note: "Workflow artifact written without overwriting an existing file." } }, options);
      return;
    }
    await emitJson({ ok: true, v2 }, options);
    return;
  }

  if (command === "publication") {
    if (positional[0] === "retain") {
      if (positional.length !== 1 || !options.receipt?.trim() || !options.file?.trim() || !options.out?.trim()) {
        throw new Error("Usage: digitalownership publication retain --receipt <receipt.json> --file <registered-file> --out <private-copy>");
      }
      await emitJson({ ok: true, retained: await retainPublicationFile(options) }, options);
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
      await emitJson({ ok: true, publication: result }, options);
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
    await emitJson({ ok: true, manifestPath: options.out, archive: { path: options.archive, fingerprint: archiveFingerprint }, manifest }, options);
    return;
  }
  if (command === "fingerprint") {
    if (positional.length !== 1) throw new Error("Usage: digitalownership fingerprint <file>");
    await emitJson({ ok: true, fingerprint: await fingerprintFile(positional[0]) }, options);
    return;
  }
  if (command === "verify") {
    if (positional.length !== 1) throw new Error("Usage: digitalownership verify <file> [--email <registration-email>]");
    const result = await verifyFile(positional[0], { email: options.email || "", url, verbose: Boolean(options.verbose) });
    await emitJson({ ok: result.verified, ...result }, options);
    if (!result.verified) process.exitCode = 1;
    return;
  }
  if (command === "doctor") {
    if (positional.length) throw new Error("Usage: digitalownership doctor [--verification-url <url>]");
    await emitJson({ ok: true, doctor: await doctor({ url }) }, options);
    return;
  }
  if (command === "token") {
    if (positional.length) throw new Error("Usage: digitalownership token [--pipeline-api-url <url>]");
    const result = await issueAccessToken({ url: options["pipeline-api-url"] });
    await emitJson({ ok: true, ...result }, options);
    return;
  }
  if (command === "balance") {
    if (positional.length) throw new Error("Usage: digitalownership balance [--pipeline-api-url <url>]");
    await emitJson({ ok: true, ...(await getBalance({ url: options["pipeline-api-url"] })) }, options);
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
        await emitJson({ ok: true, ...result, approval }, options);
        return;
      }
      showApproval(approval, "Open the browser approval URL");
      const approved = await waitForApproval(approval.id, { token: identity.token, url: options["pipeline-api-url"] });
      if (approved.status !== "approved" || !approved.registrationRequestId) throw new Error(`Pipeline approval is ${approved.status || "not approved"}.`);
      const registration = await waitForRegistration(approved.registrationRequestId, { token: identity.token, url: options["pipeline-api-url"] });
      if (registration.status !== "completed") throw new Error(registration.error || "Registration failed.");
      const archive = await writeArchiveReceipt({ sourcePath: positional[0], fingerprint: result.fingerprint, registration, accountEmail: identity.email, noArchive: Boolean(options["no-archive"]), receiptOut: options["receipt-out"], archiveDir: options["archive-dir"] });
      await emitJson({ ok: true, ...result, approval: approved, registration, archive }, options);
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
      await emitJson({ ok: true, ...result }, options);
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
    await emitJson({ ok: true, ...result, registration, archive }, options);
    return;
  }
  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => fail(error.message || "Command failed."));
