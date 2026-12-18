# Receipt and verification data dictionary

Use this reference when reading a registration receipt, verification result,
or the JSON in a time capsule. The CLI writes a receipt after a completed
registration. With `--no-archive`, supply `--receipt-out` to save the receipt
without making an archive copy.

- [Registration receipt](#local-registration-receipt)
- [CLI verification output](#verification-output)
- [Direct-RPC verification output](#direct-rpc-verification-output)
- [Time capsule files and fields](#time-capsule-files-and-fields)
- [Provenance manifest, lineage, and attestation fields](model-provenance.md#reference-schemas-and-commands)
- [Device status and role fields](protocol-reference.md#device-status-output)
- [Prepared registration request fields](protocol-reference.md#prepared-registration-request)

The original file is never included in CLI output or sent to the
DigitalOwnership services.

## Fingerprint Object

`digitalownership fingerprint <file>` returns this object under `fingerprint`.
The same object is included in `verify` and `register` output.

| Field | Meaning |
| --- | --- |
| `fileName` | Base file name only, without the local directory path. |
| `format` | Detected PDF or ZIP package format where recognized. Otherwise, the lowercase filename extension for display. |
| `hashAlgorithm` | Hash used for `documentFingerprint`; currently `SHA-512`. |
| `documentFingerprint` | Lowercase, 128-character SHA-512 hexadecimal value calculated locally. It is the source value from which registry keys are derived. |
| `hashScope` | Versioned rule that specifies what was hashed. A verifier must use the same scope. |
| `includedEntries` | Ordered paths inside an Office ZIP package that contributed to the content fingerprint. It is `[]` when the complete file bytes were hashed instead. |

Fingerprinting selects the scope from the file bytes. A PDF header selects
whole-file PDF hashing. Supported Office ZIP packages are recognized by their
internal entries. Other formats use exact-file hashing. Renaming a file
preserves its fingerprint. When a recognized Office file has no matching
stable-content registration, verification also checks its exact bytes for
an earlier registration.

### Hash Scopes And `includedEntries`

| `hashScope` | Applies to | Meaning of `includedEntries` |
| --- | --- | --- |
| `digitalownership-content-v1` | ODF (`.odt`, `.ods`, `.odp`, `.odg`) and OOXML (`.docx`, `.xlsx`, `.pptx`) packages | Lists the stable internal ZIP entries hashed by the versioned content algorithm. Volatile package entries are excluded. |
| `digitalownership-pdf-file-v1` | `.pdf` | `[]`: SHA-512 was calculated over all PDF bytes. |
| `digitalownership-exact-file-v1` | Exact-file formats, including `.txt`, `.json`, `.rds`, `.parquet`, `.hdf5`, `.duckdb`, images, and media | `[]`: SHA-512 was calculated over all file bytes. |

An empty `includedEntries` array is expected for PDFs and exact-file formats.
It does not mean that no data was fingerprinted.

## Verification Output

`digitalownership verify <file>` returns `verified: true` only after it has
confirmed the derived registry key on-chain.

### Primary V2 Verification Output

| Field | Meaning |
| --- | --- |
| `ok` | Whether the CLI command completed. Check `verified` for the separate verification result. On command failure, `error` explains why. |
| `protocol` | `v2` for a successful V2 device-authorized registration. |
| `fingerprint` | The local fingerprint object described above. |
| `verified` | `true` only when the V2 registry record and historic device authorization checks succeed. |
| `registryKey` | Confirmed V2 32-byte registry key, prefixed with `0x`. |
| `chainId` | Decimal EVM chain ID read from the V2 configuration. |
| `registryAddress` | V2 registry contract checked directly through the RPC. |
| `directoryAddress` | V2 account-key directory checked directly through the RPC. |
| `sourceFingerprintCommitment` | Keccak-256 commitment derived locally from the file's SHA-512 fingerprint. |
| `emailClaimHash` | Keccak-256 account claim derived locally from the normalized supplied email. |
| `registration` | V2 on-chain registration and authorization details described below. |

### V2 `registration` Object

| Field | Meaning |
| --- | --- |
| `registeredAt` | Unix seconds recorded by the V2 registry. |
| `accountEpoch` | Account key-history epoch recorded with the registration. |
| `authorizationMode` | `account-approved` for a Pipeline registration signed by a distinct Approval device, or `delegated` for deliberate unattended automation. |
| `authorizationDeviceAddress` | Public Pipeline or Delegated device address that signed the registration. |
| `authorizationDeviceRole` | `pipeline` (Directory role `2`) or `delegated` (Directory role `3`), matching the authorization mode used for this registration. |
| `approvalDeviceAddress` | Public distinct Approval device address that signed this exact `account-approved` registration. It is not used for a Delegated registration. |
| `deviceLifecycleApprovalDeviceAddress` | Optional public Approval device that added the registration-signing device to the account-key directory. This is device-lifecycle authorization, not a second per-file signature. It is unavailable for an initial/bootstrap or recovery key and when its `KeyAdded` event is outside the configured lookup range. |
| `deviceLifecycleTransactionHash` | Transaction containing the lifecycle event when it was found. |
| `deviceLifecycleBlockNumber` | Block containing the lifecycle event when it was found. |
| `deviceLifecycleStatus` | Public key-lifecycle origin or lookup outcome. See [protocol reference](protocol-reference.md#devicelifecyclestatus-values) for the complete controlled vocabulary and audit meaning. |
| `deviceLifecycleLookupFromBlock`, `deviceLifecycleLookupToBlock` | First and last block in the device-history lookup range. |
| `deviceLifecycleReason` | Present when historical lifecycle enrichment could not be completed. It does not invalidate the file registration. |
| `authorizationDeviceAuthorizedAtRegistration` | Whether the Pipeline/Delegated device had the required role at the recorded time. |
| `approvalDeviceAuthorizedAtRegistration` | Whether the Approval device had the Approval role at the recorded time. |

## Local Registration Receipt

After a completed registration, the CLI writes a receipt in:

```text
DigitalOwnershipArchive/.DigitalOwnershipRecords/<archive-file>.digitalownership.json
```

Use `--archive-dir <private-directory>` to select the directory for both the
registered archive copy and its receipt. With `--no-archive`,
`--receipt-out <path>` selects the receipt location instead. Keep the receipt
with the registered archive or source file. It is private metadata: it can
include `accountEmail`.

For an exact-file JSON receipt, `digitalownership publication manifest` can
copy the public evidence fields into a `digitalownership-publication-manifest-v1`
file. It requires the registered archive file through `--archive` and first
checks its local fingerprint against the receipt. It does not publish the
receipt or contact the service. The resulting
manifest includes a public `registrationEmail`; it must match `accountEmail`
when the receipt contains that private field. See the
[publication-manifest schema](../test-vectors/schemas/publication-manifest.v1.schema.json)
and the [archived publisher workflow](../archive/web-publication/workflow.md).

| Field | Meaning |
| --- | --- |
| `schema` | Receipt schema identifier; currently `digitalownership-local-record-v1`. |
| `tool` | Producer identifier; `digitalownership-cli`. |
| `toolVersion` | CLI version that wrote the receipt. |
| `status` | `registered` for a new on-chain registration or `already_registered` when its registry key already existed. |
| `sourceFileName` | Original file name. |
| `archiveFileName` | Read-only archive-copy name. Empty when `--no-archive` was used. |
| `archivePath` | Local archive-copy path. Empty when `--no-archive` was used. |
| `documentHash` | Local SHA-512 document fingerprint, without an `0x` prefix. |
| `hashAlgorithm` | Algorithm for `documentHash`; currently `SHA-512`. |
| `hashScope` | Versioned fingerprint rule used for the document. |
| `format` | Source format reported when the fingerprint was calculated. |
| `registryKey` | On-chain 32-byte registry key, prefixed with `0x`. |
| `registrationMethod` | Registration path: `v2_account_approved` for a Pipeline registration approved by a separate Approval device, or `v2_delegated_device` for intentional unattended V2 automation. |
| `authorizationMode` | Optional V2 authorization class: `account-approved` or `delegated`. |
| `authorizationDeviceAddress` | V2 public address that authorized the registration: the Pipeline device for `account-approved`, or the Delegated device for `delegated`. This is the clearest audit field for the file-signing device. |
| `authorizationDeviceRole` | Role of `authorizationDeviceAddress`. The receipt uses `pipeline` (Directory role `2`) or `delegated` (Directory role `3`). |
| `approvalDeviceAddress` | Optional V2 public address of the distinct Approval device that approved an `account-approved` Pipeline registration. It is omitted for a Delegated registration; this is equivalent to `null` in direct-RPC output. |
| `directoryAddress` | V2 Account Key Directory used to check historic authorization. It should equal the registry contract's configured directory. |
| `sourceFingerprintCommitment` | On-chain Keccak-256 commitment derived from the receipt's SHA-512 `documentHash`. It is not the SHA-512 itself. |
| `emailClaimHash` | On-chain privacy-preserving claim derived from the normalized account email. It is not the plaintext `accountEmail`. |
| `accountEpoch` | Account key-history generation recorded on-chain with this registration. Recovery creates a later epoch. |
| `authorizationDeviceAuthorizedAtRegistration` | `true` when the Account Key Directory confirms the Pipeline or Delegated signing device had its required role at `registeredAt` in `accountEpoch`. |
| `approvalDeviceAuthorizedAtRegistration` | `true` when the separate Approval device had its required role at `registeredAt`. It is omitted for Delegated registrations because there is no per-file Approval signature. |
| `deviceLifecycleApprovalDeviceAddress` | Optional Approval-device address that added `authorizationDeviceAddress` to the account-key directory. It documents device lifecycle, not per-file approval. |
| `deviceLifecycleStatus`, `deviceLifecycleReason` | Optional result of the public historical lookup. A missing lifecycle Approval address never invalidates a confirmed file registration; the reason explains why enrichment was unavailable. |
| `deviceLifecycleTransactionHash`, `deviceLifecycleBlockNumber` | Optional location of the public device-lifecycle event when recorded by a verification method. |
| `contract` | Registry contract address. |
| `chainId` | EVM chain ID in hexadecimal form, for example `0xa4b1` for Arbitrum One. |
| `network` | Derived network name, for example `arbitrum-one`. |
| `transactionHash` | Arbitrum transaction hash that submitted or confirmed the registration. |
| `transactionUrl` | Explorer URL for `transactionHash`, when known. |
| `allowance` | Optional registration allowance information returned by the service. See [Registration allowance fields](#registration-allowance-fields). |
| `registeredAt` | Registry timestamp in Unix seconds. |
| `blockNumber` | Arbitrum block number containing the confirmed transaction. |
| `blockHash` | Hash of that Arbitrum block. |
| `transactionIndex` | Position of the transaction within its block. |
| `logIndex` | Position of the `DocumentRegistered` event log within its block. |
| `eventName` | Expected event name: `DocumentRegistered`. |
| `eventRegistryKey`, `eventRegistrant`, `eventRegisteredAt` | Fields in older receipts for the registry key, registrant address, and timestamp decoded from the registration event. Current device-authorized receipts omit them. |
| `transactionStatus` | `confirmed-success` after the receipt and event were checked. |
| `registrationStartedAt` | Pipeline request creation time, in UTC database timestamp form. |
| `requestId` | V2 registration job UUID. Use it unchanged with `archive-registration --request-id`. |
| `clientReference` | Optional caller-visible source reference sent with the registration. The CLI leaves it empty by default so local file names are not sent to the service. |
| `accountEmail` | Private local metadata returned to the CLI through the authenticated pipeline account endpoint. It is the email of the account that owns the pipeline credential. |
| `createdAt` | ISO 8601 UTC time at which the CLI wrote this receipt. |

New receipts do not write an `owner` field. Historic records can contain it:
for old account records it may be an email, and for old wallet records it may
be an address. Prefer `accountEmail` for the account and `authorizationDeviceAddress` for the signing device. Older receipts may also call the signing address `registrationWallet` and the job ID `pipelineRequestId`.

### Comparing a V2 receipt with direct-RPC verification

The receipt retains `chainId` in hexadecimal to preserve the registration API
format; direct-RPC tools commonly print decimal. For example, receipt
`0x66eee` and RPC `421614` both mean Arbitrum Sepolia. Receipt `contract`
equals RPC `registryAddress`; receipt `authorizationDeviceAddress` equals RPC
`authorizationDeviceAddress` (older standalone scripts may call it
`signingDeviceAddress`). New receipts retain the remaining privacy-preserving
and lifecycle values above so the two views can be compared without exposing a
plaintext account email on-chain.

## Direct-RPC verification output

The standalone verifier prints `ok` on success, along with the chain,
contract addresses, fingerprint commitment, account claim, registry key,
and `registration` details described in [Verification Output](#verification-output).
It also includes these fields:

| Field | Meaning |
| --- | --- |
| `registration.registeredAtIso` | Human-readable UTC form of `registeredAt`. |
| `registration.approvalDeviceAddress`, `registration.approvalDeviceAuthorizedAtRegistration` | The Approval signer and its historical role check. Both are `null` for a Delegated registration in the capsule verifier. |
| `transaction.hash` | Transaction checked for the registration event. |
| `transaction.status` | Outcome of the transaction check. `confirmed-success` indicates that the confirmed transaction contains the expected event. |
| `transaction.blockNumber` | Block containing that transaction. |

## Time capsule files and fields

| File | What it contains |
| --- | --- |
| `registration-receipt.json`, or a JSON file under `receipts/` | Original [registration receipt](#local-registration-receipt). Provenance capsules group receipts by the project file each receipt covers. |
| `onchain-verification.json`, or a JSON file under `verification-at-export/` | Saved [direct-RPC result](#direct-rpc-verification-output) from capsule creation. Run the included verifier for a fresh check. |
| `verification-input.json` | Inputs for verifying the registration in a single-file capsule. See the table below. |
| `provenance-capsule.json` | Tells the verifier where to find the attestation and which registrations to check. See the table below. |

| Field | Where it appears and what it means |
| --- | --- |
| `attestation` | In the provenance capsule index. Path to the run attestation relative to `project/`. |
| `registrations[]` | Registration checks included in the provenance capsule. Each entry contains `file` (relative to `project/`), `receipt` and `snapshot` (relative to the ZIP root), and `input` (the verification settings below). |
| `missingReceipts[]` | Referenced registrations without a bundled receipt. Each entry has a project-relative `file` and its `registryKey`. |
| `fileName` | Basename of the registered file. |
| `registry`, `directory` | Registry and Account Key Directory contract addresses. |
| `source-hash`, `hashScope` | Recorded SHA-512 and fingerprinting rule. The single-file capsule uses whole-file SHA-512. The provenance capsule records the scope for each registration. |
| `email` | Registration account email used to derive the account claim. |
| `transaction-hash`, `chainId`, `registryKey` | Transaction, network, and registration key to match. |
| `rpc-url` | Default public RPC endpoint for a supported network, when included. |
| `action`, `archivePath`, `registryKey` | Capsule creation result. These identify the operation, local ZIP path, and key of the primary registered file. |
| `registrationOrder` | Registration sequence review: `In order`, `Out of order`, or `Incomplete` when evidence is insufficient to confirm the complete sequence. Separate from file integrity and individual registration results. |
| `verifiedRegistrations`, `missingReceipts` | In the provenance capsule creation result, the count checked at export time and the referenced registrations that lack a bundled receipt. |

### Registration allowance fields

| Field | Meaning |
| --- | --- |
| `creditBalance` | Remaining credits held on the account. |
| `includedRemaining` | Registrations remaining within the monthly plan. |
| `overageRemaining` | Billable overage registrations still available this month. |
| `additionalRemaining` | Approved extra registrations still available this month. |
| `nextSource` | Where the next registration will be counted: `credit`, `included`, `overage`, `approved_additional`, or `null` when none is available. |
| `billingPeriod`, `overageRateChf` | Billing month and applicable per-registration overage rate in CHF, when provided. |

## Registration And Approval Responses

Follow the [registration guide](registration.md) to request approval, check
completion, and retain the receipt. The receipt is the durable record for
later verification.

## Device role codes

| Directory role code | Meaning |
| ---: | --- |
| `0` | None or unassigned |
| `1` | Approval |
| `2` | Pipeline |
| `3` | Delegated |

Receipts use role names. Device status output and prepared device-addition
requests can carry the numeric role. An encrypted CLI device key file holds
the key and its address. The Directory assigns the role to that address.

The Registry has its own numbering for **authorization mode**. In Registry
records, `1` means Delegated registration and `2` means account-approved
registration. Receipts show these modes as `delegated` and
`account-approved`.

The contract reference documents the underlying fields. [Account Key Directory data dictionary](https://github.com/squaredant/digitalownership-contracts/blob/v2.0.0-rc.1/contracts/AccountKeyDirectoryV2.data-dictionary.md) · [Registry data dictionary](https://github.com/squaredant/digitalownership-contracts/blob/v2.0.0-rc.1/contracts/DigitalOwnershipRegistryV2.data-dictionary.md)
