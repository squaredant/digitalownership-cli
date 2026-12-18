import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { fingerprintFile } from "./fingerprint.js";
import { verifyRunAttestation } from "./provenance.js";
import { provenanceTimeline, timelineExplanation } from "./provenance-timeline.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const baseDir = path.join(root, "project");

try {
  const manifest = JSON.parse(await readFile(path.join(root, "provenance-capsule.json"), "utf8"));
  if (process.argv[2] === "--onchain") {
    let passed = 0;
    const registrations = [];
    for (const { file, input } of manifest.registrations) {
      const rpc = process.env.DIGITALOWNERSHIP_V2_RPC_URL || input["rpc-url"];
      try {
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
        console.log(`PASS ${file} · registry key ${result.registryKey} · transaction ${result.transaction.hash}`);
        registrations.push({ file, verification: result });
        passed += 1;
      } catch (error) {
        console.error(`FAIL ${file} · ${error.stderr?.toString().trim().replaceAll(rpc || "", "[configured RPC]") || error.message}`);
      }
    }
    for (const { file } of manifest.missingReceipts) console.error(`MISSING RECEIPT ${file}`);
    console.log(`On-chain verification · ${passed}/${manifest.registrations.length} bundled registrations passed · ${manifest.missingReceipts.length} missing receipts`);
    if (passed !== manifest.registrations.length || manifest.missingReceipts.length) process.exitCode = 1;
    try {
      const attestation = JSON.parse(await readFile(path.join(baseDir, manifest.attestation), "utf8"));
      const verified = await verifyRunAttestation(attestation, { baseDir });
      const timeline = provenanceTimeline(manifest.attestation, attestation, verified, registrations);
      const order = timeline.status === "In order" && passed !== manifest.registrations.length
        ? "Incomplete" : timeline.status;
      console.log(`\nRegistration order: ${order}`);
      console.table(timeline.rows.map(({ role, file, chain, utc, elapsed }) => ({ role, file, chain, "Registered UTC": utc, "Since previous": elapsed })));
      for (const { before, after, status } of timeline.checks.filter((check) => check.status !== "In order")) {
        console.log(`${status}: ${before} → ${after}`);
      }
      if (timeline.missing.length) console.log(`Missing registration checks: ${timeline.missing.join(", ")}`);
      if (timeline.ambiguous.length) console.log(`Multiple matching registrations: ${timeline.ambiguous.join(", ")}`);
      if (timeline.unregistered.length) console.log(`Local evidence without a confirmed registration in this check: ${timeline.unregistered.join(", ")}`);
      console.log(timelineExplanation);
    } catch (error) {
      console.error(`Registration order unavailable: ${error.message}`);
    }
  } else {
    const attestation = JSON.parse(await readFile(path.join(baseDir, manifest.attestation), "utf8"));
    const verified = await verifyRunAttestation(attestation, { baseDir });
    console.log(`Attestation used · ${manifest.attestation}`);
    console.log(`PASS Lineage · ${verified.lineage.path}`);
    for (const { path: file, dataset } of Object.values(verified.artifacts)) {
      console.log(dataset ? `PASS Dataset · ${file} · ${dataset.files.length} files checked` : `PASS Input · ${file}`);
    }
    for (const { path: file } of Object.values(verified.outputs)) console.log(`PASS Output · ${file}`);
    console.log("Provenance verified.");
  }
} catch (error) {
  console.error(`Verification failed: ${error.message}`);
  process.exitCode = 1;
}
