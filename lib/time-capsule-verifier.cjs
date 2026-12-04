#!/usr/bin/env node
/*
 * Direct-RPC verification for DigitalOwnership V2 public evidence.
 *
 * The script never sends a source file or private key. It derives the V2
 * fingerprint commitment and email claim locally, then reads the V2 registry
 * and key directory from an RPC endpoint selected by the verifier.
 */
const { ethers } = require("ethers");
const fs = require("node:fs");
const path = require("node:path");

const EMAIL_CLAIM_SCOPE = "digitalownership-email-v2:email:";
const REGISTRY_KEY_TYPEHASH = ethers.keccak256(ethers.toUtf8Bytes(
  "DigitalOwnershipRegistryV2.registrationKey(bytes32 sourceFingerprintCommitment,bytes32 emailClaimHash)",
));
const registryAbi = [
  "function getRegistration(bytes32 registryKey) view returns (bytes32 emailClaimHash,address deviceAddress,address approvalDeviceAddress,uint32 accountEpoch,uint64 registeredAt,uint8 authorizationMode,bool exists)",
];
const directoryAbi = [
  "function wasActiveWithRoleAt(bytes32 emailClaimHash,address deviceAddress,uint32 accountEpoch,uint64 timestamp,uint8 expectedRole) view returns (bool)",
];

function usage(exitCode = 0) {
  console[exitCode ? "error" : "log"](`
Usage:
  node digitalownership-verify-onchain.js \\
    --rpc-url <https://...> --registry <0x...> --directory <0x...> \\
    --source-hash <128-character-sha512> --email <account-email> \\
    [--transaction-hash <0x...>]

  node digitalownership-verify-onchain.js --capsule [rpc-url]

Example:
  npm install ethers
  node digitalownership-verify-onchain.js \\
    --rpc-url "https://sepolia-rollup.arbitrum.io/rpc" \\
    --registry 0xRegistryAddress --directory 0xDirectoryAddress \\
    --source-hash <128-character-sha512> --email owner@example.org

The result reports the public V2 registration, its authorization mode, and
whether its Pipeline, Delegated, and Approval addresses were authorized at the
recorded registration time. It does not send the source file, reveal a private
key, prove a person's identity, or establish legal ownership.`.trim());
  process.exit(exitCode);
}

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--help" || key === "-h") usage();
    if (!key.startsWith("--")) usage(1);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) usage(1);
    values[key.slice(2)] = value;
    index += 1;
  }
  return values;
}

function sourceHash(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(normalized)) throw new Error("--source-hash must be a 128-character SHA-512 hexadecimal fingerprint.");
  return normalized;
}

function email(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error("--email must be a valid account email address.");
  return normalized;
}

function timestamp(value) {
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) ? new Date(seconds * 1000).toISOString() : null;
}

function v2RegistryKey(fingerprint, accountEmail) {
  const sourceFingerprintCommitment = ethers.keccak256(ethers.toUtf8Bytes(fingerprint));
  const emailClaimHash = ethers.keccak256(ethers.toUtf8Bytes(`${EMAIL_CLAIM_SCOPE}${accountEmail}`));
  const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
    ["bytes32", "bytes32", "bytes32"],
    [REGISTRY_KEY_TYPEHASH, sourceFingerprintCommitment, emailClaimHash],
  );
  return { sourceFingerprintCommitment, emailClaimHash, registryKey: ethers.keccak256(encoded) };
}

async function main() {
  const args = process.argv[2] === "--capsule"
    ? JSON.parse(fs.readFileSync(path.join(__dirname, "verification-input.json"), "utf8"))
    : parseArgs(process.argv.slice(2));
  if (process.argv[2] === "--capsule") {
    args["rpc-url"] = process.argv[3] || process.env.DIGITALOWNERSHIP_V2_RPC_URL || args["rpc-url"];
    const digest = require("node:crypto").createHash("sha512").update(fs.readFileSync(path.join(__dirname, "registered", args.fileName))).digest("hex");
    if (digest !== args["source-hash"]) throw new Error("The bundled file does not match its registered SHA-512.");
  }
  args["rpc-url"] ||= process.env.DIGITALOWNERSHIP_CAPSULE_RPC;
  if (!args["rpc-url"] || !args.registry || !args.directory || !args["source-hash"] || !args.email) usage(1);

  const registryAddress = ethers.getAddress(args.registry);
  const directoryAddress = ethers.getAddress(args.directory);
  const fingerprint = sourceHash(args["source-hash"]);
  const accountEmail = email(args.email);
  const derived = v2RegistryKey(fingerprint, accountEmail);
  const provider = new ethers.JsonRpcProvider(args["rpc-url"]);
  const [network, registration] = await Promise.all([
    provider.getNetwork(),
    new ethers.Contract(registryAddress, registryAbi, provider).getRegistration(derived.registryKey),
  ]);
  const registry = new ethers.Contract(registryAddress, ["function accountKeyDirectory() view returns (address)"], provider);
  if (await registry.accountKeyDirectory() !== directoryAddress) throw new Error("The Registry points to a different Directory.");
  if (args.chainId && BigInt(args.chainId) !== network.chainId) throw new Error("The RPC network does not match the receipt.");
  if (args.registryKey && args.registryKey.toLowerCase() !== derived.registryKey.toLowerCase()) throw new Error("The derived registry key does not match the receipt.");
  if (!registration.exists) throw new Error("No V2 registration exists for this fingerprint and account email.");
  if (String(registration.emailClaimHash).toLowerCase() !== derived.emailClaimHash.toLowerCase()) {
    throw new Error("The registry record does not match the derived V2 email claim.");
  }

  const mode = Number(registration.authorizationMode);
  const registeredAt = registration.registeredAt.toString();
  const directory = new ethers.Contract(directoryAddress, directoryAbi, provider);
  const deviceRole = mode === 1 ? 3 : 2;
  const deviceAuthorizedAtRegistration = await directory.wasActiveWithRoleAt(
    derived.emailClaimHash, registration.deviceAddress, registration.accountEpoch, registration.registeredAt, deviceRole,
  );
  const approvalDeviceAuthorizedAtRegistration = mode === 2
    ? await directory.wasActiveWithRoleAt(derived.emailClaimHash, registration.approvalDeviceAddress, registration.accountEpoch, registration.registeredAt, 1)
    : null;

  const result = {
    ok: true,
    chainId: network.chainId.toString(),
    registryAddress,
    directoryAddress,
    sourceFingerprintCommitment: derived.sourceFingerprintCommitment,
    emailClaimHash: derived.emailClaimHash,
    registryKey: derived.registryKey,
    registration: {
      registeredAt,
      registeredAtIso: timestamp(registeredAt),
      accountEpoch: registration.accountEpoch.toString(),
      authorizationMode: mode === 2 ? "account-approved" : mode === 1 ? "delegated" : "unknown",
      authorizationDeviceAddress: registration.deviceAddress,
      authorizationDeviceRole: mode === 1 ? "delegated" : "pipeline",
      approvalDeviceAddress: mode === 2 ? registration.approvalDeviceAddress : null,
      authorizationDeviceAuthorizedAtRegistration: deviceAuthorizedAtRegistration,
      approvalDeviceAuthorizedAtRegistration,
    },
  };
  if (args["transaction-hash"]) {
    const receipt = await provider.getTransactionReceipt(args["transaction-hash"]);
    const events = new ethers.Interface(["event DocumentRegistered(bytes32 indexed registryKey,bytes32 indexed emailClaimHash,address indexed deviceAddress,address approvalDeviceAddress,uint32 accountEpoch,uint64 registeredAt,uint8 authorizationMode)"]);
    const matches = receipt?.logs.some((log) => {
      if (log.address.toLowerCase() !== registryAddress.toLowerCase()) return false;
      const event = events.parseLog(log);
      return event?.args.registryKey === derived.registryKey;
    });
    if (receipt?.status !== 1 || !matches) throw new Error("The transaction does not contain the expected confirmed Registry event.");
    result.transaction = receipt ? {
      hash: args["transaction-hash"],
      status: receipt.status === 1 ? "confirmed-success" : "confirmed-reverted",
      blockNumber: receipt.blockNumber,
    } : { hash: args["transaction-hash"], status: "not-found" };
  }
  if (!deviceAuthorizedAtRegistration || (mode !== 1 && mode !== 2) || (mode === 2 && !approvalDeviceAuthorizedAtRegistration)) {
    throw new Error("Historical device authorization could not be confirmed.");
  }
  provider.destroy();
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(`Verification failed: ${error.message || error}`);
  process.exitCode = 1;
});
