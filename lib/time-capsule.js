import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { strToU8, zipSync } from "fflate";
import { verifyRunAttestation } from "./provenance.js";
import { provenanceTimeline, timelineExplanation } from "./provenance-timeline.js";
import { EXACT_FILE_HASH_SCOPE, PDF_HASH_SCOPE } from "./fingerprint.js";

const verifier = fileURLToPath(new URL("./time-capsule-verifier.cjs", import.meta.url));
const receiptDictionary = "https://github.com/squaredant/digitalownership-cli/blob/main/docs/receipt-schema.md";
const jsonBytes = (value) => strToU8(JSON.stringify(value, null, 2) + "\n");
const publicNetworks = {
  "42161": { name: "Arbitrum One", rpc: "https://arb1.arbitrum.io/rpc", site: "https://digitalownership.squaredant.com" },
  "421614": { name: "Arbitrum Sepolia", rpc: "https://sepolia-rollup.arbitrum.io/rpc", site: "https://stagingdigitalownership.squaredant.com" },
};
const shellQuote = (value) => "'" + String(value).replaceAll("'", "'\"'\"'") + "'";
const tableValue = (value) => String(value ?? "Unavailable")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll("|", "&#124;").replace(/\r|\n/g, " ");

async function verifyCapsuleRegistration(fileName, hash, receipt, rpc) {
  const config = {
    fileName,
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
  return { config: { ...config, ...(network ? { "rpc-url": network.rpc } : {}) }, verification };
}

export async function createTimeCapsule(source, options) {
  if (!source || !options.receipt || !options.out) {
    throw new Error("Usage: digitalownership create-time-capsule <file> --receipt <receipt.json> --out <capsule.zip> [--rpc-url <url>]");
  }
  const rpc = options["rpc-url"] || process.env.DIGITALOWNERSHIP_V2_RPC_URL;
  if (options.provenanceReceipts?.length && !options["include-provenance"]) {
    throw new Error("Use --provenance-receipt with --include-provenance.");
  }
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
  const { config, verification } = await verifyCapsuleRegistration(path.basename(source), hash, receipt, rpc);
  if (options["include-provenance"]) {
    return createProvenanceCapsule(source, file, receiptBytes, script, { config, verification }, options, rpc);
  }
  const { registration } = verification;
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

See the [receipt and verification data dictionary](${receiptDictionary}) for the meaning of each field.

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

async function createProvenanceCapsule(source, attestationBytes, receiptBytes, script, primary, options, rpc) {
  const baseDir = path.resolve(options["base-dir"] || ".");
  const attestationPath = path.relative(baseDir, path.resolve(source));
  const attestation = JSON.parse(attestationBytes.toString("utf8"));
  const entries = Object.create(null);
  const snapshot = await mkdtemp(path.join(tmpdir(), "do-provenance-capsule-"));
  try {
    async function includeProjectFile(file) {
      const relative = path.relative(baseDir, path.resolve(baseDir, file));
      const parts = relative.split(path.sep);
      if (!relative || path.isAbsolute(relative) || parts.includes("..") ||
          parts.some((part) => /[\\:\x00-\x1f]/.test(part))) {
        throw new Error(`Unsafe project path: ${file}`);
      }
      const portable = parts.join("/");
      const entry = `project/${portable}`;
      if (Object.hasOwn(entries, entry)) return portable;

      let sourcePath = baseDir;
      for (const [index, part] of parts.entries()) {
        sourcePath = path.join(sourcePath, part);
        const stat = await lstat(sourcePath);
        if (!(index === parts.length - 1 ? stat.isFile() : stat.isDirectory())) {
          throw new Error(`Expected a regular project file without symbolic links: ${file}`);
        }
      }
      const bytes = await readFile(sourcePath);
      const destination = path.join(snapshot, relative);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bytes, { mode: 0o600 });
      entries[entry] = bytes;
      return portable;
    }

    const bundledAttestation = await includeProjectFile(attestationPath);
    if (!attestationBytes.equals(entries[`project/${bundledAttestation}`])) {
      throw new Error("The attestation changed while creating the capsule.");
    }
    const verified = await verifyRunAttestation(attestation, { baseDir });
    const records = [
      attestation.lineage,
      ...Object.values(attestation.outputs),
      ...Object.values(verified.artifacts).map(({ path, fingerprint, registryKey }) => ({
        path, registryKey, sha512: fingerprint.documentFingerprint, hashScope: fingerprint.hashScope,
      })),
    ];
    for (const record of records) await includeProjectFile(record.path);
    for (const { dataset } of Object.values(verified.artifacts)) {
      for (const { relativePath, sha512 } of dataset?.files || []) {
        await includeProjectFile(relativePath);
        records.push({ path: relativePath, sha512, hashScope: EXACT_FILE_HASH_SCOPE });
        records.push({ path: relativePath, sha512, hashScope: PDF_HASH_SCOPE });
      }
    }
    await verifyRunAttestation(attestation, { baseDir: snapshot });

    const registrations = [];
    const timelineRegistrations = [];
    function addRegistration(file, receiptPath, receipt, input, verification, hashScope) {
      const name = path.basename(receiptPath);
      if (/[\\:\x00-\x1f]/.test(name)) throw new Error(`Unsafe receipt filename: ${name}`);
      const receiptEntry = `receipts/${file}/${name}`;
      const snapshotEntry = `verification-at-export/${file}/${name}`;
      if (Object.hasOwn(entries, receiptEntry)) throw new Error(`Receipt filename collision: ${name}`);
      entries[receiptEntry] = receipt;
      entries[snapshotEntry] = jsonBytes(verification);
      registrations.push({ file, receipt: receiptEntry, snapshot: snapshotEntry, input: { ...input, hashScope } });
      timelineRegistrations.push({ file, verification });
    }
    addRegistration(bundledAttestation, options.receipt, receiptBytes, primary.config,
      primary.verification, EXACT_FILE_HASH_SCOPE);

    const receiptDirectory = path.join(baseDir, "evidence", "receipts");
    const discovered = await readdir(receiptDirectory, { withFileTypes: true }).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const explicit = new Set((options.provenanceReceipts || []).map((file) => path.resolve(file)));
    const receiptPaths = new Set([
      ...explicit,
      ...discovered.filter((entry) => entry.isFile() && entry.name.endsWith(".digitalownership.json"))
        .map((entry) => path.join(receiptDirectory, entry.name)).sort(),
    ]);
    receiptPaths.delete(path.resolve(options.receipt));
    const matched = new Set();
    for (const receiptPath of receiptPaths) {
      const bytes = await readFile(receiptPath);
      let receipt;
      try {
        receipt = JSON.parse(bytes.toString("utf8"));
      } catch (error) {
        if (explicit.has(receiptPath)) throw error;
        continue;
      }
      const candidates = new Set();
      for (const record of records) {
        if (typeof receipt?.documentHash === "string" && receipt.documentHash.toLowerCase() === record.sha512 &&
            receipt.hashScope === record.hashScope &&
            (!record.registryKey || receipt.registryKey?.toLowerCase() === record.registryKey.toLowerCase())) {
          candidates.add(await includeProjectFile(record.path));
        }
      }
      if (candidates.size !== 1) {
        if (!explicit.has(receiptPath)) continue;
        throw new Error(`Receipt must match exactly one declared provenance file: ${receiptPath}`);
      }
      const [file] = candidates;
      const id = JSON.stringify([file, receipt.registryKey?.toLowerCase()]);
      if (matched.has(id)) continue;
      const { config, verification } = await verifyCapsuleRegistration(
        path.posix.basename(file), receipt.documentHash.toLowerCase(), receipt, rpc,
      );
      addRegistration(file, receiptPath, bytes, config, verification, receipt.hashScope);
      matched.add(id);
    }

    const missingReceipts = [];
    for (const { path: file, registryKey } of records) {
      if (!registryKey) continue;
      const portable = await includeProjectFile(file);
      const id = JSON.stringify([portable, registryKey.toLowerCase()]);
      if (!matched.has(id)) {
        missingReceipts.push({ file: portable, registryKey });
        matched.add(id);
      }
    }

    const timeline = provenanceTimeline(bundledAttestation, attestation, verified, timelineRegistrations);
    const network = publicNetworks[primary.verification.chainId];
    const rpcInstructions = network
      ? `The verifier automatically uses the bundled public RPC endpoint for ${network.name} (\`${network.rpc}\`). You can run the command as shown without setting an RPC URL. If \`DIGITALOWNERSHIP_V2_RPC_URL\` is already set in your environment, it takes precedence and must point to the same network.`
      : `Set \`DIGITALOWNERSHIP_V2_RPC_URL\` to a reachable RPC endpoint for chain ${primary.verification.chainId} before running the command. This capsule has no built-in endpoint for that network.`;
    const packageInfo = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    entries["package.json"] = jsonBytes({ private: true, type: "commonjs", engines: packageInfo.engines, dependencies: packageInfo.dependencies });
    entries["verify/package.json"] = jsonBytes({ type: "module" });
    for (const file of ["provenance-capsule-verifier.mjs", "provenance-timeline.js", "provenance.js", "fingerprint.js", "file-structure.js"]) {
      entries[`verify/${file}`] = await readFile(new URL(`./${file}`, import.meta.url));
    }
    entries["digitalownership-verify-onchain.js"] = script;
    entries["provenance-capsule.json"] = jsonBytes({ attestation: bundledAttestation, registrations, missingReceipts });
    entries["README.md"] = strToU8(`# DigitalOwnership provenance time capsule

This ZIP contains the attestation, its declared inputs and outputs, and the
files listed by its dataset manifests. Keep it private if it contains
sensitive data, source code, or registration emails.

- \`project/\` preserves the original names and paths of the declared files.
- \`receipts/\` contains original registration receipts, grouped by the file they cover.
- \`verification-at-export/\` contains saved RPC results from when this capsule was created.
- \`verify/\` contains the local provenance checker.

The local check covers the full declared run. The direct-RPC check covers
each registration listed below.

See the [time capsule data dictionary](${receiptDictionary}#time-capsule-files-and-fields)
for receipt and verification fields and the JSON files in this bundle.

## Run summary and registration timeline

Local provenance verification passed at export. Registration order: **${timeline.status}**.

- Attestation: ${tableValue(attestation.attestationId)}
- Declared inputs: ${Object.keys(verified.artifacts).length} (including dataset manifests)
- Dataset files: ${Object.values(verified.artifacts).reduce((count, artifact) => count + (artifact.dataset?.files.length || 0), 0)}
- Declared outputs: ${Object.keys(attestation.outputs).length}
- Confirmed registrations: ${registrations.length}


\`\`\`mermaid
flowchart LR
    D["Dataset manifest and declared inputs"] --> L["Run lineage"]
    L --> R["Software run"]
    R --> O["Declared outputs"]
    L --> A["Run attestation"]
    O --> A
\`\`\`

| Record | File | Chain ID | Registered (UTC) | Since previous registration |
| --- | --- | --- | --- | --- |
${timeline.rows.map((row) => `| ${tableValue(row.role)} | ${tableValue(row.file)} | ${row.chain} | ${tableValue(row.utc)} | ${row.elapsed} |`).join("\n")}

${timelineExplanation}

${timeline.checks.filter(({ status }) => status !== "In order").map(({ before, after, status }) => `- ${status}: ${tableValue(before)} → ${tableValue(after)}`).join("\n")}

${[
  ["Missing registration checks", timeline.missing],
  ["Multiple matching registrations", timeline.ambiguous],
  ["Local evidence without a matching receipt", timeline.unregistered],
].filter(([, files]) => files.length).map(([heading, files]) =>
  `### ${heading}\n\n${files.map((file) => `- <code>${tableValue(file)}</code>`).join("\n")}`
).join("\n\n")}

Run the commands below to refresh the checks.

## 1. Check the bundled files

Extract the ZIP into its own folder. With Node.js 20 or later and npm, open
a terminal in that folder and run:

\`\`\`sh
npm install --ignore-scripts
node verify/provenance-capsule-verifier.mjs
\`\`\`

The verifier checks file fingerprints and dataset inventories under
\`project/\`. The attestation describes the recorded run.

## 2. Check the registrations

\`\`\`sh
node verify/provenance-capsule-verifier.mjs --onchain
\`\`\`

This checks each supplied receipt directly on-chain and refreshes the registration timeline.
${rpcInstructions}

| File | Registry key | Receipt |
| --- | --- | --- |
${registrations.map(({ file, receipt, input }) => `| ${tableValue(file)} | ${tableValue(input.registryKey)} | ${receipt} |`).join("\n")}

${missingReceipts.length ? "### Referenced registrations missing a receipt\n\n" +
  missingReceipts.map(({ file, registryKey }) => `- ${tableValue(file)} (${registryKey})`).join("\n") :
  "All referenced registrations have receipts in this capsule."}
`);

    const archivePath = path.resolve(options.out);
    await writeFile(archivePath, zipSync(entries, { level: 0 }), { flag: "wx", mode: 0o600 });
    return {
      action: "created-provenance-time-capsule",
      archivePath,
      registryKey: primary.verification.registryKey,
      verifiedRegistrations: registrations.length,
      missingReceipts,
      registrationOrder: timeline.status,
    };
  } finally {
    await rm(snapshot, { recursive: true, force: true });
  }
}
