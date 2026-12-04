import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { ethers } from "ethers";
import { inspectFileStructure, readFingerprintEntries } from "./file-structure.js";

export const HASH_ALGORITHM = "SHA-512";
export const CONTENT_HASH_SCOPE = "digitalownership-content-v1";
export const PDF_HASH_SCOPE = "digitalownership-pdf-file-v1";
export const EXACT_FILE_HASH_SCOPE = "digitalownership-exact-file-v1";
export const EMAIL_REGISTRATION_SCOPE = "digitalownership-email-v1";

function sha512Hex(bytes) {
  return createHash("sha512").update(bytes).digest("hex");
}

function extensionOf(path) {
  return extname(path).slice(1).toLowerCase();
}

function contentHash(bytes, names) {
  const entries = readFingerprintEntries(bytes, names);
  const parts = [];
  for (const name of names) {
    const entry = entries[name];
    const fileHash = sha512Hex(entry);
    parts.push(Buffer.from("FILE\0", "utf8"));
    parts.push(Buffer.from(name, "utf8"));
    parts.push(Buffer.from("\0", "utf8"));
    parts.push(Buffer.from(String(entry.length), "ascii"));
    parts.push(Buffer.from("\0", "utf8"));
    parts.push(Buffer.from(fileHash, "ascii"));
    parts.push(Buffer.from("\0", "utf8"));
  }

  return { documentFingerprint: sha512Hex(Buffer.concat(parts)), includedEntries: names };
}

export function walletRegistryKey(documentFingerprint) {
  const normalized = String(documentFingerprint || "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(normalized)) {
    throw new Error("A wallet registry key requires a lowercase SHA-512 document fingerprint.");
  }
  return ethers.keccak256(ethers.toUtf8Bytes(normalized));
}

export function emailAnchoredRegistryKey(documentFingerprint, email) {
  const normalizedFingerprint = String(documentFingerprint || "").trim().toLowerCase();
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(normalizedFingerprint)) {
    throw new Error("An account registry key requires a lowercase SHA-512 document fingerprint.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("An account registry key requires a valid email address.");
  }
  const emailClaimHash = ethers.keccak256(
    ethers.toUtf8Bytes(`${EMAIL_REGISTRATION_SCOPE}:email:${normalizedEmail}`),
  );
  return ethers.keccak256(
    ethers.toUtf8Bytes(`${EMAIL_REGISTRATION_SCOPE}:registration:${normalizedFingerprint}:${emailClaimHash}`),
  );
}

export async function fingerprintFile(path, { hashScope, includeExactByteFingerprint = false } = {}) {
  const bytes = await readFile(path);
  const { format, includedEntries } = inspectFileStructure(bytes);
  const resolvedScope = hashScope || (includedEntries ? CONTENT_HASH_SCOPE : format === "pdf" ? PDF_HASH_SCOPE : EXACT_FILE_HASH_SCOPE);
  if (resolvedScope === CONTENT_HASH_SCOPE && !includedEntries) {
    throw new Error("The file structure does not match a supported Office document.");
  }
  return {
    fileName: basename(path),
    format: format || extensionOf(path),
    hashAlgorithm: HASH_ALGORITHM,
    ...(resolvedScope === CONTENT_HASH_SCOPE
      ? { ...contentHash(bytes, includedEntries), ...(includeExactByteFingerprint ? { exactByteFingerprint: sha512Hex(bytes) } : {}) }
      : { documentFingerprint: sha512Hex(bytes), includedEntries: [] }),
    hashScope: resolvedScope,
  };
}
