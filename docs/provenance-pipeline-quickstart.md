# Run provenance quick start

Create tamper-evident evidence for model development, AI pipelines, and software-generated outputs. The dataset manifest describes the inputs, the lineage describes the planned run, and the attestation ties the completed output to that lineage.

```mermaid
flowchart LR
    A[Inventory data] --> M[Dataset manifest]
    M --> L[Prepare and register lineage]
    C[Code, config and environment] --> L
    L --> R[Run your software]
    R --> O[Register output]
    L --> T[Attest the run]
    O --> T
    T --> V[Register attestation and verify]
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
| `out/` | Where your software will write the declared output. |
| `evidence/` | The generated editable template, manifests, and registration receipts. |

Open `evidence/software-run.template.json`. Edit the artifact paths and the run command, source revision, parameters, and planned output path. Declare each relevant source file in `artifacts`. The planned output can still be missing at this stage. For a model, initialize with `--kind training-run` and edit `evidence/training.template.json` instead.

## 3. Inventory the inputs and register the lineage

The dataset manifest lists every file below `data/`. Verification detects additions, deletions, and changed bytes there.

```bash
digitalownership provenance dataset-manifest ./data --base-dir . \
  --out evidence/input-data-v1.dataset-manifest.json

digitalownership v2 register evidence/input-data-v1.dataset-manifest.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/dataset.digitalownership.json
```

In `evidence/software-run.template.json`, set the dataset manifest entry’s `registryKey` to the value from the dataset receipt. Leave `registryKey: null` for any artifact you did not separately register. Prepare and register the lineage **before you run the project**.

```bash
digitalownership provenance prepare --base-dir . \
  --template evidence/software-run.template.json --out evidence/run.lineage.json

digitalownership v2 register evidence/run.lineage.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/lineage.digitalownership.json
```

## 4. Run, register the output, and attest

Run your own command and check that it creates the output path in the template. The example below uses `out/output.json`. Substitute your actual path throughout if it differs.

```bash
digitalownership v2 register out/output.json --account --approval none --wait \
  --device-file "$DEVICE_FILE" --no-archive --receipt-out evidence/receipts/output.digitalownership.json

digitalownership provenance attest --base-dir . \
  --lineage evidence/run.lineage.json --output out/output.json \
  --lineage-receipt evidence/receipts/lineage.digitalownership.json \
  --output-receipt evidence/receipts/output.digitalownership.json \
  --out evidence/run.attestation.json

digitalownership provenance verify --base-dir . \
  --output out/output.json --attestation evidence/run.attestation.json

digitalownership v2 register evidence/run.attestation.json --account --approval none --wait \
  --device-file "$DEVICE_FILE" --no-archive --receipt-out evidence/receipts/attestation.digitalownership.json
```

## 5. Verify and retain

Keep the project files with the manifests and receipts. Local provenance verification checks the declared file relationships and fingerprints. Verify each registered file against the registry with `digitalownership verify <file> --email <registration-email>`. Keep the receipt or create a [time capsule](registration.md#retain-evidence) to preserve the exact verification inputs.

See the [provenance manual](model-provenance.md) for templates, multiple source files, sample scaffolding, and schema details.
