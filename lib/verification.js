import { EXACT_FILE_HASH_SCOPE, fingerprintFile } from "./fingerprint.js";
import { ethers } from "ethers";

export const DEFAULT_VERIFICATION_URL = "https://digitalownership.squaredant.com/api/verify/hash";

function verificationUrl(configuredUrl) {
  const value = configuredUrl || process.env.DIGITALOWNERSHIP_VERIFICATION_URL || DEFAULT_VERIFICATION_URL;
  try {
    return new URL(value);
  } catch {
    throw new Error("DIGITALOWNERSHIP_VERIFICATION_URL must be an absolute URL.");
  }
}

async function fetchJson(url, body) {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new Error(`Could not reach the verification service: ${error.message}`);
  }
  const responseBody = await response.json().catch(() => ({}));
  return { response, body: responseBody };
}

function normalizedVerificationResult(body) {
  const { registryKey, owner: legacyOwner, registrant, ...verification } = body || {};
  const resolvedRegistrant = registrant || legacyOwner || "";
  return {
    registryKey,
    verification: {
      ...verification,
      ...(resolvedRegistrant ? { registrant: resolvedRegistrant } : {}),
    },
  };
}

const V2_REGISTRY_ABI = [
  "function accountKeyDirectory() view returns (address)",
  "function registryKey(bytes32 sourceFingerprintCommitment,bytes32 emailClaimHash) view returns (bytes32)",
  "function isRegistered(bytes32 registryKey) view returns (bool)",
  "function getRegistration(bytes32 registryKey) view returns ((bytes32 emailClaimHash,address deviceAddress,address approvalDeviceAddress,uint32 accountEpoch,uint64 registeredAt,uint8 authorizationMode,bool exists))",
];
const V2_DIRECTORY_ABI = [
  "function wasActiveWithRoleAt(bytes32 emailClaimHash,address deviceAddress,uint32 accountEpoch,uint64 timestamp,uint8 expectedRole) view returns (bool)",
  "event InitialKeyAdded(bytes32 indexed emailClaimHash,address indexed deviceAddress,uint32 accountEpoch,uint8 role,uint64 activeFrom,uint64 expiresAt)",
  "event KeyAdded(bytes32 indexed emailClaimHash,address indexed deviceAddress,address indexed authorizedBy,uint32 accountEpoch,uint8 role,uint64 activeFrom,uint64 expiresAt)",
  "event AccountRecovered(bytes32 indexed emailClaimHash,address indexed newDeviceAddress,uint32 previousEpoch,uint32 newEpoch,uint64 recoveredAt,uint64 expiresAt)",
];
const DEFAULT_V2_DIRECTORY_EVENT_LOOKBACK_BLOCKS = 50_000;

function normalizeEmailClaim(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error("A valid email address is required to check V2 registrations.");
  return ethers.keccak256(ethers.toUtf8Bytes(`digitalownership-email-v2:email:${normalized}`));
}

function configuredV2(options = {}) {
  const chainId = String(options.v2ChainId || process.env.DIGITALOWNERSHIP_V2_CHAIN_ID || "").trim();
  const registryAddress = String(options.v2RegistryAddress || process.env.DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS || "").trim();
  const directoryAddress = String(options.v2DirectoryAddress || process.env.DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS || "").trim();
  const rpcUrl = String(options.v2RpcUrl || process.env.DIGITALOWNERSHIP_V2_RPC_URL || "").trim();
  if (!chainId && !registryAddress && !directoryAddress && !rpcUrl) return null;
  if (!chainId || !registryAddress || !directoryAddress || !rpcUrl) {
    throw new Error("V2 verification configuration is incomplete. Set DIGITALOWNERSHIP_V2_CHAIN_ID, DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS, DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS, and DIGITALOWNERSHIP_V2_RPC_URL.");
  }
  if (!ethers.isAddress(registryAddress) || !ethers.isAddress(directoryAddress)) throw new Error("V2 registry and directory addresses must be valid Ethereum addresses.");
  const normalizedChainId = BigInt(chainId);
  if (normalizedChainId <= 0n) throw new Error("DIGITALOWNERSHIP_V2_CHAIN_ID must be a positive chain ID.");
  return { chainId: normalizedChainId, registryAddress: ethers.getAddress(registryAddress), directoryAddress: ethers.getAddress(directoryAddress), rpcUrl };
}

function lifecycleResult(event, status, fromBlock, toBlock) {
  const common = {
    deviceLifecycleStatus: status,
    deviceLifecycleLookupFromBlock: String(fromBlock),
    deviceLifecycleLookupToBlock: String(toBlock),
    deviceLifecycleTransactionHash: event.transactionHash || "",
    deviceLifecycleBlockNumber: String(event.blockNumber ?? ""),
  };
  return status === "added-by-approval"
    ? { ...common, deviceLifecycleApprovalDeviceAddress: event.args.authorizedBy }
    : common;
}

async function findV2DeviceLifecycle(directory, provider, emailClaimHash, deviceAddress, registrationBlock) {
  try {
    const latestBlock = registrationBlock ?? await provider.getBlockNumber();
    const configuredFrom = Number(process.env.DIGITALOWNERSHIP_V2_DIRECTORY_EVENT_FROM_BLOCK || "");
    const hasConfiguredFrom = Number.isSafeInteger(configuredFrom) && configuredFrom >= 0;
    const fromBlock = hasConfiguredFrom
      ? configuredFrom
      : Math.max(0, Number(latestBlock) - DEFAULT_V2_DIRECTORY_EVENT_LOOKBACK_BLOCKS);
    for (let chunkTo = Number(latestBlock); chunkTo >= fromBlock; chunkTo -= DEFAULT_V2_DIRECTORY_EVENT_LOOKBACK_BLOCKS) {
      const chunkFrom = Math.max(fromBlock, chunkTo - DEFAULT_V2_DIRECTORY_EVENT_LOOKBACK_BLOCKS + 1);
      const [added, initial, recovered] = await Promise.all([
        directory.queryFilter(directory.filters.KeyAdded(emailClaimHash, deviceAddress), chunkFrom, chunkTo),
        directory.queryFilter(directory.filters.InitialKeyAdded(emailClaimHash, deviceAddress), chunkFrom, chunkTo),
        directory.queryFilter(directory.filters.AccountRecovered(emailClaimHash, deviceAddress), chunkFrom, chunkTo),
      ]);
      const latest = [
        ...added.map((event) => ({ event, status: "added-by-approval" })),
        ...initial.map((event) => ({ event, status: "initial-account-key" })),
        ...recovered.map((event) => ({ event, status: "account-recovery" })),
      ].sort((left, right) => (right.event.blockNumber - left.event.blockNumber)
        || Number(right.event.index ?? right.event.logIndex ?? 0) - Number(left.event.index ?? left.event.logIndex ?? 0)).at(0);
      if (latest) return lifecycleResult(latest.event, latest.status, fromBlock, latestBlock);
    }
    return hasConfiguredFrom
      ? {
        deviceLifecycleStatus: "history-event-not-found",
        deviceLifecycleReason: "No matching device lifecycle event was found in the configured directory history range.",
        deviceLifecycleLookupFromBlock: String(fromBlock),
        deviceLifecycleLookupToBlock: String(latestBlock),
      }
      : {
        deviceLifecycleStatus: "history-range-not-searched",
        deviceLifecycleReason: "No directory deployment block was configured; only the most recent 50000 blocks before registration were searched.",
        deviceLifecycleLookupFromBlock: String(fromBlock),
        deviceLifecycleLookupToBlock: String(latestBlock),
      };
  } catch (error) {
    return {
      deviceLifecycleStatus: "rpc-history-unavailable",
      deviceLifecycleReason: String(error?.shortMessage || error?.message || "The RPC provider could not serve historical directory events.").slice(0, 300),
    };
  }
}

async function verifyV2Fingerprint(fingerprint, email, configuration, providerOverride) {
  const provider = providerOverride || new ethers.JsonRpcProvider(configuration.rpcUrl, configuration.chainId);
  const network = await provider.getNetwork();
  if (network.chainId !== configuration.chainId) throw new Error(`V2 RPC returned chain ${network.chainId}, expected ${configuration.chainId}.`);
  const registry = new ethers.Contract(configuration.registryAddress, V2_REGISTRY_ABI, provider);
  const configuredDirectory = ethers.getAddress(await registry.accountKeyDirectory());
  if (configuredDirectory !== configuration.directoryAddress) throw new Error("The configured V2 registry points to a different account-key directory.");
  const emailClaimHash = normalizeEmailClaim(email);
  const sourceFingerprintCommitment = ethers.keccak256(ethers.toUtf8Bytes(fingerprint.documentFingerprint));
  const registryKey = await registry.registryKey(sourceFingerprintCommitment, emailClaimHash);
  if (!await registry.isRegistered(registryKey)) {
    return { configured: true, checked: true, verified: false, chainId: configuration.chainId.toString(), registryAddress: configuration.registryAddress, directoryAddress: configuration.directoryAddress, registryKey: "" };
  }
  const registration = await registry.getRegistration(registryKey);
  const directory = new ethers.Contract(configuration.directoryAddress, V2_DIRECTORY_ABI, provider);
  const mode = Number(registration.authorizationMode);
  const pipelineRole = mode === 2 ? 2 : mode === 1 ? 3 : 0;
  const authorizationDeviceAuthorizedAtRegistration = pipelineRole !== 0 && await directory.wasActiveWithRoleAt(emailClaimHash, registration.deviceAddress, registration.accountEpoch, registration.registeredAt, pipelineRole);
  const approvalDeviceAuthorizedAtRegistration = mode === 2
    ? await directory.wasActiveWithRoleAt(emailClaimHash, registration.approvalDeviceAddress, registration.accountEpoch, registration.registeredAt, 1)
    : null;
  const lifecycleAuthorization = await findV2DeviceLifecycle(
    directory,
    provider,
    emailClaimHash,
    registration.deviceAddress,
    undefined,
  );
  const verified = Boolean(authorizationDeviceAuthorizedAtRegistration && (mode !== 2 || approvalDeviceAuthorizedAtRegistration));
  return {
    configured: true,
    checked: true,
    verified,
    chainId: configuration.chainId.toString(),
    registryAddress: configuration.registryAddress,
    directoryAddress: configuration.directoryAddress,
    sourceFingerprintCommitment,
    emailClaimHash,
    registryKey: verified ? registryKey : "",
    registration: {
      registeredAt: registration.registeredAt.toString(),
      accountEpoch: registration.accountEpoch.toString(),
      authorizationMode: mode === 2 ? "account-approved" : mode === 1 ? "delegated" : "unknown",
      authorizationDeviceAddress: registration.deviceAddress,
      authorizationDeviceRole: mode === 2 ? "pipeline" : mode === 1 ? "delegated" : "unknown",
      ...(mode === 2 ? { approvalDeviceAddress: registration.approvalDeviceAddress } : {}),
      ...lifecycleAuthorization,
      authorizationDeviceAuthorizedAtRegistration: Boolean(authorizationDeviceAuthorizedAtRegistration),
      ...(mode === 2 ? { approvalDeviceAuthorizedAtRegistration: Boolean(approvalDeviceAuthorizedAtRegistration) } : {}),
    },
  };
}

export async function verifyFile(path, { email = "", url, verbose = false, ...v2Options } = {}) {
  const { exactByteFingerprint, ...fingerprint } = await fingerprintFile(path, { includeExactByteFingerprint: true });
  const options = { email, url, verbose, v2Options };
  const result = await verifyFingerprint(fingerprint, options);
  if (result.verified || !exactByteFingerprint || (result.status !== 200 && !result.v2?.checked)) return result;
  const exact = await verifyFingerprint({
    ...fingerprint,
    documentFingerprint: exactByteFingerprint,
    includedEntries: [],
    hashScope: EXACT_FILE_HASH_SCOPE,
  }, options);
  return exact.verified ? exact : result;
}

async function verifyFingerprint(fingerprint, { email, url, verbose, v2Options }) {
  const requestUrl = verificationUrl(url);
  const v2Configuration = configuredV2(v2Options);
  let legacy;
  let legacyError = "";
  try {
    const { response, body } = await fetchJson(requestUrl, {
      hash: fingerprint.documentFingerprint,
      ...(email.trim() ? { email: email.trim() } : {}),
    });
    if (!response.ok) throw new Error(body?.error || `Verification service returned HTTP ${response.status}.`);
    const { registryKey: responseRegistryKey, verification } = normalizedVerificationResult(body);
    legacy = { endpoint: requestUrl.origin + requestUrl.pathname, verification, verified: Boolean(body?.ok), registryKey: Boolean(body?.ok) ? String(responseRegistryKey || "") : "", status: response.status };
  } catch (error) {
    legacyError = error.message;
    if (!v2Configuration) throw error;
  }
  let v2 = { configured: false, checked: false, verified: false };
  if (v2Configuration && email.trim()) {
    try {
      v2 = await verifyV2Fingerprint(fingerprint, email, v2Configuration, v2Options.v2Provider);
    } catch (error) {
      v2 = { configured: true, checked: false, verified: false, error: error.message };
    }
  } else if (v2Configuration) {
    v2 = { configured: true, checked: false, verified: false, error: "An email address is required to derive and check the V2 account claim." };
  }
  const verified = Boolean(legacy?.verified || v2.verified);
  const registryKey = legacy?.registryKey || v2.registryKey || "";
  if (v2.verified) {
    const legacyDiagnostic = {
      ...(legacy ? {
        endpoint: legacy.endpoint,
        verification: legacy.verification,
        verified: legacy.verified,
        registryKey: legacy.registryKey,
        status: legacy.status,
      } : {}),
      ...(legacyError ? { error: legacyError } : {}),
    };
    return {
      protocol: "v2",
      fingerprint,
      verified: true,
      registryKey: v2.registryKey,
      chainId: v2.chainId,
      registryAddress: v2.registryAddress,
      directoryAddress: v2.directoryAddress,
      sourceFingerprintCommitment: v2.sourceFingerprintCommitment,
      emailClaimHash: v2.emailClaimHash,
      registration: v2.registration,
      ...(verbose && Object.keys(legacyDiagnostic).length ? { legacy: legacyDiagnostic } : {}),
    };
  }
  return {
    endpoint: legacy?.endpoint || requestUrl.origin + requestUrl.pathname,
    fingerprint,
    verification: legacy?.verification || {},
    verified,
    registryKey,
    status: legacy?.status || 0,
    ...(legacyError ? { legacyError } : {}),
    v2,
  };
}

export async function doctor({ url } = {}) {
  const requestUrl = verificationUrl(url);
  const { response, body } = await fetchJson(requestUrl, { hash: "0".repeat(128) });
  if (!response.ok) {
    throw new Error(body?.error || `Verification service returned HTTP ${response.status}.`);
  }
  return {
    endpoint: requestUrl.origin + requestUrl.pathname,
    reachable: true,
    status: response.status,
    network: body?.network || "",
    contractAddress: body?.currentRegistryAddress || body?.contractAddress || "",
  };
}
