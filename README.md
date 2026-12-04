# DigitalOwnership CLI

Register files from your terminal and retain evidence you can independently verify. Your source files stay under your control.

| I want to… | Start here |
| --- | --- |
| Register a GitHub release automatically | [GitHub Actions release evidence](examples/github-actions/README.md) |
| Record the inputs and output of a software or model run | [Provenance quick start](docs/provenance-pipeline-quickstart.md) |
| Register a file after someone reviews it | [Reviewed registration](#reviewed-registration) |

## 1. Install and connect

```bash
git clone https://github.com/squaredant/digitalownership-cli.git
cd digitalownership-cli
npm ci
npm link
digitalownership --help
```

Sign in to your DigitalOwnership account, complete business onboarding, and set up your first **Approval** device in the browser. Download its encrypted backup and keep its passphrase separately. Once DigitalOwnership activates the device, unlock it and copy its public address. Under **Developer tools**, create a pipeline integration and save its credential privately.

For staging, create a private `.env` and add it to `.gitignore`. Get the current addresses from preflight and use them for device management.

```dotenv
DIGITALOWNERSHIP_PIPELINE_CREDENTIAL='do_pi_...'
DIGITALOWNERSHIP_PIPELINE_API_URL='https://stagingdigitalownership.squaredant.com/api/credit/api/v1'
DIGITALOWNERSHIP_V2_RPC_URL='https://sepolia-rollup.arbitrum.io/rpc'
```

```bash
set -a
source .env
set +a

digitalownership v2 preflight --account

# Copy chainId and directoryAddress from the result.
export DIGITALOWNERSHIP_V2_CHAIN_ID='<chainId>'
export DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS='<directoryAddress>'
export DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS='<registryAddress>'
```

Check that preflight reports `ready: true` before registering. The API URL above selects staging.

## 2. Authorize a registration device

```mermaid
flowchart LR
    A[Create registration key] --> B[Prepare device request]
    B --> C[Account holder signs in browser]
    C --> D[Submit signed JSON]
    D --> E[Check active role]
```

Choose **Pipeline** for human review of each exact file. Choose **Delegated** for an unattended job that the account holder has explicitly authorized.

On the registration host, set `DIGITALOWNERSHIP_DEVICE_PASSPHRASE` privately to a new passphrase, then run:

```bash
ROLE=pipeline   # Use delegated for unattended registration.
DEVICE_FILE="$HOME/.digitalownership/${ROLE}-device.json"
APPROVAL_ADDRESS='<public address of your active Approval device>'

digitalownership device create --device-file "$DEVICE_FILE"
digitalownership device prepare-add --account --role "$ROLE" \
  --device-file "$DEVICE_FILE" --approval-device-address "$APPROVAL_ADDRESS" \
  --out ./prepared-device-add.json
```

In your account, unlock the Approval device and open **Add a WordPress, CLI, or pipeline device**. Upload `prepared-device-add.json`, check the role and address, authorize the device, and download the signed JSON. Use the downloaded filename in the command below.

```bash
digitalownership device submit-add ./downloaded-approval.json --account \
  --result-out ./device-activation.json

digitalownership device status --account --device-file "$DEVICE_FILE"
```

Confirm `active: true` and the expected role. See the [device manual](docs/v2-device-signing.md) for CLI approvals, device rotation, and revocation.

## 3. Register a file

### Reviewed registration

```mermaid
sequenceDiagram
    participant P as Pipeline host
    participant A as Account holder
    participant S as DigitalOwnership
    P->>S: Prepare locally and request review
    P->>A: Share exact file and review URL
    A->>S: Compare SHA-512 and approve
    S-->>P: Registration completed
    P->>P: Retain file and receipt
```

With the Pipeline key selected:

```bash
digitalownership v2 prepare-registration ./report.pdf --account \
  --device-file "$DEVICE_FILE" --out ./prepared-report.json
digitalownership v2 request-approval ./prepared-report.json --account \
  --result-out ./report-review.json
```

Open the returned `reviewUrl`. Give the approver access to the exact original so they can calculate its SHA-512 independently and compare it before approving. Once completed, use the `requestId` from the result:

```bash
digitalownership v2 archive-registration ./report.pdf --account \
  --request-id '<requestId>' --archive-dir ./private-evidence
```

### Unattended registration

With your Delegated key selected:

```bash
digitalownership v2 register ./report.pdf --account --approval none --wait \
  --device-file "$DEVICE_FILE" --archive-dir ./private-evidence
```

## 4. Verify and retain

Keep the registered file and receipt together. Use the original registration email for verification.

```bash
digitalownership verify ./report.pdf --email account@example.org
```

See the [full CLI manual](docs/cli-manual.md) for [time capsules](docs/cli-manual.md#package-a-completed-registration), [preflight options](docs/cli-manual.md#check-readiness-before-signing), and troubleshooting. See the [receipt data dictionary](docs/receipt-schema.md) for verification fields and fingerprint scopes.
