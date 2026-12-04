# DigitalOwnership CLI manual

[Back to the CLI quick start](../README.md)

DigitalOwnership CLI fingerprints a file on your machine, registers that
fingerprint through a DigitalOwnership account, and verifies the same file
later. Original files are never uploaded during registration. This is the V2
CLI for controlled provenance workflows and authorized automation.

It is intended for individual files, controlled workflows, and build or data
pipelines where an independently verifiable record of a specific version is
useful.

## What It Does

- Calculates a SHA-512 fingerprint locally.
- Registers the fingerprint on the configured public registry.
- Creates a local archive and JSON receipt for registered files.
- Verifies a supplied file against the registry later.
- Supports account-approved pipeline registrations and explicitly delegated
  unattended registrations.

A successful verification concerns the bytes of the file presented for
verification. The receipt is useful evidence and operational metadata, but it
is not required to verify the file registration.

## Start here: devices, roles, and file registration

Every account uses local signing devices. Each device has one immutable role:

| Role | What it is for | Can register a file alone? |
| --- | --- | --- |
| **Approval** | Account-holder control: adds/revokes devices and approves reviewed registrations. | No |
| **Pipeline** | A team or build system that prepares a precise file-registration request. | No — a separate Approval device signs each file request. |
| **Delegated** | A narrowly scoped unattended automation key. | Yes — use only when automatic registration is intentionally accepted. |

```mermaid
flowchart LR
    A[Approval device<br/>account holder] -->|authorizes once| P[Pipeline device]
    A -->|authorizes once| D[Delegated device]
    P -->|prepares exact file request| A
    A -->|approves reviewed request| R[V2 registry]
    D -->|registers unattended files| R
```

Most teams should begin with an Approval device and one reviewed Pipeline
device. The quick start below creates those devices, registers a file, retains
its receipt, and verifies it. Use Delegated automation only after that basic
workflow is understood and tested.

For specialist workflows, see [GitHub Actions release evidence](../examples/github-actions/README.md)
and [provenance for software and model runs](model-provenance.md).

## Quick Start

### 1. Install

The CLI currently runs from this repository.

```bash
git clone https://github.com/squaredant/digitalownership-cli.git
cd digitalownership-cli
npm ci
npm link
digitalownership --help
```

`npm link` makes the local `digitalownership` command available on your
terminal `PATH`. To remove that link later:

```bash
npm unlink -g @squaredant/digitalownership-cli
```

This removes only the terminal command link. It does not delete the cloned
repository or revoke a DigitalOwnership pipeline integration.

### 2. Create a pipeline integration and configure V2

V2 is currently staging-only. Sign in to
[staging DigitalOwnership](https://stagingdigitalownership.squaredant.com/account),
open **Developer tools**, and create a pipeline integration. Store its
credential in the environment that runs the CLI. Do not commit it to source
control.

```bash
# Put the long-lived settings in .env (and add .env to .gitignore).
set -a
source .env
set +a

# Obtain a short-lived access token when the pipeline starts.
export DIGITALOWNERSHIP_PIPELINE_TOKEN="$(digitalownership token | jq -r '.accessToken')"
```

`digitalownership v2 register` uses an existing
`DIGITALOWNERSHIP_PIPELINE_TOKEN` first. If it is absent and the long-lived
credential is available, the CLI obtains a five-minute token automatically;
if the service rejects a token as expired, it obtains one replacement and
retries. Export one token in the parent shell or CI job before a short batch so
concurrent child processes reuse it instead of each minting their own token.
Commands such as `digitalownership balance` require a current token explicitly.

Example `.env` contents:

```dotenv
DIGITALOWNERSHIP_PIPELINE_CREDENTIAL='do_pi_...'
DIGITALOWNERSHIP_PIPELINE_API_URL='https://stagingdigitalownership.squaredant.com/api/credit/api/v1'
DIGITALOWNERSHIP_ACCOUNT_URL='https://stagingdigitalownership.squaredant.com/account'
DIGITALOWNERSHIP_V2_CHAIN_ID='421614'
DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS='<directoryAddress from preflight>'
DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS='<registryAddress from preflight>'
DIGITALOWNERSHIP_V2_RPC_URL='https://sepolia-rollup.arbitrum.io/rpc'
```

`DIGITALOWNERSHIP_PIPELINE_API_URL` selects the DigitalOwnership API service.
Omit it only when using the standard production service. Set it explicitly for
staging or self-hosted services. The URL must end in `/api/v1`.

The account connected to the integration supplies the registration identity
and credits. Use a durable shared account where appropriate, for example
`publications@example.org`, rather than an individual employee account.

### 3. Enrol your browser Approval device first

Sign in to your DigitalOwnership account and complete business onboarding.
Create your first Approval device in the browser when setup becomes available.
Download its encrypted backup and store it separately from the passphrase.
After DigitalOwnership confirms activation, unlock the browser device and
check that it is active.

Use this browser-first setup even if you plan to use the CLI. Add a separate
CLI Approval device only if you want to sign approvals from the terminal.
The current browser setup creates the account's first device, so an existing
CLI-first account cannot use it to add a second browser Approval device.

#### Add a CLI Approval device if needed

On the CLI machine, set `DIGITALOWNERSHIP_DEVICE_PASSPHRASE` securely to the
passphrase for the new CLI key. Copy the public address of the active browser
Approval device from the account page. With the CLI connected to the same account:

```bash
digitalownership device create \
  --device-file "$HOME/.digitalownership/approval-device.json"

digitalownership device prepare-add --account --role approval \
  --approval-device-address "0xYOUR_BROWSER_APPROVAL_ADDRESS" \
  --device-file "$HOME/.digitalownership/approval-device.json" \
  --out ./prepared-cli-approval.json
```

On the account page, unlock the browser Approval device and upload
`prepared-cli-approval.json` under **Add a WordPress, CLI, or pipeline
device**. Review the proposed **Approval** role and public address, authorize
the device, and download the signed JSON. Use the actual downloaded filename
in the next command.

```bash
digitalownership device submit-add ./approved-cli-approval.json --account \
  --result-out ./cli-approval-activation.json

digitalownership device status --account \
  --device-file "$HOME/.digitalownership/approval-device.json"
```

Confirm `"active": true` and `"roleName": "Approval"`. Both devices remain
active in the same account epoch. Keep each device's key and passphrase
private. Restoring a browser backup restores that browser key.

Continue with [Add a pipeline device](#add-a-pipeline-device), then use
[Approval-required pipeline registrations](#approval-required-pipeline-registrations)
for normal reviewed work. For unattended automation, follow [Add a Delegated
device](#add-a-delegated-device) explicitly.

The complete workflow diagram, command guide, and V2 client data dictionary
are in [V2 device signing](v2-device-signing.md).

For a release-triggered, unattended provenance record, continue with the
[GitHub Actions Delegated-device template](../examples/github-actions/README.md).

### What a V2 pipeline registration reveals

The original file is **not uploaded to DigitalOwnership or the blockchain**.
The pipeline calculates its SHA-512 fingerprint locally, then converts that
fingerprint into a fixed-length on-chain commitment. For a reviewed Pipeline
registration, the Pipeline device signs the commitment and the separate
Approval device signs the same request. The contract verifies both public
addresses, their current roles, the account claim, one-time nonce, expiry,
chain, and registry before recording the registration.

This is signing, not encryption: the blockchain receives public hashes,
public device addresses, and signatures; it cannot decrypt them into the file,
email address, or either private key. The exact fields and checks are listed
in [What is public on-chain](v2-device-signing.md#what-is-public-on-chain).

## Roles and secure registration workflows

### Device roles and separation of duties

Each V2 device receives one immutable on-chain role. The numeric value appears
in `digitalownership device status`; it is not a permission chosen by a CLI
flag at registration time.

| Role | Status value | Intended holder | Can do | Cannot do |
| --- | ---: | --- | --- | --- |
| `Approval` | `1` | Account holder or controlled approval device | Add or revoke devices; approve an exact Pipeline registration | Register a file directly; change a device's role in place |
| `Pipeline` | `2` | Build system, team workflow, or controlled service | Fingerprint and sign an exact registration request | Register without a separate Approval-device signature |
| `Delegated` | `3` | Narrow, monitored unattended automation | Register directly without per-file approval | Add or revoke devices; become an Approval device |

The first enrolled key is an `Approval` device. To change a role, add a new
key with the intended role and revoke the former key. Keep an Approval device
separate from the Pipeline machine whenever one person or team should review
what another system submits.

The registry enforces these roles on-chain. A modified CLI or a stolen Pipeline
key cannot make a direct registration: a Pipeline signature is accepted only
alongside a distinct active Approval-device signature over the same file
commitment, nonce, and deadline. A `Delegated` device is therefore an explicit
choice for unattended automation, not a shortcut for a Pipeline device.

### Example V2 setups

Choose one setup per workload. Both begin with an account holder's separate
Approval device.

| Setup | Keys on the automation host | Per-file account-holder action | Suitable for |
| --- | --- | --- | --- |
| **Delegated automation** | One `Delegated` device | None after the one-time device authorization | Narrow, monitored release gates and high-volume jobs where automatic registration is explicitly accepted |
| **Approval-required pipeline** | One `Pipeline` device | Approves every exact file fingerprint | Reports, model releases, editorial work, and any process where a responsible person must sign off |

```mermaid
flowchart TD
    A[Approval device]

    A -->|authorizes once| D[Delegated device]
    D -->|registers files| R[V2 registry]

    A -->|authorizes once| P[Pipeline device]
    P -->|prepares exact file request| F[Prepared file fingerprint]
    A -->|approves exact fingerprint| S[Approval signature]
    F --> T[Pipeline submits both signatures]
    S --> T
    T --> R
```

Keep the Pipeline credential and automation key in that
host's secret store. Keep the Approval key on the account holder's separate
device. The credential does not replace an Approval signature.

### Browser approval alternative

The account holder does not need the CLI to authorize a newly prepared
`Pipeline`, `Delegated`, or additional `Approval` device. After the host runs
`digitalownership device prepare-add`, the account holder can sign in at the
DigitalOwnership account page, open **Authorize a CLI or pipeline device**,
upload the prepared JSON, review the role and addresses, and select
**Authorize device** with their browser Approval key. No registration credit is
spent for this lifecycle transaction. The CLI host then confirms its own key
with `digitalownership device status --account --device-file <key-file>`.

The CLI host needs the public browser Approval-device address while preparing
the request. The account page reveals it after the account holder enters their
local browser-key passphrase and selects **Show this browser's Approval
address**.

### Check readiness before signing

Run `digitalownership v2 preflight --account` to see the available credits
and monthly allowance, the next allowance source, contract status, and the
Registry relayer's funding check. `prepare-registration` and `register`
also run this check and discover their contract addresses from the service.
If you supply explicit addresses or a chain ID, they must agree with the
service. Keep the V2 RPC URL configured for local signing.

To also check a local registration key against the current Directory, run:

```sh
digitalownership v2 preflight --account \
  --device-file ./pipeline-device.json --role pipeline
```

Use `--role delegated` for unattended registration. Omit `--role` to accept
either registration role. The CLI unlocks the key locally with
`DIGITALOWNERSHIP_DEVICE_PASSPHRASE` and reports `ready: false` if the key is
inactive or has the wrong role. If the Directory was replaced, authorize the
device on the new Directory before retrying. `prepare-registration` requires
a Pipeline key and `register` requires a Delegated key, using the same key file
they will sign with.

Preflight does not reserve allowance. The gas check uses a 500,000-unit
budget at the current fee cap. Actual fees and available allowance can change
before submission.

### Which commands need contract addresses?

**Registry** means `DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS`. **Directory**
means `DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS`.

| Command | Address settings |
| --- | --- |
| `v2 preflight`, `v2 prepare-registration`, `v2 register` | Discover both from the configured API. If you set either explicitly, `prepare-registration` and `register` require it to match the service. |
| `device enroll`, `device status`, `device prepare-add`, `device approve-add`, `device revoke` | Set the Directory and `DIGITALOWNERSHIP_V2_CHAIN_ID`. |
| `device create`, `device submit-add`, `device submit-revoke` | No address settings required. |
| `v2 review-registration`, `v2 request-approval`, `v2 approve-registration`, `v2 submit-registration`, `v2 archive-registration` | Set both addresses and `DIGITALOWNERSHIP_V2_CHAIN_ID`. The current CLI requires these settings even for steps that read or forward a request. |
| `verify` for direct V2 verification | Set both addresses, the chain ID, and `DIGITALOWNERSHIP_V2_RPC_URL`. For historical evidence, take the addresses and chain ID from the original receipt. |
| `v2 create-time-capsule` | Reads both addresses from the receipt. If an older receipt lacks the Directory, set the Directory address used by that registration. |

After cutover, run `digitalownership v2 preflight --account` to find the
current addresses. Update any explicit pins used for new workflows. Keep
the original addresses alongside historical evidence so it can be checked
against the contracts that recorded it.

### Package a completed registration

Use the registered original or its unchanged archived copy and the matching
local V2 receipt. You can run this immediately after registration or later.
The capsule accepts whole-file receipts, including the PDF-specific scope.
Stable document-content Office receipts require a different fingerprint check.

```sh
digitalownership v2 create-time-capsule ./report.pdf \
  --receipt ./report.digitalownership.json \
  --out ./report.time-capsule.zip
```

Set `DIGITALOWNERSHIP_V2_RPC_URL` or pass `--rpc-url` for the receipt's
network. If the receipt omits the Directory, set
`DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS`. The CLI checks the
exact-file SHA-512, registry entry, historical authorization, and confirmed
transaction before writing the ZIP. It refuses an existing output path.
The command uses no account credential or registration credit.

The ZIP includes the original bytes, receipt, direct-RPC verification
snapshot, reusable verifier, and a guide to online, CLI, and independent
verification. Keep it private when the file or account email is sensitive.
For direct verification later, extract the capsule and run:

```sh
npm install --no-save ethers@6
node digitalownership-verify-onchain.js --capsule
```

The verifier hashes the extracted file and checks the Registry again. The
saved snapshot documents the checks at packaging time. For Arbitrum One and
Arbitrum Sepolia, the generated README includes copy-paste verification
commands and the capsule includes a public RPC default. Your packaging RPC
URL remains private. For another chain, set `DIGITALOWNERSHIP_V2_RPC_URL`
before running the generated commands. Capsule creation holds the source file
and ZIP in memory.

### Add a pipeline device

The account holder should keep their `Approval` device key separate from the
pipeline. On the prospective pipeline host, create a new encrypted device key
and prepare its addition. This creates a local proof-of-possession signature;
it does not upload the private key.

`device prepare-add --account` reads the linked account identity, so set
`DIGITALOWNERSHIP_PIPELINE_CREDENTIAL` (or a current
`DIGITALOWNERSHIP_PIPELINE_TOKEN`) before running it.

```bash
# Pipeline host: create a distinct local device key once.
digitalownership device create \
  --device-file ~/.digitalownership/pipeline-device.json

# Pipeline host: request the Pipeline role from the Approval device address.
digitalownership device prepare-add --account --role pipeline \
  --approval-device-address 0xYOUR_APPROVAL_DEVICE_ADDRESS \
  --device-file ~/.digitalownership/pipeline-device.json \
  --out ./prepared-device-add.json

# Account-holder device: inspect the new address and role, then approve it.
digitalownership device approve-add ./prepared-device-add.json --account \
  --device-file ~/.digitalownership/approval-device.json \
  --out ./approved-device-add.json

# Any trusted machine with the account pipeline credential can relay both signatures.
# No registration credit is spent for this key-lifecycle transaction.
digitalownership device submit-add ./approved-device-add.json --account \
  --result-out ./added-pipeline-device-result.json

# Pipeline host: confirm this exact local key is active with role 2.
digitalownership device status --account \
  --device-file "$HOME/.digitalownership/pipeline-device.json"
```

The prospective device and the Approval device must be different. A role cannot
change in place: add a replacement device with the intended role, move the
workload, then revoke the old key. Do not put a device key file or passphrase
in Git, CI logs, or a shared `.env` file.

`submit-add` and `submit-revoke` require `--result-out`. This writes a new,
non-overwriting lifecycle-result JSON with the device address, authorizing
Approval address, transaction hash, and block number. A lifecycle result has
no `registryKey`, because it changes device authorization rather than
registering a file.

### Add a second Approval device

Keep at least two Approval devices when practical: for example, one held by
the account owner and one recovery device kept separately. An active Approval
device must authorize the new device; the new key itself never leaves its
machine.

```bash
# New approval machine: create its own encrypted local key.
digitalownership device create \
  --device-file ~/.digitalownership/second-approval-device.json

# New approval machine: create a request naming an already-active Approval address.
digitalownership device prepare-add --account --role approval \
  --approval-device-address 0xEXISTING_ACTIVE_APPROVAL_ADDRESS \
  --device-file ~/.digitalownership/second-approval-device.json \
  --out ./prepared-second-approval-device.json

# Existing Approval device: authorize that exact new public key.
digitalownership device approve-add ./prepared-second-approval-device.json --account \
  --device-file ~/.digitalownership/approval-device.json \
  --out ./approved-second-approval-device.json

# Trusted relay: add the key on-chain. This does not spend a registration credit.
digitalownership device submit-add ./approved-second-approval-device.json --account \
  --result-out ./added-second-approval-device-result.json
```

The new device can confirm its role with `digitalownership device status
--account --device-file ~/.digitalownership/second-approval-device.json`.

To revoke a device, the Approval device signs the exact target and a trusted
machine relays it:

```bash
digitalownership device revoke --account \
  --device-address 0xDEVICE_TO_REVOKE \
  --device-file ~/.digitalownership/approval-device.json \
  --out ./prepared-device-revocation.json

digitalownership device submit-revoke ./prepared-device-revocation.json --account \
  --result-out ./revoked-device-result.json
```

The saved JSON is a durable local audit record of the lifecycle action.
It includes the affected device, the authorizing Approval device, role where
applicable, V2 directory, chain, account claim, transaction hash, and block.
It contains no private key or raw email.

Revocation is not cascading. Revoking an Approval device prevents that key
from approving future device changes or per-file Pipeline registrations. It
does **not** revoke Pipeline or Delegated devices that the Approval device
previously added. Revoke each affected registration device separately when
needed. Its earlier device-addition history and registrations remain
independently verifiable.

### Add a Delegated device

A `Delegated` device may register directly without per-file account approval.
Use it only for a narrowly controlled, monitored pipeline. It should be a
separate device key from the account holder's Approval device and from any
review-required Pipeline device.

On the automated host, create an unassigned local key and prepare an addition:

```bash
# Automated host: create a dedicated local key once.
digitalownership device create \
  --device-file ~/.digitalownership/delegated-device.json

# Automated host: request the Delegated role.
digitalownership device prepare-add --account --role delegated \
  --approval-device-address 0xYOUR_APPROVAL_DEVICE_ADDRESS \
  --device-file ~/.digitalownership/delegated-device.json \
  --out ./prepared-delegated-device-add.json

# Account-holder device: review and approve the proposed Delegated key.
digitalownership device approve-add ./prepared-delegated-device-add.json --account \
  --device-file ~/.digitalownership/approval-device.json \
  --out ./approved-delegated-device-add.json

# A trusted machine relays the lifecycle request. No registration credit is spent.
digitalownership device submit-add ./approved-delegated-device-add.json --account \
  --result-out ./added-delegated-device-result.json

# Automated host: confirm this exact local key is active with role 3.
digitalownership device status --account \
  --device-file "$HOME/.digitalownership/delegated-device.json"
```

After the address is active with role `3`, use it only with explicit
`--approval none` registrations:

```bash
digitalownership v2 register ./out/report.pdf --account --approval none --wait \
  --device-file ~/.digitalownership/delegated-device.json \
  --archive-dir ./private-evidence/releases
```

If this key is copied, lost, or no longer needed, revoke it from the separate
Approval device immediately. A Delegated key is not a convenient default for
human review workflows.

### Approval-required pipeline registrations

The V2 replacement contracts introduce three immutable roles: an `Approval`
device held by the account owner, a `Pipeline` device that can prepare requests
but needs approval for each registration, and an explicitly `Delegated` device
for unattended automation. The following staging workflow produces portable
JSON review files; it does not upload the source file.

```bash
# On the pipeline device: fingerprint and sign one exact request.
digitalownership v2 prepare-registration ./out/model.onnx --account \
  --device-file "$HOME/.digitalownership/pipeline-device.json" \
  --out ./prepared-registration.json

# On the account-holder device: this prints the exact review summary and stops.
# It does not create an approval signature or write an approval file.
digitalownership v2 review-registration ./prepared-registration.json

# After independently reading the original file and matching its SHA-512 to
# the displayed value, explicitly confirm that value to create the signature.
digitalownership v2 approve-registration ./prepared-registration.json --account \
  --device-file "$HOME/.digitalownership/approval-device.json" \
  --confirm-sha512 <SHA-512_SHOWN_DURING_REVIEW> \
  --out ./account-approval.json

# On the pipeline device: submit both signatures for credit reservation and relay.
digitalownership v2 submit-registration ./prepared-registration.json --account \
  --approval-file ./account-approval.json --wait \
  --file ./out/model.onnx \
  --archive-dir ./private-evidence/releases/2026-11-13 \
  --result-out ./completed-registration-result.json
```

`review-registration` prints a review summary and deliberately does not sign.
Obtain and read the proposed file separately, calculate its SHA-512 locally,
and only then run `approve-registration` with that exact value in
`--confirm-sha512`. The JSON approval file binds that exact fingerprint
commitment, account, Pipeline device, nonce, deadline, registry, and chain; it
cannot authorize a different file or a later request.

### Browser approval alternative

To have the account holder approve in the DigitalOwnership account page rather
than with the CLI Approval key, first submit the locally signed request for a
durable browser review:

```bash
digitalownership v2 request-approval ./prepared-registration.json --account \
  --result-out ./browser-review-result.json
```

The result includes a `requestId` and `reviewUrl`. Open `reviewUrl` while
signed in as the account holder, compare the displayed SHA-512 with a hash
calculated from the original file, and approve it using an active browser
Approval device. The service then submits the approval and completes the
registration. The Pipeline host can archive it afterwards:

```bash
digitalownership v2 archive-registration ./out/model.onnx --account \
  --request-id <requestId> \
  --archive-dir ./private-evidence/releases/2026-11-13
```

Before copying anything into the archive, `archive-registration` calculates the
source file fingerprint again. It refuses to archive unless that fingerprint
matches both the prepared request and the completed registration stored by the
service. This remains true when archival happens days later.

`prepared-registration.json` remains on the Pipeline host. It is not uploaded
to the browser account page; the service stores only the signed request and its
public registration facts needed for review and execution.

Prepared requests, approvals, and revocations require `--out`. The CLI creates
that file itself using exclusive creation and refuses to overwrite an existing
artifact. Do not use shell redirection (`>`) for these workflow files: the
shell can truncate a previous audit record before the CLI has a chance to run.

When `--file` is supplied at final submission, the CLI fingerprints it again
before copying it to the private archive and writing a local receipt. A mismatch
is rejected: the CLI never archives a file as evidence for a different V2
registration. Direct `v2 register` commands archive their source file by
default. Use `--no-archive --receipt-out <path>` when your own retention system
already preserves the file.

If a completed request was submitted before an archive path was supplied, do
not submit it again. Retrieve the completed request and create the local archive
without another relay or credit spend:

```bash
digitalownership v2 archive-registration ./out/model.onnx --account \
  --request-id <completed-request-id> \
  --archive-dir ./private-evidence/releases/2026-11-13
```

This workflow is available against the configured V2 environment. A Pipeline
device cannot turn itself into unattended automation: the V2 registry requires
the Approval signature for every one of its registrations.

### Verify a registered file

For a direct RPC lookup without the CLI, download the
[standalone Node.js verifier](../lib/time-capsule-verifier.cjs).
Install `ethers` in the folder where you saved the script and run
`node time-capsule-verifier.cjs --help`. Provide the original fingerprint,
registration email, Registry, Directory, and a suitable RPC endpoint.

`digitalownership verify` computes the file fingerprint locally, then reads
the configured V2 registry and key directory using the supplied account email.
No file is uploaded.

```bash
export DIGITALOWNERSHIP_V2_CHAIN_ID='421614'
export DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS='<Directory from receipt>'
export DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS='<Registry from receipt>'
export DIGITALOWNERSHIP_V2_RPC_URL='https://your-arbitrum-sepolia-rpc.example'

digitalownership verify ./out/model.onnx --email account@example.org
```

The V2 result identifies an `account-approved` or `delegated` registration and
checks that the recorded pipeline and, where applicable, approval keys had the
required roles at the recorded on-chain time. The original file and raw email
are not sent to the V2 RPC endpoint.

The CLI accepts every file extension. OpenDocument and modern Microsoft Office
files use their documented stable-content fingerprint; every other file,
including model, dataset, and unknown binary formats, uses the exact SHA-512 of
its bytes. A changed byte produces a different exact-file fingerprint.

## Guides and reference

- [V2 device signing](v2-device-signing.md) — roles, signatures, local
  keys, environment variables, direct verification, and the CLI-specific data
  dictionary.
- [GitHub Actions release evidence](../examples/github-actions/README.md) — a
  complete Delegated-device template, secret setup, retention, and three
  verification methods.
- [Run provenance](model-provenance.md) — structured local lineage and
  attestation records that can be registered through the same V2 workflow.
- [Receipt schema](receipt-schema.md) — private local receipt fields.

The contract-level definitions of `emailClaimHash`, device roles, EIP-712
messages, contract storage, and events have one canonical home in the
[DigitalOwnership contracts release `v2.0.0-staging.1`](https://github.com/squaredant/digitalownership-contracts/tree/v2.0.0-staging.1).
The CLI references that pinned contract release rather than redefining the
protocol.

## Built Solutions

### Model Provenance

The CLI can prepare a local, auditable lineage declaration and a run
attestation for a model, its declared inputs, and selected outputs. This is a
provenance evidence layer, not a claim that the CLI independently executed a
training run.

- [Run provenance guide](model-provenance.md)
- [Runnable local example](../examples/model-provenance/README.md)

## Command Reference

```text
digitalownership fingerprint <file>
digitalownership verify <file> [--email <registration-email>]
digitalownership doctor
digitalownership token
digitalownership balance
digitalownership v2 register <file> --account --approval none|required [--wait]
digitalownership device create|enroll|prepare-add|status|...
digitalownership provenance init|prepare|attest|verify ...
```

Run `digitalownership --help` for the command reference. The linked V2,
GitHub Actions, and provenance guides above provide complete options and
examples for those workflows. Publication commands remain available only for
the archived WordPress/publication compatibility material; they are not part
of the V2 CLI quick start.

### Safe JSON output

Use `--result-out ./path/result.json` whenever a command result must be kept.
The CLI writes that JSON itself using exclusive creation and refuses to replace
an existing result. Commands that create a reusable workflow artifact, such as
a prepared V2 registration, use their required `--out` argument with the same
no-overwrite rule. Do not redirect CLI JSON with `>` when preserving evidence
or approvals matters.

## Security And Limits

- Keep pipeline credentials and access tokens secret.
- Do not put credentials in repositories, screenshots, receipts, or logs.
- Registration establishes evidence that a fingerprint was registered no later
  than the recorded transaction time. It does not itself prove authorship,
  legal ownership, truthfulness, or regulatory compliance.
- Preserve registered files and receipts according to your own retention
  requirements.
- Direct wallet registrations are separate from the account-credit workflow.

## Development

```bash
npm test
python3 test-vectors/scripts/verify-vectors.py
npm run example:model-provenance
```
