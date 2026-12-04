import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ethers } from "ethers";

export const DEVICE_FILE_VERSION = 1;
export const DeviceRole = Object.freeze({ NONE: 0, APPROVAL: 1, PIPELINE: 2, DELEGATED: 3 });

export function deviceRoleName(role) {
  return ({ [DeviceRole.APPROVAL]: "Approval", [DeviceRole.PIPELINE]: "Pipeline", [DeviceRole.DELEGATED]: "Delegated" })[Number(role)] || "Unassigned";
}

function inactiveRoleMessage({ address, expectedRole, directoryAddress, emailClaimHash }) {
  const roleName = deviceRoleName(expectedRole);
  const article = /^[aeiou]/i.test(roleName) ? "an" : "a";
  return `Device ${address} is not active as ${article} ${roleName} device for this account on directory ${directoryAddress} (email claim ${emailClaimHash}). Run 'digitalownership device status --account --device-file <key-file>' for the local key, confirm the account and V2 directory settings, then enrol, recover, or add a replacement Approval device before creating a new request.`;
}

export const initialEnrollmentTypes = {
  InitialKeyEnrollment: [
    { name: "emailClaimHash", type: "bytes32" },
    { name: "deviceAddress", type: "address" },
    { name: "expiresAt", type: "uint64" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
};

export const registrationTypes = {
  Registration: [
    { name: "sourceFingerprintCommitment", type: "bytes32" },
    { name: "emailClaimHash", type: "bytes32" },
    { name: "deviceAddress", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
};

export const accountApprovalTypes = {
  AccountApproval: [
    { name: "sourceFingerprintCommitment", type: "bytes32" },
    { name: "emailClaimHash", type: "bytes32" },
    { name: "pipelineDevice", type: "address" },
    { name: "pipelineNonce", type: "uint256" },
    { name: "deadline", type: "uint64" },
  ],
};

export const keyAdditionTypes = {
  KeyAddition: [
    { name: "emailClaimHash", type: "bytes32" }, { name: "authorizingDevice", type: "address" },
    { name: "newDevice", type: "address" }, { name: "newDeviceExpiresAt", type: "uint64" },
    { name: "role", type: "uint8" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint64" },
  ],
};
export const newKeyPossessionTypes = { NewKeyPossession: keyAdditionTypes.KeyAddition };
export const keyRevocationTypes = {
  KeyRevocation: [
    { name: "emailClaimHash", type: "bytes32" }, { name: "authorizingDevice", type: "address" },
    { name: "deviceToRevoke", type: "address" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint64" },
  ],
};

export const directoryReadAbi = [
  "function isActive(bytes32 emailClaimHash, address deviceAddress) view returns (bool)",
  "function isActiveWithRole(bytes32 emailClaimHash, address deviceAddress, uint8 expectedRole) view returns (bool)",
  "function nextNonce(bytes32 emailClaimHash) view returns (uint256)",
  "function accountEpoch(bytes32 emailClaimHash) view returns (uint32)",
];

const registryReadAbi = [
  "function accountKeyDirectory() view returns (address)",
  "function nextNonce(address deviceAddress) view returns (uint256)",
  "function registryKey(bytes32 sourceFingerprintCommitment, bytes32 emailClaimHash) view returns (bytes32)",
  "function isRegistered(bytes32 registryKey) view returns (bool)",
];

function normalizedEmail(email) {
  const value = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error("The connected account does not have a valid email address.");
  return value;
}

function normalizedAddress(value, label) {
  if (!ethers.isAddress(value)) throw new Error(`${label} must be an Ethereum address.`);
  return ethers.getAddress(value);
}

function positiveInteger(value, label) {
  const result = BigInt(value);
  if (result <= 0n) throw new Error(`${label} must be a positive integer.`);
  return result;
}

export function defaultDeviceFile() {
  return path.join(os.homedir(), ".digitalownership", "device-v2.json");
}

export function deriveEmailClaimHash(email) {
  return ethers.keccak256(ethers.toUtf8Bytes(`digitalownership-email-v2:email:${normalizedEmail(email)}`));
}

export function directoryDomain({ chainId, directoryAddress }) {
  return {
    name: "DigitalOwnershipAccountKeyDirectory",
    version: "2",
    chainId: positiveInteger(chainId, "chainId"),
    verifyingContract: normalizedAddress(directoryAddress, "directory address"),
  };
}

export function registryDomain({ chainId, registryAddress }) {
  return {
    name: "DigitalOwnershipRegistry",
    version: "2",
    chainId: positiveInteger(chainId, "chainId"),
    verifyingContract: normalizedAddress(registryAddress, "registry address"),
  };
}

export function sourceFingerprintCommitment(documentFingerprint) {
  const normalized = String(documentFingerprint || "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(normalized)) throw new Error("A V2 registration requires a lowercase 128-character SHA-512 fingerprint.");
  return ethers.keccak256(ethers.toUtf8Bytes(normalized));
}

function requiredPassphrase(value = process.env.DIGITALOWNERSHIP_DEVICE_PASSPHRASE) {
  if (typeof value !== "string" || value.length < 12) {
    throw new Error("Set DIGITALOWNERSHIP_DEVICE_PASSPHRASE to a unique passphrase of at least 12 characters. It encrypts the local V2 device key and is never sent to DigitalOwnership.");
  }
  return value;
}

export async function createDeviceKey({ deviceFile = defaultDeviceFile(), passphrase } = {}) {
  const outputPath = path.resolve(deviceFile);
  const wallet = ethers.Wallet.createRandom();
  const encrypted = await wallet.encrypt(requiredPassphrase(passphrase));
  await mkdir(path.dirname(outputPath), { recursive: true, mode: 0o700 });
  await writeFile(outputPath, `${JSON.stringify({ version: DEVICE_FILE_VERSION, kind: "digitalownership-device-key-v2", address: wallet.address, encryptedKey: JSON.parse(encrypted), createdAt: new Date().toISOString() }, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
  await chmod(outputPath, 0o600);
  return { deviceFile: outputPath, address: wallet.address };
}

export async function loadDeviceKey({ deviceFile = defaultDeviceFile(), passphrase } = {}) {
  const inputPath = path.resolve(deviceFile);
  let stored;
  try {
    stored = JSON.parse(await readFile(inputPath, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read the V2 device key file: ${error.message}`);
  }
  if (stored?.version !== DEVICE_FILE_VERSION || stored?.kind !== "digitalownership-device-key-v2" || !stored?.encryptedKey) {
    throw new Error("The V2 device key file has an unrecognised format.");
  }
  let wallet;
  try {
    wallet = await ethers.Wallet.fromEncryptedJson(JSON.stringify(stored.encryptedKey), requiredPassphrase(passphrase));
  } catch {
    throw new Error("Could not decrypt the V2 device key. Check DIGITALOWNERSHIP_DEVICE_PASSPHRASE.");
  }
  if (stored.address && ethers.getAddress(stored.address) !== wallet.address) throw new Error("The V2 device key file address does not match its encrypted key.");
  return { deviceFile: inputPath, wallet };
}

export async function createInitialEnrollment({ email, directoryAddress, chainId, deviceFile, passphrase, expiresAt = 0, lifetimeSeconds = 600, label = "DigitalOwnership CLI" } = {}) {
  const { wallet, deviceFile: keyPath } = await loadDeviceKey({ deviceFile, passphrase });
  const now = Math.floor(Date.now() / 1000);
  const deadline = now + Number(lifetimeSeconds);
  if (!Number.isSafeInteger(deadline) || deadline <= now) throw new Error("Enrollment lifetime must be a positive number of seconds.");
  const request = {
    emailClaimHash: deriveEmailClaimHash(email),
    deviceAddress: wallet.address,
    expiresAt: String(BigInt(expiresAt)),
    nonce: "0",
    deadline: String(BigInt(deadline)),
  };
  const signature = await wallet.signTypedData(directoryDomain({ chainId, directoryAddress }), initialEnrollmentTypes, request);
  return {
    request,
    deviceSignature: signature,
    device: { address: wallet.address, label: String(label || "DigitalOwnership CLI").trim().slice(0, 120), deviceFile: keyPath },
  };
}

export async function readDeviceStatus({ email, directoryAddress, chainId, rpcUrl, deviceFile, passphrase } = {}) {
  const endpoint = String(rpcUrl || "").trim();
  if (!endpoint) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL before checking V2 device status.");
  const { wallet, deviceFile: keyPath } = await loadDeviceKey({ deviceFile, passphrase });
  const provider = new ethers.JsonRpcProvider(endpoint, positiveInteger(chainId, "chainId"));
  const network = await provider.getNetwork();
  if (network.chainId !== positiveInteger(chainId, "chainId")) {
    throw new Error(`V2 RPC returned chain ${network.chainId}, expected ${chainId}.`);
  }
  const emailClaimHash = deriveEmailClaimHash(email);
  const directory = new ethers.Contract(normalizedAddress(directoryAddress, "directory address"), directoryReadAbi, provider);
  const [active, epoch, approval, pipeline, delegated] = await Promise.all([
    directory.isActive(emailClaimHash, wallet.address),
    directory.accountEpoch(emailClaimHash),
    directory.isActiveWithRole(emailClaimHash, wallet.address, DeviceRole.APPROVAL),
    directory.isActiveWithRole(emailClaimHash, wallet.address, DeviceRole.PIPELINE),
    directory.isActiveWithRole(emailClaimHash, wallet.address, DeviceRole.DELEGATED),
  ]);
  return {
    deviceFile: keyPath,
    deviceAddress: wallet.address,
    emailClaimHash,
    accountEpoch: String(epoch),
    active: Boolean(active),
    role: approval ? DeviceRole.APPROVAL : pipeline ? DeviceRole.PIPELINE : delegated ? DeviceRole.DELEGATED : DeviceRole.NONE,
    roleName: deviceRoleName(approval ? DeviceRole.APPROVAL : pipeline ? DeviceRole.PIPELINE : delegated ? DeviceRole.DELEGATED : DeviceRole.NONE),
    statusExplanation: active
      ? `Active ${deviceRoleName(approval ? DeviceRole.APPROVAL : pipeline ? DeviceRole.PIPELINE : delegated ? DeviceRole.DELEGATED : DeviceRole.NONE)} device for this account on the configured V2 directory.`
      : "Inactive on the configured V2 directory. This key cannot approve, add, revoke, or register until an active role is enrolled or added for this account.",
  };
}

export async function createRegistrationIntent({ documentFingerprint, email, registryAddress, directoryAddress, chainId, rpcUrl, deviceFile, passphrase, lifetimeSeconds = 600, requiredRole = DeviceRole.PIPELINE } = {}) {
  const endpoint = String(rpcUrl || "").trim();
  if (!endpoint) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL before preparing a V2 registration.");
  const duration = Number(lifetimeSeconds);
  if (!Number.isSafeInteger(duration) || duration <= 0 || duration > 604800) throw new Error("V2 registration lifetime must be between 1 and 604800 seconds.");
  const { wallet, deviceFile: keyPath } = await loadDeviceKey({ deviceFile, passphrase });
  const provider = new ethers.JsonRpcProvider(endpoint, positiveInteger(chainId, "chainId"));
  const network = await provider.getNetwork();
  if (network.chainId !== positiveInteger(chainId, "chainId")) throw new Error(`V2 RPC returned chain ${network.chainId}, expected ${chainId}.`);

  const normalizedRegistry = normalizedAddress(registryAddress, "registry address");
  const normalizedDirectory = normalizedAddress(directoryAddress, "directory address");
  const registry = new ethers.Contract(normalizedRegistry, registryReadAbi, provider);
  const configuredDirectory = ethers.getAddress(await registry.accountKeyDirectory());
  if (configuredDirectory !== normalizedDirectory) throw new Error("The V2 registry points to a different account-key directory than DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS.");

  const emailClaimHash = deriveEmailClaimHash(email);
  const commitment = sourceFingerprintCommitment(documentFingerprint);
  const directory = new ethers.Contract(normalizedDirectory, directoryReadAbi, provider);
  const [active, nonce, registryKey] = await Promise.all([
    directory.isActiveWithRole(emailClaimHash, wallet.address, requiredRole),
    registry.nextNonce(wallet.address),
    registry.registryKey(commitment, emailClaimHash),
  ]);
  if (!active) throw new Error(inactiveRoleMessage({ address: wallet.address, expectedRole: requiredRole, directoryAddress: normalizedDirectory, emailClaimHash }));
  if (await registry.isRegistered(registryKey)) throw new Error("This file is already registered for the connected V2 account.");

  const now = Math.floor(Date.now() / 1000);
  const request = {
    sourceFingerprintCommitment: commitment,
    emailClaimHash,
    deviceAddress: wallet.address,
    nonce: String(nonce),
    deadline: String(now + duration),
  };
  const deviceSignature = await wallet.signTypedData(registryDomain({ chainId, registryAddress: normalizedRegistry }), registrationTypes, request);
  return {
    deviceFile: keyPath,
    deviceAddress: wallet.address,
    emailClaimHash,
    registryKey,
    request,
    deviceSignature,
  };
}

/**
 * Signs exactly the data a V2 registry checks for an approval-required pipeline registration.
 * The source file never leaves the reviewing device: the caller should review it separately
 * and compare its calculated fingerprint before requesting this signature.
 */
export async function createAccountApproval({ request, email, registryAddress, directoryAddress, chainId, rpcUrl, deviceFile, passphrase } = {}) {
  if (!request || typeof request !== "object") throw new Error("A signed V2 registration request is required.");
  const endpoint = String(rpcUrl || "").trim();
  if (!endpoint) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL before approving a V2 registration.");
  const { wallet, deviceFile: keyPath } = await loadDeviceKey({ deviceFile, passphrase });
  const provider = new ethers.JsonRpcProvider(endpoint, positiveInteger(chainId, "chainId"));
  const network = await provider.getNetwork();
  if (network.chainId !== positiveInteger(chainId, "chainId")) throw new Error(`V2 RPC returned chain ${network.chainId}, expected ${chainId}.`);
  const normalizedRegistry = normalizedAddress(registryAddress, "registry address");
  const normalizedDirectory = normalizedAddress(directoryAddress, "directory address");
  const emailClaimHash = deriveEmailClaimHash(email);
  const canonicalRequest = {
    sourceFingerprintCommitment: String(request.sourceFingerprintCommitment || "").toLowerCase(),
    emailClaimHash: String(request.emailClaimHash || "").toLowerCase(),
    deviceAddress: normalizedAddress(request.deviceAddress, "pipeline device address"),
    nonce: String(BigInt(request.nonce)),
    deadline: String(BigInt(request.deadline)),
  };
  if (!/^0x[0-9a-f]{64}$/.test(canonicalRequest.sourceFingerprintCommitment) || canonicalRequest.emailClaimHash !== emailClaimHash.toLowerCase()) {
    throw new Error("The registration request does not match the connected account or has an invalid fingerprint commitment.");
  }
  if (BigInt(canonicalRequest.deadline) <= BigInt(Math.floor(Date.now() / 1000))) throw new Error("The pipeline registration request has expired. Ask the pipeline to create a new request.");
  const directory = new ethers.Contract(normalizedDirectory, directoryReadAbi, provider);
  if (!await directory.isActiveWithRole(emailClaimHash, wallet.address, DeviceRole.APPROVAL)) {
    throw new Error(inactiveRoleMessage({ address: wallet.address, expectedRole: DeviceRole.APPROVAL, directoryAddress: normalizedDirectory, emailClaimHash }));
  }
  if (wallet.address === canonicalRequest.deviceAddress) throw new Error("A pipeline device cannot approve its own registration.");
  const signature = await wallet.signTypedData(registryDomain({ chainId, registryAddress: normalizedRegistry }), accountApprovalTypes, {
    sourceFingerprintCommitment: canonicalRequest.sourceFingerprintCommitment,
    emailClaimHash,
    pipelineDevice: canonicalRequest.deviceAddress,
    pipelineNonce: canonicalRequest.nonce,
    deadline: canonicalRequest.deadline,
  });
  return { deviceFile: keyPath, approvalDeviceAddress: wallet.address, request: canonicalRequest, approvalSignature: signature };
}

function roleFromName(value) {
  const role = String(value || "").trim().toLowerCase();
  const resolved = { approval: DeviceRole.APPROVAL, pipeline: DeviceRole.PIPELINE, delegated: DeviceRole.DELEGATED }[role];
  if (!resolved) throw new Error("Device role must be approval, pipeline, or delegated.");
  return resolved;
}

export async function createDeviceAdditionIntent({ email, directoryAddress, chainId, rpcUrl, deviceFile, passphrase, approvalDeviceAddress, role, lifetimeSeconds = 600 } = {}) {
  const endpoint = String(rpcUrl || "").trim();
  if (!endpoint) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL before preparing a V2 device addition.");
  const duration = Number(lifetimeSeconds);
  if (!Number.isSafeInteger(duration) || duration <= 0 || duration > 86400) throw new Error("V2 device-addition lifetime must be between 1 and 86400 seconds.");
  const { wallet, deviceFile: keyPath } = await loadDeviceKey({ deviceFile, passphrase });
  const provider = new ethers.JsonRpcProvider(endpoint, positiveInteger(chainId, "chainId"));
  const network = await provider.getNetwork();
  if (network.chainId !== positiveInteger(chainId, "chainId")) throw new Error(`V2 RPC returned chain ${network.chainId}, expected ${chainId}.`);
  const approvalAddress = normalizedAddress(approvalDeviceAddress, "approval device address");
  if (approvalAddress === wallet.address) throw new Error("The prospective device must differ from the approval device.");
  const now = Math.floor(Date.now() / 1000);
  const normalizedDirectory = normalizedAddress(directoryAddress, "directory address");
  const directory = new ethers.Contract(normalizedDirectory, directoryReadAbi, provider);
  const claim = deriveEmailClaimHash(email);
  if (!await directory.isActiveWithRole(claim, approvalAddress, DeviceRole.APPROVAL)) {
    throw new Error(inactiveRoleMessage({ address: approvalAddress, expectedRole: DeviceRole.APPROVAL, directoryAddress: normalizedDirectory, emailClaimHash: claim }));
  }
  if (await directory.isActive(claim, wallet.address)) {
    throw new Error(`Device ${wallet.address} is already active for this account. Do not prepare another addition or attempt to change its role; create a new device key when a replacement role is needed.`);
  }
  const request = {
    emailClaimHash: claim, authorizingDevice: approvalAddress, newDevice: wallet.address,
    newDeviceExpiresAt: "0", role: roleFromName(role), nonce: String(await directory.nextNonce(deriveEmailClaimHash(email))), deadline: String(now + duration),
  };
  const signature = await wallet.signTypedData(directoryDomain({ chainId, directoryAddress }), newKeyPossessionTypes, request);
  return { deviceFile: keyPath, request, newDevicePossessionSignature: signature, requestedRole: String(role).toLowerCase() };
}

export async function createDeviceAdditionApproval({ prepared, email, directoryAddress, chainId, rpcUrl, deviceFile, passphrase } = {}) {
  if (!prepared?.request || !prepared?.newDevicePossessionSignature) throw new Error("A prepared V2 device-addition JSON document is required.");
  const endpoint = String(rpcUrl || "").trim();
  if (!endpoint) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL before approving a V2 device addition.");
  const { wallet, deviceFile: keyPath } = await loadDeviceKey({ deviceFile, passphrase });
  const provider = new ethers.JsonRpcProvider(endpoint, positiveInteger(chainId, "chainId"));
  const request = { ...prepared.request, role: Number(prepared.request.role), nonce: String(BigInt(prepared.request.nonce)), deadline: String(BigInt(prepared.request.deadline)), newDeviceExpiresAt: String(BigInt(prepared.request.newDeviceExpiresAt)) };
  if (normalizedAddress(request.authorizingDevice, "authorizing device address") !== wallet.address || String(request.emailClaimHash).toLowerCase() !== deriveEmailClaimHash(email).toLowerCase()) throw new Error("The device-addition request is not for this approval device and account.");
  if (ethers.getAddress(ethers.verifyTypedData(directoryDomain({ chainId, directoryAddress }), newKeyPossessionTypes, request, prepared.newDevicePossessionSignature)) !== normalizedAddress(request.newDevice, "new device address")) throw new Error("The prospective device signature does not match its request.");
  const directory = new ethers.Contract(normalizedAddress(directoryAddress, "directory address"), directoryReadAbi, provider);
  if (!await directory.isActiveWithRole(request.emailClaimHash, wallet.address, DeviceRole.APPROVAL)) throw new Error(inactiveRoleMessage({ address: wallet.address, expectedRole: DeviceRole.APPROVAL, directoryAddress: normalizedAddress(directoryAddress, "directory address"), emailClaimHash: request.emailClaimHash }));
  if (await directory.isActive(request.emailClaimHash, normalizedAddress(request.newDevice, "new device address"))) {
    throw new Error(`Device ${normalizedAddress(request.newDevice, "new device address")} is already active for this account. Do not authorize another addition or attempt to change its role; create a new device key when a replacement role is needed.`);
  }
  const signature = await wallet.signTypedData(directoryDomain({ chainId, directoryAddress }), keyAdditionTypes, request);
  return { deviceFile: keyPath, request, newDevicePossessionSignature: prepared.newDevicePossessionSignature, authorizingDeviceSignature: signature };
}

export async function createDeviceRevocation({ email, directoryAddress, chainId, rpcUrl, deviceFile, passphrase, deviceToRevoke, lifetimeSeconds = 600 } = {}) {
  const endpoint = String(rpcUrl || "").trim();
  if (!endpoint) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL before preparing a V2 device revocation.");
  const duration = Number(lifetimeSeconds);
  if (!Number.isSafeInteger(duration) || duration <= 0 || duration > 86400) throw new Error("V2 device-revocation lifetime must be between 1 and 86400 seconds.");
  const { wallet, deviceFile: keyPath } = await loadDeviceKey({ deviceFile, passphrase });
  const provider = new ethers.JsonRpcProvider(endpoint, positiveInteger(chainId, "chainId"));
  const claim = deriveEmailClaimHash(email);
  const directory = new ethers.Contract(normalizedAddress(directoryAddress, "directory address"), directoryReadAbi, provider);
  if (!await directory.isActiveWithRole(claim, wallet.address, DeviceRole.APPROVAL)) throw new Error(inactiveRoleMessage({ address: wallet.address, expectedRole: DeviceRole.APPROVAL, directoryAddress: normalizedAddress(directoryAddress, "directory address"), emailClaimHash: claim }));
  const now = Math.floor(Date.now() / 1000);
  const request = { emailClaimHash: claim, authorizingDevice: wallet.address, deviceToRevoke: normalizedAddress(deviceToRevoke, "device address"), nonce: String(await directory.nextNonce(claim)), deadline: String(now + duration) };
  return { deviceFile: keyPath, request, authorizingDeviceSignature: await wallet.signTypedData(directoryDomain({ chainId, directoryAddress }), keyRevocationTypes, request) };
}

export function encodeEnrollmentReview(value) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export function decodeEnrollmentReview(value) {
  try {
    return JSON.parse(Buffer.from(String(value || ""), "base64url").toString("utf8"));
  } catch {
    throw new Error("The V2 enrolment review payload is invalid.");
  }
}

export function newEnrollmentRequestId() {
  return randomBytes(16).toString("hex");
}
