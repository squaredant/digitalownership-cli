# Register a GitHub release

Publish a GitHub Release and automatically register a ZIP of that tag’s source. Download the resulting time capsule to keep the exact ZIP, receipt, and independent verification instructions together.

```mermaid
flowchart LR
    A[Publish GitHub Release] --> B[Archive tagged source]
    B --> C[Delegated device signs registration]
    C --> D[Registry confirms]
    D --> E[Download time capsule]
```

## 1. Create a release device

Follow [CLI setup](../../README.md#1-install-and-connect) and [authorize a registration device](../../README.md#2-authorize-a-registration-device) with `ROLE=delegated`. Use a dedicated key for this repository. Confirm it is active and passes preflight:

```bash
digitalownership preflight --account --role delegated --device-file "$DEVICE_FILE"
```

The account holder approves the device once. Every published release using this workflow can then register without a separate approval.

## 2. Set up the GitHub Environment

In the repository that publishes releases, open **Settings → Environments**. Create `digitalownership-staging` or change the template’s `environment:` to the name you use.

```mermaid
flowchart LR
    A[Account credential] --> S[GitHub Environment secrets]
    K[Encrypted Delegated key and passphrase] --> S
    P[Contract addresses, RPC and CLI commit] --> V[GitHub Environment variables]
    S --> R[Release workflow]
    V --> R
```

Prepare the encrypted key file for GitHub. On macOS:

```bash
base64 < "$DEVICE_FILE" | tr -d '\n' | pbcopy
```

Paste the clipboard into the device key secret below, then clear it. Base64 packages the encrypted JSON as one line. The runner still needs its separate passphrase.

| Environment secret | Value |
| --- | --- |
| `DIGITALOWNERSHIP_PIPELINE_CREDENTIAL` | Credential from the DigitalOwnership account |
| `DIGITALOWNERSHIP_DEVICE_KEY_BASE64` | Base64 value from the encrypted Delegated key file |
| `DIGITALOWNERSHIP_DEVICE_PASSPHRASE` | Passphrase for that key file |

| Environment variable | Value |
| --- | --- |
| `DIGITALOWNERSHIP_CLI_REF` | Full 40-character commit SHA from the public `squaredant/digitalownership-cli` repository. For the staging pilot template use `6c25821bb60618d9b19260d90b9485fd8c2506be`. When updating the pin, use a reviewed commit whose CLI help lists `digitalownership register` and `digitalownership create-time-capsule` as top-level commands. |
| `DIGITALOWNERSHIP_PIPELINE_API_URL` | `https://stagingdigitalownership.squaredant.com/api/credit/api/v1` for staging |
| `DIGITALOWNERSHIP_V2_CHAIN_ID` | `chainId` returned by preflight |
| `DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS` | `directoryAddress` returned by preflight |
| `DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS` | `registryAddress` returned by preflight |
| `DIGITALOWNERSHIP_V2_RPC_URL` | RPC endpoint for that chain |

The template checks out the public CLI repository. Keep the device passphrase and credentials in Secrets and retain the Approval key outside GitHub. See [CI setup and troubleshooting](troubleshooting.md) for bulk configuration and checkout errors.

## 3. Copy the template and publish

1. Copy [the workflow template](release-evidence-v2-delegated.yml) to `.github/workflows/digitalownership-release-evidence.yml` on the repository’s default branch.
2. Create a test tag and publish a **GitHub Release** from that tag. Publishing the release starts the workflow.
3. Open **Actions** and check the registration job. Download the release evidence artifact and open the capsule’s README.
4. Verify the source ZIP using the capsule’s online, CLI, or direct-RPC instructions. Move the capsule into your own evidence storage before GitHub’s artifact expires.

See [the receipt data dictionary](../../docs/receipt-schema.md) for evidence fields.
