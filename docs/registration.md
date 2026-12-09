# Register files and retain evidence

Use this guide after [installing the CLI](cli-manual.md#install-and-connect) and [authorizing a Pipeline or Delegated device](v2-device-signing.md#2-create-and-authorize-another-device). For reviewed files, the account holder can approve in the browser without installing the CLI.

```mermaid
flowchart LR
    F[Exact file] --> P[Pipeline prepares review]
    P --> B[Account holder approves in browser]
    P --> C[Account holder signs with CLI]
    B --> R[Service confirms registration]
    C --> R
    F --> D[Delegated device registers unattended]
    D --> R
    R --> E[Retain file, receipt, and optional time capsule]
```

## Before you sign

Use the same DigitalOwnership account across the workflow. Load the passphrase for the key on the host performing each signing step. Set `DEVICE_FILE` to that host's registration key.

```bash
digitalownership preflight --account --device-file "$DEVICE_FILE" --role pipeline
```

Use `--role delegated` for unattended registration. Check `ready: true`. Preflight shows the available allowance, contract status, relayer readiness, and the key's current role. It reserves no allowance. Preparation and unattended registration also check readiness. Preparation and unattended registration discover the current contracts from the service. Check any [explicit address settings](cli-manual.md#install-and-connect) after a cutover.

The CLI can obtain a short-lived token from `DIGITALOWNERSHIP_PIPELINE_CREDENTIAL` for account registration commands. For a batch, you can share a single token in the parent shell for its five-minute lifetime:

```bash
export DIGITALOWNERSHIP_PIPELINE_TOKEN="$(digitalownership token | jq -er '.accessToken')"
```

## Reviewed registration in the browser

**Pipeline operator.** Fingerprint the file, prepare the signed request, and ask the service to open a review.

```bash
digitalownership prepare-registration ./report.pdf --account \
  --device-file "$DEVICE_FILE" --out ./prepared-report.json

digitalownership request-approval ./prepared-report.json --account \
  --result-out ./report-review.json
```

Share the `reviewUrl` returned by the second command and provide the original file through your usual private channel. Keep the `requestId` for archiving.

**Account holder.** Open the review URL while signed in to the same account. Read the original file and independently calculate the fingerprint. For a PDF or another whole-file format, use `shasum -a 512 ./report.pdf` on macOS. For stable Office content, use the same scope with `digitalownership fingerprint <file>` on a trusted machine. Compare the full fingerprint with the review, enter your browser Approval-device passphrase, and select **Approve registration**. The service submits the approved registration.

**Pipeline operator.** Once the request is completed, retrieve its receipt and archive the unchanged original:

```bash
digitalownership archive-registration ./report.pdf --account \
  --request-id '<requestId from report-review.json>' \
  --archive-dir ./private-evidence
```

The archive command checks the retained file against the completed request. It can run later and requires no additional registration.

### Write only the receipt after browser approval

If the exact file is already retained in your project, use `--no-archive`
with `--receipt-out` in place of `--archive-dir`. The CLI still checks that
the file matches the completed registration before writing the receipt.

```bash
digitalownership archive-registration ./report.pdf --account \
  --request-id '<requestId from report-review.json>' \
  --no-archive --receipt-out ./report.digitalownership.json
```


## Reviewed registration with a CLI Approval key

Use this when the account holder keeps a separate, active Approval key in the CLI. Prepare `prepared-report.json` with the same `prepare-registration` command above. Send the prepared JSON and arrange private access to the original file for the account holder.

**Account holder.** Run the review command, read the original, and independently compare its full fingerprint. Use the Approval key's passphrase to sign the request.

```bash
digitalownership review-registration ./prepared-report.json

digitalownership approve-registration ./prepared-report.json --account \
  --device-file "$HOME/.digitalownership/approval-device.json" \
  --confirm-sha512 '<verified fingerprint>' --out ./report-approval.json
```

Return the signed approval JSON to the pipeline operator.

**Pipeline operator.** Submit both signatures, wait for confirmation, and retain the unchanged file and receipt.

```bash
digitalownership submit-registration ./prepared-report.json --account \
  --approval-file ./report-approval.json --wait --file ./report.pdf \
  --archive-dir ./private-evidence --result-out ./registration-result.json
```

## Unattended registration

Use a dedicated Delegated key for a workflow the account holder has authorized to register without per-file sign-off.

```bash
digitalownership register ./report.pdf --account --approval none --wait \
  --device-file "$DEVICE_FILE" --archive-dir ./private-evidence
```

For GitHub releases, follow the [GitHub Actions setup guide](../examples/github-actions/README.md).

## Retain evidence

Keep the original bytes and the receipt together. The commands above retain an archive copy and its receipt under `./private-evidence`. If you retain the original through your own storage system, use `--no-archive --receipt-out ./report.digitalownership.json` in place of `--archive-dir` to write only the receipt. Use fresh output paths each time.

A time capsule packages the registered file, local receipt, chain and contract inputs, verification snapshot, and a standalone verifier. Use it for whole-file registrations, including PDFs.

```bash
digitalownership create-time-capsule ./report.pdf \
  --receipt ./report.digitalownership.json --out ./report.time-capsule.zip
```

Use an RPC URL for the receipt's network in `DIGITALOWNERSHIP_V2_RPC_URL` or pass `--rpc-url`. If an older receipt omits the Directory, supply its original Directory in `DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS`. Keep the ZIP private when the file or registration email is sensitive. Extract it and follow its README for independent verification.

For a run attestation, [export a provenance time capsule](model-provenance.md#export-a-provenance-time-capsule) to also include the files a reviewer needs for local provenance verification.

## Troubleshoot

- **Request expired.** Prepare and approve a fresh request. Check the displayed deadline before sending a request for review.
- **Fingerprint changed.** Keep the exact reviewed file. If the file changed, prepare a new request and get fresh approval.
- **Registration completed but no archive was written.** Use `archive-registration` with the completed request ID and matching original.
- **Device inactive or wrong role.** Check the selected key with preflight. Authorize it on the current Directory if needed.

See the [receipt data dictionary](receipt-schema.md) and [CLI verification guide](cli-manual.md#verify-a-registered-file).
