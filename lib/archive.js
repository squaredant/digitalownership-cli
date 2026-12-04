import { chmod, copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { verifyFile } from "./verification.js";

const CLI_VERSION = "0.1.6";

export function archiveFileName(sourcePath, fingerprint, registryKey = "") {
  const extension = path.extname(sourcePath);
  const base = path.basename(sourcePath, extension);
  const normalizedKey = String(registryKey || "").trim().toLowerCase();
  const keyFragment = /^0x[0-9a-f]{64}$/.test(normalizedKey)
    ? normalizedKey.slice(-16)
    : fingerprint.documentFingerprint.slice(-16);
  return `${base}.${keyFragment}.registered${extension}`;
}

function networkForChainId(chainId) {
  switch (String(chainId || "").trim().toLowerCase()) {
    case "0xa4b1": return "arbitrum-one";
    case "0x66eee": return "arbitrum-sepolia";
    default: return "";
  }
}

function transactionUrlForChainId(chainId, transactionHash) {
  if (!transactionHash) return "";
  switch (networkForChainId(chainId)) {
    case "arbitrum-one": return `https://arbiscan.io/tx/${transactionHash}`;
    case "arbitrum-sepolia": return `https://sepolia.arbiscan.io/tx/${transactionHash}`;
    default: return "";
  }
}

function receiptRecord({ sourcePath, archivePath, fingerprint, registration, accountEmail, v2Provenance = null }) {
  const result = registration?.result || {};
  const relay = result.relay || {};
  const registered = result.registration || {};
  const transactionHash = relay.transactionHash || registered.transactionHash || "";
  const chainId = registered.chainId || relay.chainId || registration.chainId || "";
  const authorizationMode = Number(relay.authorizationMode ?? registered.authorizationMode ?? (registration.approvalMode === "required" ? 2 : registration.approvalMode === "none" ? 1 : 0));
  const approvalDeviceAddress = relay.approvalDeviceAddress || registered.approvalDeviceAddress || registration.approvalDeviceAddress || "";
  // In V2 the registry's `registrant` is the public address of the device
  // which authorized the registration. Keep the historic field below, but
  // make that meaning explicit for receipts used in audits.
  const authorizationDeviceAddress = relay.deviceAddress
    || registered.deviceAddress
    || registration.deviceAddress
    || relay.registrant
    || registered.registrant
    || "";
  const registrationMethod = authorizationMode === 2
    ? "v2_account_approved"
    : authorizationMode === 1
      ? "v2_delegated_device"
      : registered.registrationMethod || "email_anchored_account";
  return {
    schema: "digitalownership-local-record-v1",
    tool: "digitalownership-cli",
    toolVersion: CLI_VERSION,
    status: registered.alreadyRegistered ? "already_registered" : "registered",
    sourceFileName: path.basename(sourcePath),
    archiveFileName: archivePath ? path.basename(archivePath) : "",
    archivePath: archivePath || "",
    documentHash: fingerprint.documentFingerprint,
    hashAlgorithm: fingerprint.hashAlgorithm,
    hashScope: fingerprint.hashScope,
    format: fingerprint.format,
    registryKey: registered.documentHash || relay.registryKey || registration.registryKey || "",
    registrationMethod,
    ...(authorizationMode ? { authorizationMode: authorizationMode === 2 ? "account-approved" : authorizationMode === 1 ? "delegated" : "unknown" } : {}),
    ...(authorizationMode && authorizationDeviceAddress ? {
      authorizationDeviceAddress,
      authorizationDeviceRole: authorizationMode === 2 ? "pipeline" : authorizationMode === 1 ? "delegated" : "unknown",
    } : {}),
    ...(authorizationMode === 2 && approvalDeviceAddress ? { approvalDeviceAddress } : {}),
    // `registrationWallet` is a V1 compatibility field. In V2 it merely
    // repeats `authorizationDeviceAddress`, so omit it from new V2 receipts.
    ...(!authorizationMode && (relay.registrant || registered.registrant) ? { registrationWallet: relay.registrant || registered.registrant } : {}),
    contract: relay.registryAddress || registered.registryAddress || registration.registryAddress || "",
    ...(authorizationMode && (registration.directoryAddress || relay.directoryAddress) ? {
      directoryAddress: registration.directoryAddress || relay.directoryAddress,
    } : {}),
    ...(registered.allowance ? { allowance: registered.allowance } : {}),
    chainId,
    network: networkForChainId(chainId),
    transactionHash,
    transactionUrl: transactionUrlForChainId(chainId, transactionHash),
    registeredAt: relay.registeredAt || registered.registeredAt || "",
    blockNumber: String(registered.blockNumber ?? relay.blockNumber ?? ""),
    ...((registered.blockHash || relay.blockHash) ? { blockHash: registered.blockHash || relay.blockHash } : {}),
    ...((registered.transactionIndex ?? relay.transactionIndex) !== undefined ? { transactionIndex: String(registered.transactionIndex ?? relay.transactionIndex) } : {}),
    ...((registered.logIndex ?? relay.logIndex) !== undefined ? { logIndex: String(registered.logIndex ?? relay.logIndex) } : {}),
    ...((registered.eventName || relay.eventName) ? { eventName: registered.eventName || relay.eventName } : {}),
    // These fields describe the legacy registry event and have no V2
    // equivalent. Do not write misleading empty placeholders in V2 receipts.
    ...(!authorizationMode && (registered.eventRegistryKey || relay.eventRegistryKey) ? { eventRegistryKey: registered.eventRegistryKey || relay.eventRegistryKey } : {}),
    ...(!authorizationMode && (registered.eventRegistrant || relay.eventRegistrant) ? { eventRegistrant: registered.eventRegistrant || relay.eventRegistrant } : {}),
    ...(!authorizationMode && (registered.eventRegisteredAt || relay.eventRegisteredAt) ? { eventRegisteredAt: registered.eventRegisteredAt || relay.eventRegisteredAt } : {}),
    ...((registered.transactionStatus || relay.transactionStatus) ? { transactionStatus: registered.transactionStatus || relay.transactionStatus } : {}),
    registrationStartedAt: registration.createdAt || "",
    ...(authorizationMode ? { requestId: registration.id } : { pipelineRequestId: registration.id }),
    ...(registration.clientReference ? { clientReference: registration.clientReference } : {}),
    ...(authorizationMode && v2Provenance?.authorizationDeviceAddress === authorizationDeviceAddress ? {
      ...(v2Provenance.directoryAddress ? { directoryAddress: v2Provenance.directoryAddress } : {}),
      ...(v2Provenance.sourceFingerprintCommitment ? { sourceFingerprintCommitment: v2Provenance.sourceFingerprintCommitment } : {}),
      ...(v2Provenance.emailClaimHash ? { emailClaimHash: v2Provenance.emailClaimHash } : {}),
      ...(v2Provenance.accountEpoch ? { accountEpoch: v2Provenance.accountEpoch } : {}),
      ...(typeof v2Provenance.authorizationDeviceAuthorizedAtRegistration === "boolean" ? { authorizationDeviceAuthorizedAtRegistration: v2Provenance.authorizationDeviceAuthorizedAtRegistration } : {}),
      ...(typeof v2Provenance.approvalDeviceAuthorizedAtRegistration === "boolean" ? { approvalDeviceAuthorizedAtRegistration: v2Provenance.approvalDeviceAuthorizedAtRegistration } : {}),
      ...(v2Provenance.deviceLifecycleStatus ? { deviceLifecycleStatus: v2Provenance.deviceLifecycleStatus } : {}),
      ...(v2Provenance.deviceLifecycleReason ? { deviceLifecycleReason: v2Provenance.deviceLifecycleReason } : {}),
      ...(v2Provenance.deviceLifecycleApprovalDeviceAddress ? { deviceLifecycleApprovalDeviceAddress: v2Provenance.deviceLifecycleApprovalDeviceAddress } : {}),
      ...(v2Provenance.deviceLifecycleTransactionHash ? { deviceLifecycleTransactionHash: v2Provenance.deviceLifecycleTransactionHash } : {}),
      ...(v2Provenance.deviceLifecycleBlockNumber ? { deviceLifecycleBlockNumber: v2Provenance.deviceLifecycleBlockNumber } : {}),
    } : {}),
    accountEmail,
    createdAt: new Date().toISOString(),
  };
}

export async function writeArchiveReceipt({ sourcePath, fingerprint, registration, accountEmail, receiptOut, archiveDir, noArchive = false, v2Provenance: suppliedV2Provenance = null }) {
  if (noArchive && !receiptOut) {
    throw new Error("--no-archive requires --receipt-out <path> so the registration receipt is retained.");
  }
  let archivePath = "";
  let outputPath = receiptOut || "";
  if (!noArchive) {
    const directory = archiveDir
      ? path.resolve(archiveDir)
      : path.join(path.dirname(path.resolve(sourcePath)), "DigitalOwnershipArchive");
    await mkdir(directory, { recursive: true });
    const registryKey = registration?.result?.registration?.documentHash || "";
    archivePath = path.join(directory, archiveFileName(sourcePath, fingerprint, registryKey));
    await copyFile(sourcePath, archivePath);
    // This is a local accidental-edit safeguard, not immutable storage.
    await chmod(archivePath, 0o444);
    outputPath = path.join(directory, ".DigitalOwnershipRecords", `${path.basename(archivePath)}.digitalownership.json`);
  }
  let v2Provenance = suppliedV2Provenance;
  const authorizationMode = Number(registration?.result?.relay?.authorizationMode ?? registration?.result?.registration?.authorizationMode ?? 0);
  if (authorizationMode) {
    try {
      const verification = await verifyFile(sourcePath, { email: accountEmail });
      if (verification?.protocol === "v2" && verification?.verified) {
        v2Provenance = {
          ...verification.registration,
          directoryAddress: verification.directoryAddress,
          sourceFingerprintCommitment: verification.sourceFingerprintCommitment,
          emailClaimHash: verification.emailClaimHash,
        };
      }
    } catch {
      // Lifecycle provenance is supplemental public-RPC enrichment. A transient
      // verifier failure must never discard a completed registration receipt.
    }
  }
  const receipt = receiptRecord({ sourcePath, archivePath, fingerprint, registration, accountEmail, v2Provenance });
  await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  if (!noArchive) await chmod(outputPath, 0o444);
  return { archivePath, receiptPath: outputPath, receipt };
}
