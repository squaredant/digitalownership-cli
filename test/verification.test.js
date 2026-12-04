import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ethers } from "ethers";

import { doctor, verifyFile } from "../lib/verification.js";

const ROOT = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(ROOT, "..", "test-vectors", "fixtures", "exact-file-v1.txt");

async function withServer(handler, callback) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await callback(`http://127.0.0.1:${port}/api/verify/hash`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

async function requestJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

test("verify sends the local fingerprint and email in a POST body", async () => {
  await withServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    assert.equal(request.method, "POST");
    assert.equal(url.search, "");
    requestJson(request).then((body) => {
      assert.equal(body.email, "vector.owner@example.test");
      assert.match(body.hash || "", /^[0-9a-f]{128}$/);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ ok: true, network: "testnet", registryKey: "0x" + "1".repeat(64) }));
    });
  }, async (url) => {
    const result = await verifyFile(FIXTURE, { email: "vector.owner@example.test", url });
    assert.equal(result.verified, true);
    assert.equal(result.status, 200);
    assert.equal(result.verification.network, "testnet");
    assert.equal(result.registryKey, "0x" + "1".repeat(64));
    assert.equal(Object.hasOwn(result.verification, "registryKey"), false);
  });
});

test("verify hides a derived candidate key when no registration is confirmed", async () => {
  await withServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: false, registryKey: "0x" + "3".repeat(64), network: "testnet" }));
  }, async (url) => {
    const result = await verifyFile(FIXTURE, { url });
    assert.equal(result.verified, false);
    assert.equal(result.registryKey, "");
    assert.equal(Object.hasOwn(result.verification, "registryKey"), false);
  });
});

test("verify can find an earlier exact-byte registration of an Office package", async () => {
  const path = join(dirname(FIXTURE), "office-content-v1.docx");
  const exact = createHash("sha512").update(await readFile(path)).digest("hex");
  const lookups = [];
  await withServer(async (request, response) => {
    const { hash } = await requestJson(request);
    lookups.push(hash);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: hash === exact }));
  }, async (url) => {
    const result = await verifyFile(path, { email: "vector.owner@example.test", url });
    assert.equal(result.verified, true);
    assert.equal(result.fingerprint.hashScope, "digitalownership-exact-file-v1");
    assert.equal(lookups.length, 2);
    assert.notEqual(lookups[0], exact);
    assert.equal(lookups[1], exact);
  });
});

test("verify presents the on-chain address as registrant, not owner", async () => {
  const registrant = "0x" + "4".repeat(40);
  await withServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: true, owner: registrant, registryKey: "0x" + "5".repeat(64) }));
  }, async (url) => {
    const result = await verifyFile(FIXTURE, { url });
    assert.equal(result.verification.registrant, registrant);
    assert.equal(Object.hasOwn(result.verification, "owner"), false);
  });
});

test("doctor performs a read-only valid-hash request", async () => {
  await withServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    assert.equal(request.method, "POST");
    assert.equal(url.search, "");
    requestJson(request).then((body) => {
      assert.equal(body.hash, "0".repeat(128));
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ ok: false, network: "testnet", currentRegistryAddress: "0x" + "2".repeat(40) }));
    });
  }, async (url) => {
    const result = await doctor({ url });
    assert.equal(result.reachable, true);
    assert.equal(result.network, "testnet");
    assert.equal(result.contractAddress, "0x" + "2".repeat(40));
  });
});

test("doctor rejects a reachable but unhealthy verification service", async () => {
  await withServer((_request, response) => {
    response.statusCode = 503;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: false, error: "Verification service is not configured." }));
  }, async (url) => {
    await assert.rejects(doctor({ url }), /Verification service is not configured/);
  });
});

test("verify automatically adds an independently checked V2 registration when configured", async () => {
  const registryAddress = "0x1000000000000000000000000000000000000002";
  const directoryAddress = "0x1000000000000000000000000000000000000001";
  const pipelineDevice = "0x1000000000000000000000000000000000000003";
  const approvalDevice = "0x1000000000000000000000000000000000000004";
  const registryKey = `0x${"9".repeat(64)}`;
  const registry = new ethers.Interface([
    "function accountKeyDirectory() view returns (address)",
    "function registryKey(bytes32,bytes32) view returns (bytes32)",
    "function isRegistered(bytes32) view returns (bool)",
    "function getRegistration(bytes32) view returns ((bytes32 emailClaimHash,address deviceAddress,address approvalDeviceAddress,uint32 accountEpoch,uint64 registeredAt,uint8 authorizationMode,bool exists))",
  ]);
  const directory = new ethers.Interface([
    "function wasActiveWithRoleAt(bytes32,address,uint32,uint64,uint8) view returns (bool)",
  ]);
  const provider = {
    async getNetwork() { return { chainId: 421614n }; },
    async call(transaction) {
      const target = String(transaction.to).toLowerCase();
      const data = String(transaction.data);
      if (target === registryAddress.toLowerCase()) {
        if (data.startsWith(registry.getFunction("accountKeyDirectory").selector)) return registry.encodeFunctionResult("accountKeyDirectory", [directoryAddress]);
        if (data.startsWith(registry.getFunction("registryKey").selector)) return registry.encodeFunctionResult("registryKey", [registryKey]);
        if (data.startsWith(registry.getFunction("isRegistered").selector)) return registry.encodeFunctionResult("isRegistered", [true]);
        if (data.startsWith(registry.getFunction("getRegistration").selector)) return registry.encodeFunctionResult("getRegistration", [[`0x${"1".repeat(64)}`, pipelineDevice, approvalDevice, 1, 1800000000, 2, true]]);
      }
      if (target === directoryAddress.toLowerCase() && data.startsWith(directory.getFunction("wasActiveWithRoleAt").selector)) {
        return directory.encodeFunctionResult("wasActiveWithRoleAt", [true]);
      }
      throw new Error(`Unexpected V2 call ${target} ${data}`);
    },
  };
  await withServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: false }));
  }, async (url) => {
    const result = await verifyFile(FIXTURE, {
      email: "vector.owner@example.test",
      url,
      v2ChainId: "421614",
      v2RegistryAddress: registryAddress,
      v2DirectoryAddress: directoryAddress,
      v2RpcUrl: "http://unused.test",
      v2Provider: provider,
    });
    assert.equal(result.verified, true);
    assert.equal(result.protocol, "v2");
    assert.equal(result.registration.authorizationMode, "account-approved");
    assert.equal(result.registryKey, registryKey);
    assert.equal(result.sourceFingerprintCommitment, ethers.keccak256(ethers.toUtf8Bytes(result.fingerprint.documentFingerprint)));
    assert.match(result.emailClaimHash, /^0x[0-9a-f]{64}$/);
    assert.equal(result.registration.accountEpoch, "1");
    assert.equal(result.registration.authorizationDeviceAuthorizedAtRegistration, true);
    assert.equal(result.registration.approvalDeviceAuthorizedAtRegistration, true);
    assert.equal(Object.hasOwn(result, "verification"), false);
    assert.equal(Object.hasOwn(result, "legacy"), false);
  });
});
