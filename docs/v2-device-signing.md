# Set up and manage signing devices

Start here to authorize a CLI host or add a separate Approval device. When the device is active, continue to [Register files](registration.md).

## Choose a role

| Role | What it can do | Where to keep it |
| --- | --- | --- |
| **Approval** | Approve reviewed files and authorize device changes | With the account holder, usually in their browser |
| **Pipeline** | Prepare and sign requests that require a separate Approval signature | On a controlled host that produces reviewed files |
| **Delegated** | Register files without separate approval for each file | With dedicated automation, such as the release workflow in GitHub Actions |

```mermaid
flowchart LR
    A[Account holder's Approval device] -->|Authorizes device| P[Pipeline device]
    A -->|Authorizes device| D[Delegated device]
    P -->|Prepares each request| R[Account holder reviews and approves]
    R --> C[Registration]
    D -->|Registers within its assigned role| C
```

## 1. Activate the first Approval device in the browser

Complete business onboarding for your organisation. When Approval-device setup is available, create the first device on the account page. Store its encrypted backup and passphrase separately, then submit the request. After DigitalOwnership activates it, use **Unlock and check device** and copy its public address.

An encrypted browser backup restores the same key in a browser. To add a separate CLI Approval key, follow the next section with `ROLE=approval`. A browser-first setup lets the account holder activate other devices and review registrations without a terminal.

## 2. Create and authorize another device

On the host that will hold the new key, [configure the CLI](cli-manual.md#install-and-connect), including the current Directory and chain ID for device commands.

Before creating the device, choose a unique passphrase of at least 12 characters.
`DIGITALOWNERSHIP_DEVICE_PASSPHRASE` tells the CLI which passphrase to use
to encrypt the new local device key. Use the same passphrase when that key
needs to sign later. Store it separately from the encrypted key file.

In Bash or Zsh, enter the passphrase without displaying it or putting it in
your shell history:

```bash
printf 'New device passphrase: '
IFS= read -rs DIGITALOWNERSHIP_DEVICE_PASSPHRASE
printf '\n'
export DIGITALOWNERSHIP_DEVICE_PASSPHRASE
```

Then create the key and prepare its authorization request in the same terminal.

```bash
ROLE=pipeline   # Use delegated for unattended CI, or approval for a second Approval key.
DEVICE_FILE="$HOME/.digitalownership/${ROLE}-device.json"
APPROVAL_ADDRESS='<public address of the existing active Approval device>'

digitalownership device create --device-file "$DEVICE_FILE"
digitalownership device prepare-add --account --role "$ROLE" \
  --device-file "$DEVICE_FILE" --approval-device-address "$APPROVAL_ADDRESS" \
  --out ./prepared-device-add.json
```

### Authorize from the browser

```mermaid
sequenceDiagram
    participant H as New device host
    participant A as Account holder
    participant D as Key Directory
    H->>A: Share prepared device request
    A->>A: Check role and public address, then sign in browser
    A->>H: Return signed JSON
    H->>D: Submit signed device addition through the service
    D-->>H: Device is active
```

On the DigitalOwnership account page, unlock the Approval device and open **Add a WordPress, CLI, or pipeline device**. Upload the prepared request. Check the proposed address, role and expiry. Select **Authorize device**, then send the downloaded signed JSON back to the CLI host. The JSON carries the signatures. The new device becomes active after submission.

### Authorize from the CLI

On a separate host that already holds an active CLI Approval key, set its own passphrase and run:

```bash
digitalownership device approve-add ./prepared-device-add.json --account \
  --device-file "$HOME/.digitalownership/approval-device.json" \
  --out ./approved-device-add.json
```

Return the resulting JSON to the requesting host.

### Submit and check the new device

Use the actual signed filename in the submission command. Confirm the status shows `active: true` and the expected role.

```bash
digitalownership device submit-add ./approved-device-add.json --account \
  --result-out ./device-activation.json

digitalownership device status --account --device-file "$DEVICE_FILE"
```

Device addition does not spend registration allowance. If a prepared request expires, prepare another with a fresh output filename.

## Rotate or revoke a device

Add and test a replacement before revoking the old device. Use the account page's device list for available browser revocation actions. A CLI Approval key can also sign a revocation using the target's public address:

```bash
digitalownership device revoke --account \
  --device-address '<public address to revoke>' \
  --device-file "$HOME/.digitalownership/approval-device.json" \
  --out ./prepared-revoke.json

digitalownership device submit-revoke ./prepared-revoke.json --account \
  --result-out ./device-revocation.json
```

Existing registrations remain verifiable. Revoking an Approval device leaves other devices it authorized active. Revoke each registration device separately if it must stop registering. Add and check a replacement before revoking your last active Approval device. If no active Approval device or usable backup remains, contact DigitalOwnership support for account recovery.

## Reference

- [CLI-hosted first Approval enrollment, limits, and lifecycle fields](protocol-reference.md)
- [Reviewed and unattended registrations](registration.md)
