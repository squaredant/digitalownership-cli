import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { fingerprintFile } from "./fingerprint.js";
import { verifyRunAttestation } from "./provenance.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const baseDir = path.join(root, "project");

try {
  const manifest = JSON.parse(await readFile(path.join(root, "provenance-capsule.json"), "utf8"));
  if (process.argv[2] === "--onchain") {
    for (const { file, input } of manifest.registrations) {
      const rpc = process.env.DIGITALOWNERSHIP_V2_RPC_URL || input["rpc-url"];
      if (!rpc) throw new Error("Set DIGITALOWNERSHIP_V2_RPC_URL for this network.");
      const fingerprint = await fingerprintFile(path.join(baseDir, file), { hashScope: input.hashScope });
      if (fingerprint.documentFingerprint !== input["source-hash"]) {
        throw new Error(`Bundled file fingerprint mismatch: ${file}`);
      }
      const args = ["registry", "directory", "source-hash", "email", "transaction-hash"]
        .flatMap((key) => [`--${key}`, input[key]]);
      const result = JSON.parse(execFileSync(process.execPath, [
        path.join(root, "digitalownership-verify-onchain.js"), ...args,
      ], { encoding: "utf8", timeout: 60_000, env: { ...process.env, DIGITALOWNERSHIP_CAPSULE_RPC: rpc } }));
      if (BigInt(result.chainId) !== BigInt(input.chainId) || result.registryKey.toLowerCase() !== input.registryKey.toLowerCase()) {
        throw new Error(`Chain or registry key mismatch: ${file}`);
      }
      console.log(JSON.stringify({ file, ...result }, null, 2));
    }
  } else {
    const attestation = JSON.parse(await readFile(path.join(baseDir, manifest.attestation), "utf8"));
    await verifyRunAttestation(attestation, { baseDir });
    console.log("Provenance verified.");
  }
} catch (error) {
  console.error(`Verification failed: ${error.message}`);
  process.exitCode = 1;
}
