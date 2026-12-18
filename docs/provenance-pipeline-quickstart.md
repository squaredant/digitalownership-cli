# Run provenance quick start

Create independently verifiable evidence for model development, AI pipelines,
and software-generated outputs in four steps.

1. **Dataset manifest.** Record the fingerprints of your input data.
2. **Run lineage.** Declare your source files, configuration, environment, run
   command, and expected outputs. Prepare the lineage before running the code.
3. **Run.** Execute your command and retain the outputs.
4. **Run attestation.** Link the lineage to the fingerprints of the completed
   outputs.

Register selected records on-chain to give them independently verifiable
timestamps. Retain the declared files, records, receipts, and verification
tools together in a provenance time capsule.

```mermaid
flowchart LR
    D["Dataset manifest and declared inputs"] --> L["Run lineage"]
    L --> R["Software run"]
    R --> O["Declared outputs"]
    L --> A["Run attestation"]
    O --> A
```

## 1. Set up a registration device

Follow [CLI setup](../README.md#1-install-and-connect) and [authorize a registration device](../README.md#2-authorize-a-registration-device). This walkthrough uses a **Delegated** key and assumes `DEVICE_FILE` points to it. For a **Pipeline** key, use the [reviewed registration steps](registration.md#reviewed-registration-in-the-browser) for each file in the same order.

## 2. Create and fill the project

```bash
digitalownership provenance project init ./my-run --kind software-run
cd ./my-run
mkdir -p evidence/receipts
```

Add your files before preparing lineage:

| Location | What goes there |
| --- | --- |
| `data/` | The input dataset. Keep temporary files outside this directory. |
| `src/` | Source files used by the run. |
| `config/` and `environment/` | Run configuration and dependency information. |
| `out/` | Where your software will write the files listed in `declaredOutputs`. |
| `evidence/` | The generated editable template, manifests, and registration receipts. |

Open `evidence/software-run.template.json`. Edit the artifact paths and the run command, source revision, parameters, and planned output path. Declare each relevant source file in `artifacts`. The planned output can still be missing at this stage. For a model, initialize with `--kind training-run` and edit `evidence/training.template.json` instead.

### Registration sequence

The following diagram shows the registration and verification steps covered in the rest of this guide.

```mermaid
flowchart LR
    A[Inventory data] --> M[Dataset manifest]
    M --> D[Register dataset manifest]
    D --> L[Prepare and register lineage]
    C[Code, config and environment] --> L
    L --> R[Run the command from the lineage]
    R --> O[Register output]
    L --> T[Attest the run]
    O --> T
    T --> S[Register attestation]
    S --> V[Verify and retain evidence]
```

## 3. Inventory the inputs and register the dataset manifest

The dataset manifest lists every file below `data/`. Verification detects additions, deletions, and changed bytes there.

```bash
digitalownership provenance dataset-manifest ./data --base-dir . \
  --out evidence/input-data-v1.dataset-manifest.json

digitalownership register evidence/input-data-v1.dataset-manifest.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/dataset.digitalownership.json
```

## 4. Prepare and register the lineage

In `evidence/software-run.template.json`, set the dataset manifest entry’s `registryKey` to the full key from the dataset receipt, including `0x`, in double quotes. Leave `"registryKey": null` for any artifact you did not separately register. Prepare and register the lineage **before you run the project**.

```bash
digitalownership provenance prepare --base-dir . \
  --template evidence/software-run.template.json --out evidence/run.lineage.json

digitalownership register evidence/run.lineage.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/lineage.digitalownership.json
```

## 5. Run the command from your run lineage

Open `evidence/run.lineage.json` and run the command recorded in
`run.command` from the project folder. Check that it creates every file
listed in `declaredOutputs`.

## 6. Register the outputs and attest the run

In `--output-receipt name=path`, use the exact key under `declaredOutputs`
in your lineage for `name`. For `path`, use the receipt JSON produced when
you registered that output file.

The software-run template declares `result`, so the example below uses
`--output-receipt result=evidence/receipts/output.digitalownership.json`.
If your lineage declares `model` instead, use
`--output-receipt model=evidence/receipts/model.digitalownership.json`
with the receipt for that model. Repeat the option for each separately
registered output. Every declared output is fingerprinted during attestation,
even if you supply no receipt for it.

```bash
digitalownership register out/output.json --account --approval none --wait \
  --device-file "$DEVICE_FILE" --no-archive --receipt-out evidence/receipts/output.digitalownership.json

digitalownership provenance attest --base-dir . \
  --lineage evidence/run.lineage.json \
  --lineage-receipt evidence/receipts/lineage.digitalownership.json \
  --output-receipt result=evidence/receipts/output.digitalownership.json \
  --out evidence/run.attestation.json

digitalownership provenance verify --base-dir . \
  --attestation evidence/run.attestation.json

digitalownership register evidence/run.attestation.json --account --approval none --wait \
  --device-file "$DEVICE_FILE" --no-archive --receipt-out evidence/receipts/attestation.digitalownership.json
```

For browser-approved Pipeline registrations, [write only the receipt](registration.md#write-only-the-receipt-after-browser-approval) with `archive-registration --no-archive --receipt-out` when the exact file already lives in your project.

## 7. Verify and retain

Run local verification again against the files you plan to retain, then
check the registered files against the registry. Set `ACCOUNT_EMAIL` to the email of the
DigitalOwnership account that registered them.

```bash
digitalownership provenance verify --base-dir . \
  --attestation evidence/run.attestation.json

digitalownership verify evidence/run.attestation.json --email "$ACCOUNT_EMAIL"
```

Replace the attestation path in the second command to verify the dataset
manifest, lineage, and each registered output. To package the attestation
with its receipt and a standalone verifier, run:

```bash
digitalownership create-time-capsule evidence/run.attestation.json \
  --receipt evidence/receipts/attestation.digitalownership.json \
  --out evidence/run.attestation.time-capsule.zip
```

Repeat with the matching file and receipt to package other registrations.
Keep the project inputs, outputs, manifests, and receipts together so you can
rerun local provenance verification. A time capsule packages one registration
at a time by default. To share a complete run with a reviewer, use
[`--include-provenance`](model-provenance.md#export-a-provenance-time-capsule).
See [Retain evidence](registration.md#retain-evidence) for RPC setup.

See the [provenance manual](model-provenance.md) for templates, multiple source files, sample scaffolding, and schema details.
