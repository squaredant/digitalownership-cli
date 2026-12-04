import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { ethers } from "ethers";

import { createDeviceKey, createInitialEnrollment, deriveEmailClaimHash, directoryDomain, directoryReadAbi, initialEnrollmentTypes, readDeviceStatus, registrationTypes, registryDomain, sourceFingerprintCommitment } from "../lib/device-key.js";

const PASSPHRASE = "a private test passphrase";
const DIRECTORY = "0x8DFf5b0C9997b4a21deA22d352cE12Dd472B6b0f";
const execFileAsync = promisify(execFile);
const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("a V2 device key remains encrypted locally and signs its exact enrollment request", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "do-device-key-"));
  const deviceFile = path.join(temp, "device.json");
  const created = await createDeviceKey({ deviceFile, passphrase: PASSPHRASE });
  const stored = await readFile(deviceFile, "utf8");
  assert.match(stored, /encryptedKey/);
  assert.doesNotMatch(stored, /privateKey/);

  const enrollment = await createInitialEnrollment({
    email: "Owner@Example.com",
    directoryAddress: DIRECTORY,
    chainId: "421614",
    deviceFile,
    passphrase: PASSPHRASE,
    lifetimeSeconds: 600,
  });
  assert.equal(enrollment.request.emailClaimHash, deriveEmailClaimHash("owner@example.com"));
  assert.equal(enrollment.request.deviceAddress, created.address);
  assert.equal(enrollment.request.nonce, "0");
  const recovered = ethers.verifyTypedData(
    directoryDomain({ chainId: "421614", directoryAddress: DIRECTORY }),
    initialEnrollmentTypes,
    enrollment.request,
    enrollment.deviceSignature,
  );
  assert.equal(ethers.getAddress(recovered), created.address);
});

test("a wrong passphrase cannot decrypt a V2 device key", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "do-device-key-"));
  const deviceFile = path.join(temp, "device.json");
  await createDeviceKey({ deviceFile, passphrase: PASSPHRASE });
  await assert.rejects(
    createInitialEnrollment({ email: "owner@example.com", directoryAddress: DIRECTORY, chainId: "421614", deviceFile, passphrase: "wrong passphrase", lifetimeSeconds: 600 }),
    /Could not decrypt/,
  );
});

test("a V2 registration signature binds the exact file commitment and device", async () => {
  const wallet = ethers.Wallet.createRandom();
  const request = {
    sourceFingerprintCommitment: sourceFingerprintCommitment("a".repeat(128)),
    emailClaimHash: deriveEmailClaimHash("owner@example.com"),
    deviceAddress: wallet.address,
    nonce: "7",
    deadline: "1800000000",
  };
  const signature = await wallet.signTypedData(registryDomain({ chainId: "421614", registryAddress: DIRECTORY }), registrationTypes, request);
  assert.equal(ethers.getAddress(ethers.verifyTypedData(registryDomain({ chainId: "421614", registryAddress: DIRECTORY }), registrationTypes, request, signature)), wallet.address);
  assert.notEqual(sourceFingerprintCommitment("a".repeat(128)), sourceFingerprintCommitment("b".repeat(128)));
});

test("workflow --out refuses an existing approval artifact before account access or signing", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "do-device-key-"));
  const outputPath = path.join(temp, "approved-device-add.json");
  await writeFile(outputPath, "preserve-this\n", "utf8");
  await assert.rejects(
    execFileAsync(process.execPath, ["bin/digitalownership.js", "device", "approve-add", path.join(temp, "missing.json"), "--account", "--out", outputPath], { cwd: cliRoot }),
    /Refusing to overwrite existing workflow artifact/,
  );
  assert.equal(await readFile(outputPath, "utf8"), "preserve-this\n");
});

test("result-out refuses an existing result before command execution", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "do-device-key-"));
  const outputPath = path.join(temp, "result.json");
  await writeFile(outputPath, "preserve-this\n", "utf8");
  await assert.rejects(
    execFileAsync(process.execPath, ["bin/digitalownership.js", "fingerprint", path.join(temp, "missing-file"), "--result-out", outputPath], { cwd: cliRoot }),
    /Refusing to overwrite existing command result/,
  );
  assert.equal(await readFile(outputPath, "utf8"), "preserve-this\n");
});

test("device lifecycle submission requires a durable result artifact", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, ["bin/digitalownership.js", "device", "submit-add", "missing.json", "--account"], { cwd: cliRoot }),
    /submit-add .*--result-out/,
  );
  await assert.rejects(
    execFileAsync(process.execPath, ["bin/digitalownership.js", "device", "submit-revoke", "missing.json", "--account"], { cwd: cliRoot }),
    /submit-revoke .*--result-out/,
  );
});

test("review-registration is read-only and does not require an account credential or device key", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "do-device-key-"));
  const preparedPath = path.join(temp, "prepared-registration.json");
  await writeFile(preparedPath, JSON.stringify({
    ok: true,
    v2: {
      fingerprint: {
        fileName: "report.txt",
        hashAlgorithm: "SHA-512",
        documentFingerprint: "a".repeat(128),
        hashScope: "digitalownership-exact-file-v1",
      },
      registryKey: `0x${"b".repeat(64)}`,
      request: {
        sourceFingerprintCommitment: `0x${"c".repeat(64)}`,
        emailClaimHash: `0x${"d".repeat(64)}`,
        deviceAddress: ethers.Wallet.createRandom().address,
        nonce: "0",
        deadline: "1800000000",
      },
    },
  }), "utf8");
  const { stdout, stderr } = await execFileAsync(process.execPath, ["bin/digitalownership.js", "v2", "review-registration", preparedPath], {
    cwd: cliRoot,
    env: {
      ...process.env,
      DIGITALOWNERSHIP_V2_CHAIN_ID: "421614",
      DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS: DIRECTORY,
      DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS: "0xD6c7ef31A875a4D10ae81C32cc617f902f991c87",
      DIGITALOWNERSHIP_PIPELINE_CREDENTIAL: "",
      DIGITALOWNERSHIP_PIPELINE_TOKEN: "",
      DIGITALOWNERSHIP_DEVICE_PASSPHRASE: "",
    },
  });
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true);
  assert.equal(result.v2.action, "reviewed-registration");
  assert.match(stderr, /DigitalOwnership account approval review/);
});

test("device status obtains its role from stable role checks, not a version-specific KeyRecord layout", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "do-device-key-"));
  const deviceFile = path.join(temp, "device.json");
  await createDeviceKey({ deviceFile, passphrase: PASSPHRASE });
  const directory = new ethers.Interface(directoryReadAbi);
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += chunk; });
    request.on("end", () => {
      const parsed = JSON.parse(raw);
      const batch = Array.isArray(parsed);
      const responses = (batch ? parsed : [parsed]).map((rpc) => {
        let result;
        if (rpc.method === "eth_chainId") result = "0x66eee";
        else if (rpc.method === "eth_call") {
          const callData = rpc.params[0].data;
          if (callData.startsWith(directory.getFunction("isActive").selector)) result = directory.encodeFunctionResult("isActive", [true]);
          else if (callData.startsWith(directory.getFunction("accountEpoch").selector)) result = directory.encodeFunctionResult("accountEpoch", [1]);
          else {
            const [, , role] = directory.decodeFunctionData("isActiveWithRole", callData);
            result = directory.encodeFunctionResult("isActiveWithRole", [role === 1n]);
          }
        } else result = "0x0";
        return { jsonrpc: "2.0", id: rpc.id, result };
      });
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(batch ? responses : responses[0]));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const status = await readDeviceStatus({
      email: "owner@example.com", directoryAddress: DIRECTORY, chainId: "421614",
      rpcUrl: `http://127.0.0.1:${port}`, deviceFile, passphrase: PASSPHRASE,
    });
    assert.equal(status.active, true);
    assert.equal(status.role, 1);
    assert.equal(status.accountEpoch, "1");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("device enroll exchanges a pipeline credential when no access token exists", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "do-device-key-"));
  const deviceFile = path.join(temp, "device.json");
  await createDeviceKey({ deviceFile, passphrase: PASSPHRASE });
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.method === "POST" && request.url === "/api/v1/tokens") {
      assert.equal(request.headers.authorization, "Bearer do_pi_test-credential");
      response.end(JSON.stringify({ accessToken: "do_at_test-token" }));
      return;
    }
    if (request.method === "GET" && request.url === "/api/v1/account") {
      assert.equal(request.headers.authorization, "Bearer do_at_test-token");
      response.end(JSON.stringify({ account: { email: "owner@example.com" } }));
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ error: "Not found" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const { stdout } = await execFileAsync(process.execPath, ["bin/digitalownership.js", "device", "enroll", "--account", "--device-file", deviceFile, "--pipeline-api-url", `http://127.0.0.1:${port}/api/v1`], {
      cwd: cliRoot,
      env: {
        ...process.env,
        DIGITALOWNERSHIP_DEVICE_PASSPHRASE: PASSPHRASE,
        DIGITALOWNERSHIP_PIPELINE_CREDENTIAL: "do_pi_test-credential",
        DIGITALOWNERSHIP_V2_CHAIN_ID: "421614",
        DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS: DIRECTORY,
        DIGITALOWNERSHIP_ACCOUNT_URL: "https://staging.example.test/account",
        DIGITALOWNERSHIP_PIPELINE_TOKEN: "",
      },
    });
    const result = JSON.parse(stdout);
    assert.equal(result.ok, true);
    assert.equal(result.device.action, "review-required");
    assert.match(result.device.reviewUrl, /^https:\/\/staging\.example\.test\/account\?v2DeviceEnrollment=/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
