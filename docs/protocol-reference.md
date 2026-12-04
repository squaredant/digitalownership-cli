# CLI protocol reference

This is the CLI-facing reference: local key files, environment variables,
workflow artifacts, receipts, and direct-verifier parameters. The canonical
definition of V2 contract concepts—including `emailClaimHash`, device roles,
EIP-712 type hashes, contract storage, events, and errors—is the
[AccountKeyDirectoryV2 dictionary at the pinned V2 staging contract release](https://github.com/squaredant/digitalownership-contracts/blob/v2.0.0-staging.1/contracts/AccountKeyDirectoryV2.data-dictionary.md).
Do not maintain a second protocol definition here; this guide links to the
contract reference where a field belongs to the contracts.

## Hashing, signing, and encryption

These terms describe different protections. V2 uses all three, but for
different purposes.

| Operation | Where it happens | Input and output | Purpose |
| --- | --- | --- | --- |
| SHA-512 fingerprint | Locally on the Pipeline or Delegated device | Exact file bytes → 128-character fingerprint | Detects any byte-level change to the file. The file is not uploaded. |
| Keccak-256 commitments | Locally and reproducibly by verifiers | SHA-512 fingerprint → `sourceFingerprintCommitment`; normalized email → [`emailClaimHash`](https://github.com/squaredant/digitalownership-contracts/blob/v2.0.0-staging.1/contracts/AccountKeyDirectoryV2.data-dictionary.md#input-identity) | Produces the fixed-length public values used by the contracts without putting the raw SHA-512 or plaintext email on-chain. |
| EIP-712 device signatures | Locally in encrypted device-key files | Typed registration request → Pipeline, Delegated, and where required Approval signatures | Proves that the authorized device approved this exact request. A signature is publicly verifiable but does not disclose the private key. |
| Encryption of device private keys | Locally in the device-key file | Private key + local passphrase → encrypted `crypto` payload | Protects a stolen device-key file. The passphrase and unencrypted private key never leave the device. |

The original file is never encrypted for transmission because it is never sent
to the contract. Nor is an on-chain signature encrypted: public verification
requires a verifier to read the signed request and recover the signer address.

### Exact data in an account-approved Pipeline registration

For a reviewed Pipeline registration, the Pipeline device prepares and signs
this EIP-712 request for the configured V2 registry and chain:

| Field | Meaning | Sent to the contract? |
| --- | --- | --- |
| `sourceFingerprintCommitment` | Keccak-256 of the normalized SHA-512 file fingerprint | Yes |
| `emailClaimHash` | Keccak-256 of the normalized email claim string | Yes |
| `deviceAddress` | Public address of the Pipeline device | Yes |
| `nonce` | Next one-time account nonce | Yes |
| `deadline` | Unix expiry time for this request | Yes |
| Pipeline `deviceSignature` | Pipeline EIP-712 signature over every field above, bound to this registry and chain | Yes |
| Approval `approvalSignature` | Approval EIP-712 signature over the same commitment and account claim, plus the Pipeline address, nonce, and deadline | Yes |

The following data stays off-chain: the file bytes, filename and path, raw
SHA-512 fingerprint, plaintext email, device private keys, device passphrases,
pipeline credential, access token, internal request ID, credit balance, and
private archive path. The DigitalOwnership service needs the authenticated
account and request data to reserve a credit and relay the transaction, but it
does not need the source file.

The contract checks all of the following before writing a registration:

1. Both signatures recover to the request's declared Pipeline and Approval
   addresses under the V2 EIP-712 domain (correct chain and registry).
2. The key directory says the Pipeline address has the `Pipeline` role and the
   other address has the `Approval` role for the same `emailClaimHash`.
3. The two addresses differ, the request has not expired, and the nonce is the
   account's next unused nonce. The contract consumes the nonce, preventing a
   replay.
4. The registry key derived from the file commitment and email claim is not
   already registered.

An independent verifier recomputes the local SHA-512 and both Keccak-256
values from the file and claimed email, derives the registry key, and reads the
V2 contracts. No DigitalOwnership database, pipeline credential, private key,
or source-file upload is needed for that cryptographic check.

## What is public on-chain

V2 deliberately keeps the original file and the account email off-chain. The
blockchain is public, however: anyone can inspect the contract state, events,
and submitted transaction input. Do not treat hashes, public device addresses,
or signatures as confidential data.

### Registration registry

For every completed registration, `DigitalOwnershipRegistryV2` stores or emits
the following public values. The signed request values are additionally visible
in the registration transaction input:

| Public value | Why it is stored | Privacy implication |
| --- | --- | --- |
| `registryKey` | Deterministic lookup key for one file/account combination | Does not reveal the original file by itself. |
| `sourceFingerprintCommitment` | Keccak-256 commitment derived from the file's SHA-512 fingerprint; present in the registration transaction input and used to derive the stored `registryKey` | Lets a verifier prove an exact file match without placing the file or its raw SHA-512 in contract storage. |
| `emailClaimHash` | Deterministic hash of the normalized account email | The plaintext email is not stored, but someone who already knows or guesses an email can calculate its claim hash. Registrations using the same email claim are linkable. |
| `deviceAddress` | Pipeline or Delegated device that signed the registration | Publicly identifies the signing key, not a person's name. |
| `approvalDeviceAddress` | Separate Approval device for an account-approved registration; zero address for Delegated registrations | Shows whether a separate approval key signed the exact registration. |
| `KeyAdded.authorizedBy` | Approval device that added a non-initial device to the directory | Public device-lifecycle provenance. It is distinct from `approvalDeviceAddress`: a Delegated registration has no per-file Approval signature, but its Delegated device can still have been added by an Approval device. |
| `accountEpoch` | Account-key generation at the time of registration | Preserves the historic key lifecycle after recovery or rotation. |
| `registeredAt`, `authorizationMode`, `exists` | Registration time, whether it was Delegated or account-approved, and registration existence | Public evidence and verification context. |
| Transaction hash, block number, relayer/sender address, and event log | Normal public-chain transaction metadata | Anyone can inspect these through an explorer or RPC. |

The registration transaction input also includes the commitment, email claim,
device address, nonce, deadline, and one or two EIP-712 signatures. These are
publicly retrievable with the transaction. A signature proves control of a
public key for that exact request; it does not reveal the private key.

### Account-key directory

The `AccountKeyDirectoryV2` makes the following key-lifecycle facts public:

| Public value | Why it is stored |
| --- | --- |
| `emailClaimHash` | Pseudonymous account reference shared by its authorized device records. |
| Device addresses and roles | Which public keys were Approval, Pipeline, or Delegated devices. |
| Activation, expiry, revocation, and recovery times | Allows historical verification that a device was authorized when it signed. |
| Account epoch and epoch time window | Separates pre-recovery and post-recovery device generations. |
| Lifecycle nonces and lifecycle events | Prevents signature replay and records additions, revocations, recoveries, and contract succession. |
| Contract lifecycle state and successor address | Shows whether a directory or registry has been retired and where a successor was declared. |

### Never stored on-chain by V2

| Not on-chain | Where it stays instead |
| --- | --- |
| Original file bytes, images, filename, path, or archive location | The author's device or their chosen private evidence archive. |
| Raw SHA-512 file fingerprint | Local prepared request, local receipt, and private evidence archive. The contract receives only its Keccak-256 commitment. |
| Plaintext account email | DigitalOwnership service storage and local receipt only. It is not a blockchain field. |
| Device private keys, device passphrases, pipeline credential, API access token, or account sign-in session | Local encrypted device file, secret manager, or authenticated service session. They must never be submitted or logged. |
| Credit balance, payment data, and operational job IDs | DigitalOwnership service database. They are not part of the V2 contracts. |

Independent verification needs the exact file and the claimed email so it can
recalculate the SHA-512, commitment, email claim, and registry key. It then
reads the public contracts; it does not need the DigitalOwnership database.

### Environment variables

| Variable | Secret | Purpose |
| --- | --- | --- |
| `DIGITALOWNERSHIP_PIPELINE_CREDENTIAL` | Yes | Long-lived credential used only to obtain a short-lived access token |
| `DIGITALOWNERSHIP_PIPELINE_TOKEN` | Yes | Five-minute API access token; normally created by `digitalownership token` |
| `DIGITALOWNERSHIP_DEVICE_PASSPHRASE` | Yes | Encrypts and decrypts the local device-key file; never send it to DigitalOwnership |
| `DIGITALOWNERSHIP_V2_CHAIN_ID` | No | Chain ID of the V2 contracts |
| `DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS` | No | V2 account-key directory contract address |
| `DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS` | No | V2 registration registry contract address |
| `DIGITALOWNERSHIP_V2_RPC_URL` | No | Read-only RPC endpoint used for V2 status and preparation checks |
| `DIGITALOWNERSHIP_V2_DIRECTORY_EVENT_FROM_BLOCK` | No | Earliest block for independent device-lifecycle lookup. Set it to the directory deployment block in production. Verification then scans `InitialKeyAdded`, `KeyAdded`, and `AccountRecovered` in bounded 50,000-block chunks through the registration block. Without it, registration verification still succeeds, but lifecycle output explicitly reports that only a recent bounded range was searched. |
| `DIGITALOWNERSHIP_PIPELINE_API_URL` | No | Optional pipeline API ending in `/api/v1`. Omit only for the production default; set explicitly for staging, test, or self-hosted environments. |
| `DIGITALOWNERSHIP_ACCOUNT_URL` | No | Account page that reviews a first-device enrolment request; use the staging URL with Sepolia configuration |

### Output parameters

| Parameter | Purpose | Overwrite behavior |
| --- | --- | --- |
| `--out <path>` | Required reusable workflow artifact for V2 preparation, approval, and device lifecycle signing; also used by provenance commands for their declared artifact | CLI creates the file with exclusive creation and refuses an existing path. |
| `--result-out <path>` | Optional JSON record of any CLI command's final response | Checked before command execution; the CLI refuses an existing path, including before a transaction can be submitted. |
| `--confirm-sha512 <SHA-512>` | Explicit human confirmation needed before `v2 approve-registration` creates an Approval-device signature | Must exactly match the SHA-512 displayed by the prior `v2 review-registration` command. |

When both are used, they must be different paths.

### Direct on-chain verification

Follow the [verification guide](cli-manual.md#verify-a-registered-file).
The standalone script's `--help` lists the accepted flags. For historical
device-lifecycle enrichment in the CLI, see the environment table above.

### `deviceLifecycleStatus` values

This field explains how the device that signed the registered file entered the
account's public key history. It is not the same as per-file Approval.

| Status | Meaning | Effect on the confirmed file registration |
| --- | --- | --- |
| `added-by-approval` | An active Approval device signed the addition of the Pipeline or Delegated signing device. `deviceLifecycleApprovalDeviceAddress` identifies that key. | Strong normal lifecycle provenance. |
| `initial-account-key` | The signing device was the first Approval key enrolled for the account. | Valid; no earlier Approval device exists to report. |
| `account-recovery` | The signing device entered through the account-recovery path and a new account epoch. | Valid; the recovery event is the relevant provenance. |
| `history-range-not-searched` | No deployment/start block was configured, so only a bounded recent event range was searched. | File registration remains confirmed; full lifecycle origin is not claimed. |
| `history-event-not-found` | The configured complete event range was searched but no matching lifecycle event was found. | File registration remains confirmed, but investigate configuration, RPC history, or contract migration. |
| `rpc-history-unavailable` | The RPC endpoint could not provide the required historical directory events. | File registration remains confirmed; retry with another archival-capable RPC. |
| `registration-block-unavailable` | The public verification service could not establish the registration block used as the lifecycle lookup boundary. | File registration remains confirmed; public lifecycle enrichment was unavailable. |

For `account-approved` registrations, also read `approvalDeviceAddress`: that
is the distinct Approval device that signed the **exact file request**. For a
Delegated registration, `deviceLifecycleApprovalDeviceAddress` only shows who
authorized the Delegated key earlier; it does not mean the file received a
separate approval.

### Local device-key file

| Field | Meaning | Secret |
| --- | --- | --- |
| `version` | Device-file format version | No |
| `address` | Public Ethereum address derived from the device key | No |
| `crypto` | Encrypted private-key payload and encryption parameters | Yes — protected by the passphrase |

Never commit a device file, its passphrase, a pipeline credential, or an access
token. Use file permissions and a secret manager. GitHub Actions secrets are
appropriate for a deliberately Delegated automation key, not for an Approval
key.

### Prepared registration request

| Field | Meaning |
| --- | --- |
| `fingerprint.fileName` | Source filename shown for review; it is not used as cryptographic evidence |
| `fingerprint.documentFingerprint` | Lowercase hexadecimal SHA-512 of the exact file bytes |
| `fingerprint.hashAlgorithm` | `SHA-512` |
| `fingerprint.hashScope` | Rules used to fingerprint the file, normally `digitalownership-exact-file-v1` |
| `request.sourceFingerprintCommitment` | Keccak-256 commitment derived from the SHA-512 fingerprint; used on-chain |
| `request.emailClaimHash` | One-way claim derived from the normalized account email; raw email is not on-chain |
| `request.deviceAddress` | Pipeline or Delegated public signing address |
| `request.nonce` | One-time sequential value that prevents replay for that device |
| `request.deadline` | Unix seconds after which the request and signatures are invalid |
| `deviceSignature` | Pipeline or Delegated EIP-712 signature over the exact request |
| `registryKey` | Deterministic V2 lookup key for this fingerprint and account claim |

### Account approval file

| Field | Meaning |
| --- | --- |
| `approvalDeviceAddress` | Separate active Approval device that approved the request |
| `request` | Exact copied prepared request; it must byte-for-byte match the prepared file before submission |
| `approvalSignature` | Approval device EIP-712 signature over the exact commitment, Pipeline device, nonce, and deadline |
| `review` | Human review summary: filename, SHA-512, commitment, registry key, Pipeline device, expiry, chain, and registry |

### Device lifecycle result

| Field | Meaning |
| --- | --- |
| `deviceAddress` | The newly added or revoked device address. |
| `authorizingApprovalDeviceAddress` | The active Approval device that authorized this exact addition or revocation. It is public audit context, not an account email or private key. |
| `role` | Role assigned on addition: `approval`, `pipeline`, or `delegated`. |
| `emailClaimHash` | Non-plaintext account reference used by the V2 directory. |
| `directoryAddress`, `chainId`, `accountEpoch` | Exact lifecycle target and account generation. |
| `transactionHash`, `blockNumber` | On-chain lifecycle transaction evidence. |

A device-lifecycle result intentionally has no `registryKey`: it records an
account-directory change, not a file registration. Its `transactionHash` and
`blockNumber` are the durable public references. A file-registration receipt
contains the separate `registryKey` used to find that file registration.

### Device-addition workflow artifacts

| Field | Meaning |
| --- | --- |
| `request.emailClaimHash` | Deterministic claim for the account that will own the new device. It is not an email lookup service; the CLI derives it from the signed-in account email. |
| `request.authorizingDevice` | Existing active Approval-device address that must authorize this addition. |
| `request.newDevice` | Public address of the prospective Approval, Pipeline, or Delegated device. |
| `request.newDeviceExpiresAt` | Unix expiry for the device itself; `0` means no device-expiry time was requested. |
| `request.role` | Requested immutable role: `1` Approval, `2` Pipeline, or `3` Delegated. |
| `request.nonce` | Account lifecycle sequence value. Once a lifecycle request succeeds, another request using the old value is stale. |
| `request.deadline` | Unix time after which this prepared request cannot be authorized or relayed. |
| `newDevicePossessionSignature` | EIP-712 signature by the prospective device over every request field. It proves that the holder of the new private key accepted this exact account, role, Approval address, nonce, and expiry. Changing any signed field makes signature recovery produce a different address or fail. |
| `authorizingDeviceSignature` | EIP-712 signature by the active Approval device over that same exact addition request. It appears only after `device approve-add` or browser approval. |

### Local registration receipts

See the [receipt data dictionary](receipt-schema.md) for the local record and
verification fields.

### `device status` output

| Field | Meaning |
| --- | --- |
| `deviceAddress` | Public address derived from the local key file. This is the value used as `--approval-device-address` when another device is added. |
| `emailClaimHash` | Deterministic public claim derived from the authenticated account email. It must match the claim in every related device request. |
| `directoryAddress`, `chainId` | The exact V2 directory and chain queried. A key can be active on a different staging deployment but inactive on this one. |
| `accountEpoch` | Account lifecycle generation. Recovery creates a later epoch and retires the prior generation's devices. |
| `active` | Whether this address currently has any active V2 role for this account on the displayed directory. |
| `role`, `roleName` | Immutable active role: `1`/`Approval`, `2`/`Pipeline`, `3`/`Delegated`, or `0`/`Unassigned`. |
| `statusExplanation` | Human-readable next-step guidance. An inactive key cannot approve, add, revoke, or register. |

Before `device prepare-add`, the CLI now checks that the supplied
`--approval-device-address` is active with the Approval role for the same
authenticated account and configured directory. It refuses to create a request
that an inactive Approval device could never approve.

## Device setup options and limits

Most accounts activate their first Approval device in the browser. To create
a first Approval key on a CLI host after business review, set the staging
account URL when applicable and configure the Directory and chain ID from
the [CLI setup](cli-manual.md#install-and-connect):

```bash
export DIGITALOWNERSHIP_ACCOUNT_URL='https://stagingdigitalownership.squaredant.com/account'
digitalownership device create --device-file "$HOME/.digitalownership/approval-device.json"
digitalownership device enroll --account --device-file "$HOME/.digitalownership/approval-device.json"
```

Open the returned review URL using the account email and complete the
operator-reviewed enrollment. Check the device with `device status` after
activation. For a second key, use the [device addition workflow](v2-device-signing.md#2-create-and-authorize-another-device).

The service limits active devices and lifecycle changes per account. The
default caps are eight active devices overall, up to two Approval, four
Pipeline, and four Delegated devices, with six relayed lifecycle operations
per rolling 24 hours. Contact support if your workflow needs different limits.
