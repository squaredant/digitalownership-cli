import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { cp, mkdir, mkdtemp, symlink, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ethers } from "ethers";
import { unzipSync } from "fflate";
import { createTimeCapsule } from "../lib/time-capsule.js";

test("packages verified bytes and rejects an unrelated transaction", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "do-capsule-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = Buffer.from("registered bytes\n");
  const documentHash = createHash("sha512").update(file).digest("hex");
  const email = "example@example.test";
  const contract = ethers.getAddress("0x" + "11".repeat(20));
  const directory = ethers.getAddress("0x" + "22".repeat(20));
  const signer = ethers.getAddress("0x" + "33".repeat(20));
  const transactionHash = "0x" + "44".repeat(32);
  const blockHash = "0x" + "55".repeat(32);
  const claim = ethers.id("digitalownership-email-v2:email:" + email);
  const commitment = ethers.id(documentHash);
  const keyType = ethers.id("DigitalOwnershipRegistryV2.registrationKey(bytes32 sourceFingerprintCommitment,bytes32 emailClaimHash)");
  const abi = ethers.AbiCoder.defaultAbiCoder();
  const registryKey = ethers.keccak256(abi.encode(["bytes32", "bytes32", "bytes32"], [keyType, commitment, claim]));
  const registry = new ethers.Interface([
    "function getRegistration(bytes32) view returns (bytes32,address,address,uint32,uint64,uint8,bool)",
    "function accountKeyDirectory() view returns (address)",
    "event DocumentRegistered(bytes32 indexed registryKey,bytes32 indexed emailClaimHash,address indexed deviceAddress,address approvalDeviceAddress,uint32 accountEpoch,uint64 registeredAt,uint8 authorizationMode)",
  ]);
  const transactionKeys = new Map([[transactionHash, registryKey]]);
  let matchingEvent = true;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const requests = JSON.parse(body);
    const handle = ({ id, method, params }) => {
      let result;
      if (method === "eth_chainId") result = "0x66eee";
      if (method === "eth_call") {
        const { data, to } = params[0];
        if (to === directory) result = abi.encode(["bool"], [true]);
        else if (data.startsWith(registry.getFunction("accountKeyDirectory").selector)) {
          result = registry.encodeFunctionResult("accountKeyDirectory", [directory]);
        } else result = registry.encodeFunctionResult("getRegistration", [claim, signer, ethers.ZeroAddress, 1, 1700000000, 1, true]);
      }
      if (method === "eth_getTransactionReceipt") {
        const event = registry.encodeEventLog("DocumentRegistered", [
          matchingEvent ? transactionKeys.get(params[0]) : ethers.ZeroHash, claim, signer, ethers.ZeroAddress, 1, 1700000000, 1,
        ]);
        result = {
          hash: params[0], transactionHash: params[0], blockHash, blockNumber: "0x1", transactionIndex: "0x0",
          from: signer, to: contract, contractAddress: null, cumulativeGasUsed: "0x5208", gasUsed: "0x5208",
          effectiveGasPrice: "0x1", status: "0x1", type: "0x2", logsBloom: "0x" + "00".repeat(256),
          logs: [{ ...event, address: contract, blockHash, blockNumber: "0x1", transactionHash: params[0], transactionIndex: "0x0", logIndex: "0x0", removed: false }],
        };
      }
      return { jsonrpc: "2.0", id, result };
    };
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(Array.isArray(requests) ? requests.map(handle) : handle(requests)));
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const source = path.join(folder, "report.txt");
  const receipt = path.join(folder, "receipt.json");
  const out = path.join(folder, "capsule.zip");
  await writeFile(source, file);
  await writeFile(receipt, JSON.stringify({
    documentHash, hashScope: "digitalownership-exact-file-v1", accountEmail: email,
    directoryAddress: directory, contract, chainId: "0x66eee", registryKey, transactionHash,
  }));
  const options = { receipt, out, "rpc-url": `http://127.0.0.1:${server.address().port}` };
  await createTimeCapsule(source, options);
  const entries = unzipSync(await readFile(out));
  assert.deepEqual(Buffer.from(entries["registered/report.txt"]), file);
  assert.equal(JSON.parse(Buffer.from(entries["onchain-verification.json"])).registryKey, registryKey);
  assert.ok(entries["digitalownership-verify-onchain.js"]);
  const readme = Buffer.from(entries["README.md"]).toString();
  const inputs = JSON.parse(Buffer.from(entries["verification-input.json"]));
  assert.match(readme, /stagingdigitalownership\.squaredant\.com\/verify/);
  assert.ok(readme.includes(registryKey));
  assert.ok(readme.includes(transactionHash));
  assert.ok(readme.includes("digitalownership verify 'registered/report.txt' --email 'example@example.test'"));
  assert.ok(readme.includes("node digitalownership-verify-onchain.js --capsule\n"));
  assert.equal(inputs["rpc-url"], "https://sepolia-rollup.arbitrum.io/rpc");
  assert.ok(!readme.includes(options["rpc-url"]));
  const pdf = path.join(folder, "report.pdf");
  const pdfReceipt = path.join(folder, "pdf-receipt.json");
  const pdfCapsule = path.join(folder, "pdf-capsule.zip");
  const receiptData = JSON.parse(await readFile(receipt, "utf8"));
  await writeFile(pdf, file);
  await writeFile(pdfReceipt, JSON.stringify({ ...receiptData, hashScope: "digitalownership-pdf-file-v1" }));
  await createTimeCapsule(pdf, { ...options, receipt: pdfReceipt, out: pdfCapsule });
  assert.deepEqual(Buffer.from(unzipSync(await readFile(pdfCapsule))["registered/report.pdf"]), file);
  await writeFile(pdf, Buffer.concat([file, Buffer.from("changed")]));
  await assert.rejects(createTimeCapsule(pdf, { ...options, receipt: pdfReceipt }), /whole-file SHA-512/);
  const project = path.join(folder, "run");
  await cp(new URL("../examples/model-provenance/", import.meta.url), project, { recursive: true });
  const attestation = "evidence/training-v1.run-attestation.json";
  const lineage = "evidence/training-v1.lineage.json";
  const attestationFile = path.join(project, attestation);
  await writeFile(path.join(project, "private-note.txt"), "do not export");
  async function makeReceipt(file, suffix) {
    const hash = createHash("sha512").update(await readFile(path.join(project, file))).digest("hex");
    const key = ethers.keccak256(abi.encode(["bytes32", "bytes32", "bytes32"], [keyType, ethers.id(hash), claim]));
    const tx = "0x" + suffix.repeat(32);
    transactionKeys.set(tx, key);
    const destination = path.join(folder, `receipt-${suffix}.json`);
    await writeFile(destination, JSON.stringify({ ...receiptData, documentHash: hash, registryKey: key, transactionHash: tx }));
    return destination;
  }
  const primary = await makeReceipt(attestation, "66");
  const secondary = await makeReceipt(lineage, "77");
  const outputReceipt = await makeReceipt("artifacts/model-v1.json", "88");
  const modelReceipt = "model.digitalownership.json";
  await mkdir(path.join(project, "evidence/receipts"), { recursive: true });
  await cp(outputReceipt, path.join(project, "evidence/receipts", modelReceipt));
  const provenanceZip = path.join(folder, "provenance.zip");
  const run = promisify(execFile);
  const { stdout } = await run(process.execPath, [
    fileURLToPath(new URL("../bin/digitalownership.js", import.meta.url)),
    "create-time-capsule", attestation, "--receipt", primary,
    "--include-provenance", "--base-dir", ".", "--provenance-receipt", secondary,
    "--rpc-url", options["rpc-url"], "--out", provenanceZip,
  ], { cwd: project });
  assert.equal(JSON.parse(stdout).v2.verifiedRegistrations, 3);
  const bundle = unzipSync(await readFile(provenanceZip));
  assert.ok(bundle[`project/${attestation}`]);
  assert.ok(bundle[`project/${lineage}`]);
  assert.ok(Object.keys(bundle).some((entry) => entry.startsWith("project/data/")));
  assert.ok(!bundle["project/private-note.txt"]);
  assert.deepEqual(Buffer.from(bundle[`receipts/artifacts/model-v1.json/${modelReceipt}`]), await readFile(outputReceipt));
  assert.ok(bundle[`verification-at-export/artifacts/model-v1.json/${modelReceipt}`]);
  const extracted = path.join(folder, "extracted");
  for (const [name, bytes] of Object.entries(bundle)) {
    const destination = path.join(extracted, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, bytes);
  }
  await symlink(fileURLToPath(new URL("../node_modules/", import.meta.url)), path.join(extracted, "node_modules"), "dir");
  const command = ["verify/provenance-capsule-verifier.mjs"];
  assert.match((await run(process.execPath, command, { cwd: extracted })).stdout, /Provenance verified/);
  const onchain = await run(process.execPath, [...command, "--onchain"], {
    cwd: extracted, env: { ...process.env, DIGITALOWNERSHIP_V2_RPC_URL: options["rpc-url"] },
  });
  assert.match(onchain.stdout, /PASS artifacts\/model-v1\.json/);
  assert.match(onchain.stdout, /3\/3 bundled registrations passed/);
  await writeFile(path.join(extracted, "project/artifacts/model-v1.json"), "{}");
  await assert.rejects(run(process.execPath, command, { cwd: extracted }), /Output model hash mismatch/);
  await writeFile(path.join(project, "artifacts/model-v1.json"), "{}");
  await assert.rejects(createTimeCapsule(attestationFile, {
    ...options, receipt: primary, out: path.join(folder, "modified.zip"),
    "include-provenance": true, "base-dir": project,
  }), /Output model hash mismatch/);

  matchingEvent = false;
  await assert.rejects(createTimeCapsule(source, { ...options, out: path.join(folder, "bad.zip") }), /expected confirmed Registry event/);
});
