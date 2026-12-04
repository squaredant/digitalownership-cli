import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { strToU8, zipSync } from "fflate";
import { EXACT_FILE_HASH_SCOPE, PDF_HASH_SCOPE } from "./fingerprint.js";

const verifier = fileURLToPath(new URL("./time-capsule-verifier.cjs", import.meta.url));
const jsonBytes = (value) => strToU8(JSON.stringify(value, null, 2) + "\n");
const publicNetworks = {
  "42161": { name: "Arbitrum One", rpc: "https://arb1.arbitrum.io/rpc", site: "https://digitalownership.squaredant.com" },
  "421614": { name: "Arbitrum Sepolia", rpc: "https://sepolia-rollup.arbitrum.io/rpc", site: "https://stagingdigitalownership.squaredant.com" },
};
const shellQuote = (value) => "'" + String(value).replaceAll("'", "'\"'\"'") + "'";
const tableValue = (value) => String(value ?? "Unavailable")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll("|", "&#124;").replace(/\r|\n/g, " ");

export async function createTimeCapsule(source, options) {
  if (!source || !options.receipt || !options.out) {
    throw new Error("Usage: digitalownership v2 create-time-capsule <file> --receipt <receipt.json> --out <capsule.zip> [--rpc-url <url>]");
  }
  const rpc = options["rpc-url"] || process.env.DIGITALOWNERSHIP_V2_RPC_URL;
  if (!rpc) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL or provide --rpc-url.");
  const [file, receiptBytes, script] = await Promise.all([
    readFile(source), readFile(options.receipt), readFile(verifier),
  ]);
  const receipt = JSON.parse(receiptBytes.toString("utf8"));
  const hash = createHash("sha512").update(file).digest("hex");
  if (![EXACT_FILE_HASH_SCOPE, PDF_HASH_SCOPE].includes(receipt.hashScope)) {
    throw new Error("Time capsules require an exact-byte receipt. Use an exact-file or PDF-file receipt.");
  }
  if (receipt.documentHash?.toLowerCase() !== hash) {
    throw new Error("The supplied file does not match the receipt’s whole-file SHA-512.");
  }
  const config = {
    fileName: path.basename(source),
    registry: receipt.registryAddress || receipt.contract,
    directory: receipt.directoryAddress || process.env.DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS,
    "source-hash": hash,
    email: receipt.accountEmail,
    "transaction-hash": receipt.transactionHash,
    chainId: receipt.chainId,
    registryKey: receipt.registryKey,
  };
  if (Object.values(config).some((value) => !value)) {
    throw new Error("The receipt must identify the account, chain, Registry, registry key and transaction. For receipts without a Directory, set DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS.");
  }
  if (/[\\/\u0000-\u001f]/.test(config.fileName) || config.fileName === "." || config.fileName === "..") {
    throw new Error("Rename the source file before packaging it.");
  }
  const args = ["registry", "directory", "source-hash", "email", "transaction-hash"].flatMap((key) => [`--${key}`, String(config[key])]);
  let verification;
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [verifier, ...args], {
      env: { ...process.env, DIGITALOWNERSHIP_CAPSULE_RPC: rpc },
      timeout: 60_000,
    });
    verification = JSON.parse(stdout);
  } catch (error) {
    const detail = error.stderr?.trim().replaceAll(rpc, "[configured RPC]");
    throw new Error(detail?.startsWith("Verification failed:") ? detail : "Direct-RPC verification failed. Check the RPC endpoint and receipt.");
  }
  if (BigInt(verification.chainId) !== BigInt(config.chainId) ||
      verification.registryKey.toLowerCase() !== config.registryKey.toLowerCase()) {
    throw new Error("The verified chain or registry key does not match the receipt.");
  }
  const { registration } = verification;
  const receiptClaims = [
    ["authorization mode", receipt.authorizationMode, registration.authorizationMode],
    ["signing device", receipt.authorizationDeviceAddress, registration.authorizationDeviceAddress],
    ["Approval device", receipt.approvalDeviceAddress, registration.approvalDeviceAddress],
    ["account epoch", receipt.accountEpoch, registration.accountEpoch],
    ["registration time", receipt.registeredAt, registration.registeredAt],
  ];
  for (const [field, expected, observed] of receiptClaims) {
    if (expected && String(expected).toLowerCase() !== String(observed).toLowerCase()) {
      throw new Error(`The receipt’s ${field} does not match the on-chain registration.`);
    }
  }
  const network = publicNetworks[verification.chainId];
  const bundledFile = `registered/${config.fileName}`;
  const summary = [
    ["Registered file", bundledFile],
    ["SHA-512", hash],
    ["Hash scope", receipt.hashScope],
    ["Network", `${network?.name || "Custom network"} (chain ${verification.chainId})`],
    ["Registry", verification.registryAddress],
    ["Directory", verification.directoryAddress],
    ["Registry key", verification.registryKey],
    ["Registration transaction", config["transaction-hash"]],
    ["Registered at (UTC)", registration.registeredAtIso],
    ["Account epoch", registration.accountEpoch],
    ["Authorization mode", registration.authorizationMode],
    ["Registration signer", registration.authorizationDeviceAddress],
    ["Per-file Approval signer", registration.approvalDeviceAddress || "None for Delegated registration"],
    ["Registration email", config.email],
  ];
  if (receipt.deviceLifecycleApprovalDeviceAddress) {
    summary.push(["Device added by Approval (receipt)", receipt.deviceLifecycleApprovalDeviceAddress]);
  }
  if (receipt.deviceLifecycleTransactionHash) {
    summary.push(["Device lifecycle transaction (receipt)", receipt.deviceLifecycleTransactionHash]);
  }
  const rpcAssignment = network
    ? `"${'${'}DIGITALOWNERSHIP_V2_RPC_URL:-${network.rpc}}"`
    : '"${DIGITALOWNERSHIP_V2_RPC_URL:?Set an RPC URL for this chain}"';
  const cliCommand = [
    `DIGITALOWNERSHIP_V2_CHAIN_ID=${shellQuote(verification.chainId)}`,
    `DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS=${shellQuote(verification.directoryAddress)}`,
    `DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS=${shellQuote(verification.registryAddress)}`,
    `DIGITALOWNERSHIP_V2_RPC_URL=${rpcAssignment}`,
    `digitalownership verify ${shellQuote(bundledFile)} --email ${shellQuote(config.email)}${network ? ` --verification-url ${shellQuote(network.site + "/api/verify/hash")}` : ""}`,
  ].join(" \\\n  ");
  const directCommand = network
    ? "node digitalownership-verify-onchain.js --capsule"
    : `node digitalownership-verify-onchain.js --capsule ${rpcAssignment}`;
  const commandFence = (command) => {
    const length = Math.max(3, ...Array.from(command.matchAll(/`+/g), (match) => match[0].length + 1));
    const fence = "`".repeat(length);
    return `${fence}sh\n${command}\n${fence}`;
  };
  const readme = `# DigitalOwnership time capsule

Keep this bundle private if its file or account email is sensitive.
The registered bytes are under \`registered/\`. The receipt identifies the
account, chain, registry key, and transaction. The saved RPC result records
what was checked when this bundle was created.

## Evidence summary

| Item | Value |
| --- | --- |
${summary.map(([label, value]) => `| ${label} | <code>${tableValue(value)}</code> |`).join("\n")}

## 1. Verify online

${network ? `Open [DigitalOwnership Verify](${network.site}/verify).` : "Open the DigitalOwnership verifier configured for this chain."}
Select the registered file and enter the registration email shown above.
Check that the registry key matches the evidence summary.

## 2. Verify with the CLI

With DigitalOwnership CLI installed, run this from the extracted folder
in a POSIX shell such as bash or zsh.

${commandFence(cliCommand)}

## 3. Verify directly on-chain

Run this from the extracted folder with Node.js and npm installed.

${commandFence("npm install --no-save ethers@6\n" + directCommand)}

The verifier hashes the bundled file and checks the registry key, transaction,
and historical device authorization against the chain. Compare the result
with the evidence summary and \`onchain-verification.json\`.
${network ? "The capsule includes a public RPC for this network. Set DIGITALOWNERSHIP_V2_RPC_URL to use a different endpoint." : "Set DIGITALOWNERSHIP_V2_RPC_URL to a reachable RPC for this chain before running either command."}
`;
  const archive = zipSync({
    [`registered/${config.fileName}`]: file,
    "registration-receipt.json": receiptBytes,
    "verification-input.json": jsonBytes({ ...config, ...(network ? { "rpc-url": network.rpc } : {}) }),
    "onchain-verification.json": jsonBytes(verification),
    "digitalownership-verify-onchain.js": script,
    "package.json": jsonBytes({ private: true, type: "commonjs" }),
    "README.md": strToU8(readme),
  }, { level: 0 });
  const archivePath = path.resolve(options.out);
  await writeFile(archivePath, archive, { flag: "wx", mode: 0o600 });
  return { action: "created-time-capsule", archivePath, registryKey: verification.registryKey };
}
