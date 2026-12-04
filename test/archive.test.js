import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";

import { writeArchiveReceipt } from "../lib/archive.js";

test("archive receipt follows the desktop local-record convention", async () => {
  const directory = await mkdtemp(join(tmpdir(), "digitalownership-cli-archive-"));
  const sourcePath = join(directory, "report.txt");
  await writeFile(sourcePath, "pipeline report\n");
  const archive = await writeArchiveReceipt({
    sourcePath,
    fingerprint: {
      documentFingerprint: "a".repeat(128),
      hashAlgorithm: "SHA-512",
      hashScope: "digitalownership-exact-file-v1",
      format: "txt",
    },
    registration: {
      id: "request-123",
      chainId: "0xa4b1",
      clientReference: "report.txt",
      createdAt: "2026-09-21 08:00:00",
      result: {
        registration: {
          documentHash: `0x${"b".repeat(64)}`,
          registrationMethod: "email_anchored_account",
          registrant: "0xa78E595e5513603D8Cdba6acD0977ADf0301f64e",
        },
        relay: {
          registryAddress: "0xf495d81eb4A64d213f6BAC2bD23EE9A147956169",
          transactionHash: `0x${"c".repeat(64)}`,
          registeredAt: "1789983920",
          chainId: "0xa4b1",
          blockNumber: 123456789,
          blockHash: `0x${"d".repeat(64)}`,
          transactionIndex: 4,
          logIndex: 12,
          eventName: "DocumentRegistered",
          eventRegistryKey: `0x${"b".repeat(64)}`,
          eventRegistrant: "0xa78E595e5513603D8Cdba6acD0977ADf0301f64e",
          eventRegisteredAt: "1789983920",
          transactionStatus: "confirmed-success",
        },
      },
    },
    accountEmail: "owner@example.com",
  });
  const receipt = JSON.parse(await readFile(archive.receiptPath, "utf8"));
  const packageMetadata = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

  assert.equal(receipt.schema, "digitalownership-local-record-v1");
  assert.equal(receipt.tool, "digitalownership-cli");
  assert.equal(receipt.toolVersion, packageMetadata.version);
  assert.equal(receipt.status, "registered");
  assert.equal(receipt.network, "arbitrum-one");
  assert.equal(receipt.transactionUrl, `https://arbiscan.io/tx/0x${"c".repeat(64)}`);
  assert.equal(receipt.registrationStartedAt, "2026-09-21 08:00:00");
  assert.equal(receipt.pipelineRequestId, "request-123");
  assert.equal(Object.hasOwn(receipt, "requestId"), false);
  assert.equal(receipt.accountEmail, "owner@example.com");
  assert.equal(receipt.registrationWallet, "0xa78E595e5513603D8Cdba6acD0977ADf0301f64e");
  assert.equal(Object.hasOwn(receipt, "owner"), false);
  assert.equal(receipt.chainId, "0xa4b1");
  assert.equal(receipt.blockNumber, "123456789");
  assert.equal(receipt.logIndex, "12");
  assert.equal(receipt.eventName, "DocumentRegistered");
  assert.equal(receipt.transactionStatus, "confirmed-success");
});

test("archive-dir controls both the registered copy and receipt location", async () => {
  const directory = await mkdtemp(join(tmpdir(), "digitalownership-cli-archive-dir-"));
  const sourcePath = join(directory, "report.txt");
  const archiveDir = join(directory, "private-evidence", "release-1");
  await writeFile(sourcePath, "pipeline report\n");

  const archive = await writeArchiveReceipt({
    sourcePath,
    archiveDir,
    fingerprint: {
      documentFingerprint: "a".repeat(128),
      hashAlgorithm: "SHA-512",
      hashScope: "digitalownership-exact-file-v1",
      format: "txt",
    },
    registration: {
      result: { registration: { documentHash: `0x${"b".repeat(64)}` } },
    },
    accountEmail: "owner@example.com",
  });

  assert.match(relative(archiveDir, archive.archivePath), /^report\.[0-9a-f]{16}\.registered\.txt$/);
  assert.match(relative(archiveDir, archive.receiptPath), /^\.DigitalOwnershipRecords\//);
});

test("archive receipt retains V2 account-approved transaction evidence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "digitalownership-cli-v2-archive-"));
  const sourcePath = join(directory, "approved-report.txt");
  await writeFile(sourcePath, "approved pipeline report\n");

  const archive = await writeArchiveReceipt({
    sourcePath,
    noArchive: true,
    receiptOut: join(directory, "private", "approved-report.receipt.json"),
    fingerprint: {
      documentFingerprint: "a".repeat(128),
      hashAlgorithm: "SHA-512",
      hashScope: "digitalownership-exact-file-v1",
      format: "txt",
    },
    registration: {
      id: "v2-request-123",
      chainId: "0x66eee",
      approvalMode: "required",
      approvalDeviceAddress: "0x4f6FAA340f5BC27880c64391ea05E28D979164CC",
      result: {
        relay: {
          registryKey: `0x${"b".repeat(64)}`,
          registryAddress: "0xD6c7ef31A875a4D10ae81C32cc617f902f991c87",
          registrant: "0x3671bb27B16E444De185797032c72184d334d824",
          transactionHash: `0x${"c".repeat(64)}`,
          registeredAt: "1794576634",
          chainId: "0x66eee",
          blockNumber: 328834659,
          eventName: "DocumentRegistered",
          transactionStatus: "confirmed-success",
        },
      },
    },
    accountEmail: "owner@example.com",
    v2Provenance: {
      directoryAddress: "0xcdC3fcE7464491e89da6BCD0e4fdD9df94403cEC",
      sourceFingerprintCommitment: `0x${"d".repeat(64)}`,
      emailClaimHash: `0x${"e".repeat(64)}`,
      accountEpoch: "7",
      authorizationDeviceAddress: "0x3671bb27B16E444De185797032c72184d334d824",
      authorizationDeviceAuthorizedAtRegistration: true,
      approvalDeviceAuthorizedAtRegistration: true,
    },
  });
  const receipt = JSON.parse(await readFile(archive.receiptPath, "utf8"));

  assert.equal(receipt.registryKey, `0x${"b".repeat(64)}`);
  assert.equal(receipt.registrationMethod, "v2_account_approved");
  assert.equal(receipt.authorizationMode, "account-approved");
  assert.equal(receipt.authorizationDeviceAddress, "0x3671bb27B16E444De185797032c72184d334d824");
  assert.equal(receipt.authorizationDeviceRole, "pipeline");
  assert.equal(receipt.approvalDeviceAddress, "0x4f6FAA340f5BC27880c64391ea05E28D979164CC");
  assert.equal(receipt.directoryAddress, "0xcdC3fcE7464491e89da6BCD0e4fdD9df94403cEC");
  assert.equal(receipt.sourceFingerprintCommitment, `0x${"d".repeat(64)}`);
  assert.equal(receipt.emailClaimHash, `0x${"e".repeat(64)}`);
  assert.equal(receipt.accountEpoch, "7");
  assert.equal(receipt.authorizationDeviceAuthorizedAtRegistration, true);
  assert.equal(receipt.approvalDeviceAuthorizedAtRegistration, true);
  assert.equal(receipt.requestId, "v2-request-123");
  assert.equal(Object.hasOwn(receipt, "pipelineRequestId"), false);
  assert.equal(receipt.network, "arbitrum-sepolia");
  assert.equal(receipt.transactionUrl, `https://sepolia.arbiscan.io/tx/0x${"c".repeat(64)}`);
  assert.equal(Object.hasOwn(receipt, "registrationWallet"), false);
});

test("archive receipt labels a Delegated authorization device explicitly", async () => {
  const directory = await mkdtemp(join(tmpdir(), "digitalownership-cli-v2-delegated-archive-"));
  const sourcePath = join(directory, "delegated-report.txt");
  await writeFile(sourcePath, "unattended pipeline report\n");

  const archive = await writeArchiveReceipt({
    sourcePath,
    noArchive: true,
    receiptOut: join(directory, "private", "delegated-report.receipt.json"),
    fingerprint: {
      documentFingerprint: "a".repeat(128),
      hashAlgorithm: "SHA-512",
      hashScope: "digitalownership-exact-file-v1",
      format: "txt",
    },
    registration: {
      id: "v2-delegated-request-123",
      chainId: "0x66eee",
      approvalMode: "none",
      result: {
        relay: {
          registryKey: `0x${"b".repeat(64)}`,
          registrant: "0x9030B66f42D40E55196B79995885f9f875335f7E",
          authorizationMode: 1,
        },
      },
    },
    accountEmail: "owner@example.com",
  });
  const receipt = JSON.parse(await readFile(archive.receiptPath, "utf8"));

  assert.equal(receipt.authorizationMode, "delegated");
  assert.equal(receipt.authorizationDeviceAddress, "0x9030B66f42D40E55196B79995885f9f875335f7E");
  assert.equal(receipt.authorizationDeviceRole, "delegated");
  assert.equal(Object.hasOwn(receipt, "registrationWallet"), false);
  assert.equal(Object.hasOwn(receipt, "approvalDeviceAddress"), false);
});
