# V2 Device Signing

V2 lets an account authorize specific local signing devices rather than relying
on one shared server-side account signer. The original file stays on the device
or pipeline that handles it. DigitalOwnership receives signed public requests,
not the source file or a device private key.

## Current deployment status

V2 is currently a staging protocol. Use the Arbitrum Sepolia directory and
registry, a staging DigitalOwnership account, staging credits, and a Sepolia
RPC endpoint. Do not configure V2 production addresses, production credentials,
or production GitHub environments until the production security review and
Arbitrum One deployment are complete.

For CLI enrolment on staging, also set the staging account-page URL. Otherwise
the CLI intentionally falls back to the production account page:

```bash
export DIGITALOWNERSHIP_ACCOUNT_URL='https://stagingdigitalownership.squaredant.com/account'
```

## Choose the right role

| Role | Holder | Registration rule | Best for |
| --- | --- | --- | --- |
| `Approval` | Account holder | Cannot register a file itself | Reviewing Pipeline requests; adding and revoking devices |
| `Pipeline` | Controlled build or editorial system | Needs a separate Approval-device signature for every file | Releases, reports, model checkpoints, or other work requiring human sign-off |
| `Delegated` | Narrow, monitored automation | Can register without per-file approval | A defined automated release gate after the account holder deliberately accepts that risk |

Keep the Approval key on a separate device from the Pipeline key. A Delegated
key is not a convenience version of a Pipeline key: it is an explicit decision
to allow unattended registrations.

## Browser authorization for CLI devices

An account holder can authorize a CLI-created `Pipeline`, `Delegated`, or
second `Approval` device from the DigitalOwnership account page. This avoids
putting the Approval key or its passphrase on the CLI or pipeline host.

1. On the prospective CLI host, run `digitalownership device create` and
   `digitalownership device prepare-add` as shown below. The resulting JSON
   contains only the proposed public address and its proof of possession.
2. On the account-holder browser, sign in at `/account`, open **Authorize a
   CLI or pipeline device**, enter the browser Approval-key passphrase, and
   select the prepared JSON.
3. Review the proposed role, public address, Approval address, and expiry.
   Select **Authorize device** only if they are expected.
4. The service relays the two signatures to the V2 directory. No registration
   credit is spent. The CLI host can then run `digitalownership device status`
   against its own local key.

The CLI host needs the account holder's public Approval-device address when it
prepares the request. The account page can display it with **Show this
browser's Approval address**. A prepared request expires; creating a new one
is safe and does not create or replace a device by itself.

## First Approval device: browser or CLI

An email sign-in creates or accesses the DigitalOwnership account. A first
Approval device is then activated by one of two routes:

1. **Browser route:** create an Approval device in the account page, choose a
   backup passphrase, and download its encrypted backup.
2. **CLI route:** run `digitalownership device create`, then
   `digitalownership device enroll --account`. The first command creates only
   an encrypted local key. The second command signs a short-lived request and
   opens an account-review URL; approving that URL activates the new key for
   the signed-in account.

For a second Approval device today, create a dedicated CLI key on the other
machine and have an existing active Approval device authorize it. Restoring an
encrypted browser backup restores the same Approval key; it does not create a
second independent browser-held key. Do not copy a private key between devices
merely to avoid authorization.

## Who can manage a device?

The place where a device was created does **not** determine where it can be
managed. What matters is the active `Approval` private key used to sign the
lifecycle request. The target device's private key is not needed to revoke it.

```mermaid
flowchart TB
    Target[Pipeline or Delegated device<br/>to be added, replaced, or revoked] --> Request[Lifecycle request<br/>target address and requested role]
    Browser[Active browser Approval key] --> BrowserFlow[Account page<br/>unlock and sign lifecycle request]
    Cli[Active CLI Approval key] --> CliFlow[CLI<br/>sign lifecycle request]
    BrowserFlow --> Request
    CliFlow --> Request
    Request --> Directory[V2 Account Key Directory<br/>records public lifecycle event]
```

An active Approval device authorizes the lifecycle action. A Pipeline or
Delegated device is only the target of that action: it can be added, replaced,
or revoked; it cannot authorize its own lifecycle change.

### Revocation does not cascade

Revoking an Approval device prevents that public key from authorizing future
device-lifecycle actions and future per-file Pipeline approvals. It does not
revoke a Pipeline or Delegated device that the Approval device previously
added. Revoke each registration device separately if it must stop registering.
Historic additions, approvals, and registrations remain independently
verifiable after either device is revoked.

Examples:

- A WordPress Pipeline key, CLI Pipeline key, or GitHub Actions Delegated key
  can all be revoked from the account page when the account holder has an
  unlocked browser Approval device.
- The same target devices can instead be managed with the CLI when the account
  holder has a separate active CLI Approval key.
- A browser Approval key is restored in a browser from its encrypted backup;
  it is deliberately not imported into the CLI by copying or rewriting the
  backup file.
- Do not revoke the last active Approval device. Add and test a replacement
  Approval device first.

## Service-paid gas guardrails

V2 device enrolment, addition, and revocation are relayed transactions. To
protect the service-funded gas wallet, the service applies these defaults per
account on a rolling 24-hour basis:

| Guardrail | Default |
| --- | ---: |
| Active devices, total | 8 |
| Active Approval devices | 2 |
| Active Pipeline devices | 4 |
| Active Delegated devices | 4 |
| Relayed lifecycle transactions in 24 hours | 6 |

The limit is checked immediately before relay. It applies to first-device
enrolment, device additions, and revocations; it does not consume registration
credits. It deliberately constrains only service-relayed transactions, because
an independently broadcast transaction cannot spend the service relayer's gas.

DigitalOwnership applies service-side limits to active devices and lifecycle
changes to protect relayer capacity. Per-account changes are reviewed
operational policy, not part of the public CLI protocol documentation.

## Account-approved pipeline flow

```mermaid
flowchart TD
    A[Pipeline creates file] --> B[Pipeline calculates SHA-512 locally]
    B --> C[Pipeline signs a prepared request]
    C --> D[Account holder reviews file and SHA-512]
    D --> E[Approval device signs that exact request]
    E --> F[Pipeline submits both signatures]
    F --> G[One credit reserved and transaction relayed]
    G --> H[Receipt event confirms registration]
    H --> I[Original file and local receipt retained privately]
```

The Approval signature covers the file fingerprint commitment, account claim,
Pipeline address, Pipeline nonce, expiry, chain, and registry. It cannot be
reused for a different file, account, Pipeline key, registry, chain, or later
request.

## Commands

```bash
# Account holder, once: create and enrol an Approval device.
export DIGITALOWNERSHIP_DEVICE_PASSPHRASE='store-this-in-a-local-secret-manager'
digitalownership device create --device-file ~/.digitalownership/approval-device.json
digitalownership device enroll --account --device-file ~/.digitalownership/approval-device.json

# Pipeline host, once: create a distinct device and request its role.
digitalownership device create --device-file ~/.digitalownership/pipeline-device.json
digitalownership device prepare-add --account --role pipeline \
  --approval-device-address 0xYOUR_APPROVAL_DEVICE \
  --device-file ~/.digitalownership/pipeline-device.json \
  --out ./prepared-device-add.json

# Account holder: approve that exact new Pipeline address and role.
digitalownership device approve-add ./prepared-device-add.json --account \
  --device-file ~/.digitalownership/approval-device.json \
  --out ./approved-device-add.json

# Trusted pipeline host: relay the already signed lifecycle request.
digitalownership device submit-add ./approved-device-add.json --account \
  --result-out ./added-pipeline-device-result.json
```

`device create` creates the first Approval private key locally, so developers
can keep that key outside browser storage. `device enroll` still opens the
account page for the email-authenticated bootstrap authorization; it cannot be
completed entirely from the CLI. This prevents an arbitrary local key from
becoming the first key for another account. Non-technical users can instead
create their first Approval device entirely through the account page.

For each reviewed registration:

```bash
# Pipeline host: creates a portable request; does not upload the file.
digitalownership v2 prepare-registration ./out/report.pdf --account \
  --device-file ~/.digitalownership/pipeline-device.json \
  --out ./prepared-registration.json

# Account holder: inspect the source file independently. This command prints
# the review only; it does not sign or create an approval artifact.
digitalownership v2 review-registration ./prepared-registration.json

# After independently calculating and matching the displayed SHA-512, sign the
# exact request. The confirmation must be the SHA-512 shown by the review.
digitalownership v2 approve-registration ./prepared-registration.json --account \
  --device-file "$HOME/.digitalownership/approval-device.json" \
  --confirm-sha512 <SHA-512_SHOWN_DURING_REVIEW> \
  --out ./account-approval.json

# Pipeline host: submits both signatures and archives only a file that still
# has the approved SHA-512 fingerprint.
digitalownership v2 submit-registration ./prepared-registration.json --account \
  --approval-file ./account-approval.json --wait \
  --file ./out/report.pdf --archive-dir ./private-evidence/reports \
  --result-out ./completed-registration-result.json
```

Prepared and approval JSON files contain public requests and signatures, not
private keys. Treat them as sensitive workflow material anyway: they reveal
the fingerprint, device addresses, expiry, and intended registration.

Signature-producing commands require `--out`. `review-registration` does not
sign or write a file. The CLI writes each workflow artifact itself
with exclusive creation and stops if that path already exists. Do not replace
`--out` with shell redirection: `>` can erase an older JSON file before the
CLI begins.

Use `--result-out ./result.json` for any command response that should also be
retained, including completed registration and lifecycle results. It uses the
same no-overwrite protection and is checked before the command can submit a
transaction or spend a credit.

## V2 CLI data dictionary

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

### Direct on-chain verifier parameters

`digitalownership-verify-onchain.js` is included with each GitHub Actions
evidence bundle. Its checked-in source is
`digitalownership-w3/public/downloads/digitalownership-verify-onchain.js` in
the private repository. A deployed runtime that includes the file also serves
it from `/downloads/digitalownership-verify-onchain.js`; a missing URL means
that runtime predates the file and is not a verifier failure. The script needs
only public information. It never contacts the DigitalOwnership API and never
receives the original file or a private key. Calculate the local SHA-512 first,
for example on macOS:

```bash
SOURCE_HASH="$(shasum -a 512 ./retained-file.zip | awk '{print $1}')"
npm install --no-save --package-lock=false ethers
node ./digitalownership-verify-onchain.js \
  --rpc-url 'https://sepolia-rollup.arbitrum.io/rpc' \
  --registry "$DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS" \
  --directory "$DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS" \
  --source-hash "$SOURCE_HASH" \
  --email 'account@example.test'
```

| Parameter | Required | Meaning |
| --- | --- | --- |
| `--rpc-url <URL>` | Yes | JSON-RPC endpoint for the chain containing the V2 contracts. |
| `--registry <address>` | Yes | V2 registry contract address. |
| `--directory <address>` | Yes | V2 Account Key Directory contract address used by that registry. |
| `--source-hash <SHA-512>` | Yes | 128-character SHA-512 fingerprint calculated locally from the exact file. |
| `--email <email>` | Yes | Claimed account email, normalized locally to derive the public email claim and registry key. It is not sent to a DigitalOwnership API. |
| `--expected-registry-key <bytes32>` | No, recommended | Registry key recorded in the receipt. The script stops if it differs from the key derived from the supplied hash and email. |
| `--transaction-hash <hash>` | No, recommended | Registration transaction from the receipt. It fixes the upper block boundary for historic device-lifecycle lookup and reports transaction confirmation data. |
| `--directory-event-from-block <number>` | No, recommended in production | Account Key Directory deployment block. This searches complete relevant key history in bounded 50,000-block calls. Do not use `0` in production unless the actual deployment block is unavailable; `0` is appropriate only for test networks or exceptional recovery checks. |

The verifier's core result remains valid if lifecycle history is unavailable.
In that case it emits a `deviceLifecycleStatus` and a human-readable
`deviceLifecycleReason`; it does not report a guessed Approval-device origin.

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

### Local V2 receipt

| Field | Meaning |
| --- | --- |
| `documentHash` | Local SHA-512 fingerprint of the retained file |
| `registryKey` | On-chain V2 lookup key |
| `registrationMethod` | `v2_account_approved` or `v2_delegated_device` |
| `authorizationMode` | `account-approved` or `delegated`; a reader can see whether a separate Approval device was required |
| `authorizationDeviceAddress` | Public V2 device that authorized the registration: the Pipeline device for `account-approved`, or the Delegated device for `delegated` |
| `authorizationDeviceRole` | Role of the authorizing device: `pipeline` or `delegated` |
| `approvalDeviceAddress` | Public address of the separate Approval device; present for an account-approved registration |
| `deviceLifecycleApprovalDeviceAddress` | Optional Approval device that added the Pipeline or Delegated device to the directory. This is lifecycle provenance, not per-file approval. |
| `deviceLifecycleTransactionHash`, `deviceLifecycleBlockNumber` | Optional public device-lifecycle event location returned by verification tooling. |
| `contract`, `chainId`, `network` | Exact on-chain registration target |
| `transactionHash`, `blockNumber`, `logIndex` | Coordinates of the on-chain registration event |
| `transactionStatus` | `confirmed-success` only when a mined `DocumentRegistered` event was decoded |
| `requestId` | V2 registration job UUID; use it unchanged with `v2 archive-registration --request-id` |
| `accountEmail` | Local operational metadata; keep the receipt private if the email is sensitive |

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

## Expiry and verification

Prepared registration requests currently expire after ten minutes. Expiry
spends no credit. Create a new prepared request, have it approved again, and
submit the replacement. A completed registration consumes one credit; a
rejected, expired, or never-submitted request does not.

If the source file is modified after approval, its SHA-512 changes and the
final `--file` archive check rejects it. Prepare and approve the revised file.

If a request completed before you supplied `--file`, do not submit it again.
Archive the original file later by retrieving its completed request ID; this
does not relay a transaction or spend another credit:

```bash
digitalownership v2 archive-registration ./out/report.pdf --account \
  --request-id <completed-request-id> \
  --archive-dir ./private-evidence/reports
```

Use a durable, access-controlled `--archive-dir`. The CLI rejects its default
archive location when the source file itself is in a temporary directory such
as `/tmp`; temporary storage is not evidence retention. If every exact copy of
the original file is lost, the on-chain record remains readable but nobody can
recalculate its fingerprint or prove which bytes it recorded.

```bash
digitalownership verify ./private-evidence/reports/report.<key>.registered.pdf \
  --email publications@example.org
```

The verifier recomputes the file SHA-512 and derives the registry key from the
claimed email. It reads public V2 contracts through the configured RPC; it does
not need a device key, pipeline credential, account token, or DigitalOwnership
database.

