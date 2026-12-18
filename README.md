# DigitalOwnership CLI

Register files from your terminal or CI workflow and retain independently verifiable evidence. Your source files stay under your control.

## 1. Install and connect

[Install the CLI and connect your account](docs/cli-manual.md#install-and-connect) · [Uninstall the CLI](docs/cli-manual.md#uninstall-the-cli)

## 2. Authorize a registration device

[Set up and manage signing devices](docs/v2-device-signing.md). Start with the account holder's browser Approval device, then authorize a Pipeline key for reviewed work or a Delegated key for unattended automation.

## Register a file

### Reviewed registration

[Prepare a request and have the account holder approve it in the browser](docs/registration.md#reviewed-registration-in-the-browser). Account holders who keep a separate Approval key in the CLI can [approve from the terminal](docs/registration.md#reviewed-registration-with-a-cli-approval-key).

### Unattended registration

[Register with a Delegated device](docs/registration.md#unattended-registration) or [set up GitHub Actions](examples/github-actions/README.md) to register a release automatically.

[See how GitHub Actions, CLI provenance, and WordPress go from approval to verification](https://digitalownership.squaredant.com/how-it-works#workflow-overview).

## Retain and verify

[Save receipts and create time capsules](docs/registration.md#retain-evidence). [Verify a retained file](docs/cli-manual.md#verify-a-registered-file) with the CLI or a standalone RPC verifier.

Use the [receipt and verification data dictionary](docs/receipt-schema.md) to look up fields in a receipt or verification result.

## Guides and reference

- [CLI user manual](docs/cli-manual.md)
- [Run provenance quick start](docs/provenance-pipeline-quickstart.md)
- [Protocol reference](docs/protocol-reference.md)
