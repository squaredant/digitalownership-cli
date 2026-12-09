# DigitalOwnership CLI user manual

Install the CLI, then follow the guide for the task you want to complete.

## Install and connect

```bash
git clone https://github.com/squaredant/digitalownership-cli.git
cd digitalownership-cli
npm ci
npm link
digitalownership --help
```

Complete business onboarding and [activate the browser Approval device](v2-device-signing.md#1-activate-the-first-approval-device-in-the-browser). Under **Developer tools** in your account, create a pipeline integration. Keep the issued credential in a private environment file or secret store.

Example private `.env` for production. Add the file to `.gitignore` before putting credentials in it.

```dotenv
DIGITALOWNERSHIP_PIPELINE_CREDENTIAL='do_pi_...'
DIGITALOWNERSHIP_PIPELINE_API_URL='https://digitalownership.squaredant.com/api/credit/api/v1'
DIGITALOWNERSHIP_V2_RPC_URL='https://arb1.arbitrum.io/rpc'
```

```bash
set -a
source .env
set +a
digitalownership preflight --account
```

With `DIGITALOWNERSHIP_PIPELINE_CREDENTIAL` exported, preflight obtains a
five-minute access token automatically if `DIGITALOWNERSHIP_PIPELINE_TOKEN`
is empty or unset. The token is used by that CLI process.

To create and reuse a token explicitly, run these commands after loading
your environment and before running preflight. This example uses `jq`.

```bash
if token="$(digitalownership token | jq -er '.accessToken')"; then
  export DIGITALOWNERSHIP_PIPELINE_TOKEN="$token"
  unset token
  digitalownership preflight --account
fi
```

Production preflight should report chain ID `42161` (Arbitrum One) and
the addresses in the [production deployment manifest](https://github.com/squaredant/digitalownership-contracts/blob/367e078b54dc9894d5a564505a6532c08edd5621/deployments/arbitrum-one.json).
Use a credential issued by the same service you are connecting to.

Copy `chainId`, `directoryAddress`, and `registryAddress` into the variables below when a command requires a fixed target. Check the addresses again after a contract cutover.

```bash
export DIGITALOWNERSHIP_V2_CHAIN_ID='<chainId>'
export DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS='<directoryAddress>'
export DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS='<registryAddress>'
```

| Commands | Contract settings |
| --- | --- |
| `preflight`, `prepare-registration`, `register` | Discover current addresses from the service. Explicit overrides for preparation and registration must match it. |
| `device enroll`, `status`, `prepare-add`, `approve-add`, `revoke` | Use the Directory and chain ID. |
| `device create`, `submit-add`, `submit-revoke` | Need no address variables. |
| `review-registration`, `request-approval`, `approve-registration`, `submit-registration`, `archive-registration` | Use both addresses and the chain ID. |
| `verify` for direct verification | Use both addresses, chain ID and RPC URL from the original registration. |
| `create-time-capsule` | Reads the addresses from the receipt. An older receipt missing the Directory needs its original Directory address supplied in the environment. |

## Uninstall the CLI

Run this in the same Node.js environment you used to install or link the CLI.

```bash
npm uninstall -g @squaredant/digitalownership-cli
command -v digitalownership
```

The npm package is named `@squaredant/digitalownership-cli`. Its command is
`digitalownership`. If the last command prints no path, the CLI is off your
current PATH. Uninstalling leaves your checkout, device files, and evidence
archives in place.

## Pick a task

| Task | Commands and guide |
| --- | --- |
| **Set up or rotate a device** | `device create`, `prepare-add`, `submit-add`, `status`, and `revoke`. [Device setup and roles](v2-device-signing.md) |
| **Register a reviewed file** | `prepare-registration`, then request browser review or collect a CLI approval. [Browser approval](registration.md#reviewed-registration-in-the-browser) |
| **Register unattended** | `register` with a Delegated device. [Unattended registration](registration.md#unattended-registration) |
| **Archive and package evidence** | `archive-registration` and `create-time-capsule`. [Receipts and time capsules](registration.md#retain-evidence) |
| **Record a software or model run** | `provenance project init`, `dataset-manifest`, `prepare`, `attest`, and `verify`. [Provenance quick start](provenance-pipeline-quickstart.md) |
| **Register a GitHub release** | [GitHub Actions template and setup](../examples/github-actions/README.md) |
| **Inspect or verify a file** | `fingerprint` and `verify`. [Verification](#verify-a-registered-file) |
| **Check access and allowance** | `token`, `balance`, `doctor`, and `preflight`. [Preflight and common problems](registration.md#before-you-sign) |

## Verify a registered file

Use the registration email and the retained file. The CLI hashes the file locally. For a direct chain check, set the chain ID, Registry and Directory from the original receipt, and an RPC URL for that chain.

```bash
digitalownership verify ./report.pdf --email account@example.org
```

For a standalone direct-RPC check, download the [Node.js verifier](../lib/time-capsule-verifier.cjs), install `ethers` in its folder, and run `node time-capsule-verifier.cjs --help`. Provide the fingerprint, registration email, original contract addresses, and RPC URL. A [time capsule](registration.md#retain-evidence) includes those inputs and a runnable verifier.

See the [receipt dictionary](receipt-schema.md) for fingerprint scopes, signer information, and historical device details. The [protocol reference](protocol-reference.md) covers environment variables, request artifacts, signatures, and on-chain records.

## Command help and output

Run `digitalownership --help` for command syntax. Use a fresh `--out` path for workflow artifacts and a fresh `--result-out` path for retained command results. The CLI refuses to overwrite those files.
