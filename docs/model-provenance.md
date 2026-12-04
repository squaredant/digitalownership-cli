# Run Provenance: Models, AI Pipelines, and Software Outputs

Tamper-evident evidence for model development, AI pipelines, and important software-generated outputs. The `digitalownership provenance` commands create and verify local JSON evidence. Register selected evidence files separately with V2 when an independently checkable timestamp is required.

This workflow proves relationships between retained files. It does **not** by itself prove that code ran, that declared inputs were consumed, or that an output is correct. Stronger execution claims require controlled CI, access controls, logs, and review procedures outside DigitalOwnership.

For the end-to-end account, device, registration, and retention sequence, start
with the [Run Provenance Pipeline Quick Start](provenance-pipeline-quickstart.md).

## 1. Choose a profile and create the workspace

| Profile | Use it for | Declared output role |
| --- | --- | --- |
| `training-run` | Model training or evaluation. | `model` |
| `software-run` | Any controlled software execution producing an important file. | `software-output` |

Start a new real project with one profile:

```bash
digitalownership provenance project init /path/to/project --kind software-run
cd /path/to/project
```

It creates `data/`, `src/`, `config/`, `environment/`, `out/`, and `evidence/` directories plus an editable template. A `training-run` profile writes `evidence/training.template.json`; `software-run` writes `evidence/software-run.template.json`.

Use the lower-level command only when the project already has its own layout:

```bash
digitalownership provenance init --kind software-run --out ./evidence/software-run.template.json
```

`digitalownership provenance scaffold <empty-directory>` is different: it copies a complete synthetic **training-run** sample for learning and acceptance tests. Its `evidence/training.template.json` shows the editable pre-run input; its dataset manifest, lineage, and attestation are completed example records. It is not a starting point for real evidence.

## 2. Understand the record chain

```mermaid
flowchart TD
    A[Add declared source, inputs, configuration, and environment] --> B[Create closed dataset manifest]
    B --> C[Prepare lineage declaration]
    C --> D[Register lineage before the run]
    D --> E[Run the software]
    E --> F[Register the exact output]
    F --> G[Create and register run attestation]
    G --> H[Verify retained files and on-chain receipts]
```

The lineage declaration exists before the output. The run attestation exists after it hashes the output. The output must not contain the attestation key: adding that later would change the output, requiring a new attestation, which would change the output again. A JSON output may instead contain the already-existing lineage SHA-512.

## 3. Build the closed input inventory

Put every input that must be treated as a closed collection under `data/`, then create its dataset manifest:

```bash
digitalownership provenance dataset-manifest ./data \
  --base-dir . --dataset-id input-data-v1 \
  --out evidence/input-data-v1.dataset-manifest.json
```

The command creates `digitalownership-dataset-manifest-v1`: a sorted list of each relative path, byte count, and SHA-512 below `data/`. Later verification walks that directory again. Added, removed, or altered files fail verification. The manifest itself is a normal JSON file and can be verified through the lineage declaration that names it with `role: "dataset-manifest"`.

This only covers the declared `data/` root. A source file is covered only when it is declared as an artifact in the lineage template. A separate helper or generated file does not become evidence merely because it happens to live in `src/`.

## 4. Declare and register the planned run

Edit the generated template before the run. It has four common artifact roles:

- `source` — the exact entrypoint or other declared source artifact;
- `dataset-manifest` — the closed `data/` inventory created above;
- `configuration` and `environment` — the fixed run settings and dependency declaration.

`artifacts` is an open map: declare as many files as the run needs, each under
a distinct descriptive name. Roles describe their purpose; they do not limit
how many entries may use that role. For example:

```json
"artifacts": {
  "entrypoint": { "role": "source", "path": "src/main.js", "registryKey": null },
  "normalizer": { "role": "source", "path": "src/normalize.js", "registryKey": null },
  "lockfile": { "role": "environment", "path": "environment/requirements.lock", "registryKey": null },
  "container": { "role": "environment", "path": "environment/Containerfile", "registryKey": null },
  "methodNotes": { "role": "documentation", "path": "docs/method.md", "registryKey": null }
}
```

`provenance init` creates the initial template; it does not limit the number
of artifacts you declare. Each listed file is fingerprinted by `prepare` and
checked again by `attest` and later by `verify`. Files in `src/`, `docs/`, or
any other directory are not covered merely because they exist there: declare
every file that matters to the run.

Set the real paths, `purpose`, `run.command`, `run.sourceRevision`, parameters, and `declaredOutput`. `account.expectedAccountEmail`, if used, is private local metadata; the CLI normalizes it to lowercase but does not send it on-chain. A V2 `registryKey` is independently searchable, but it identifies the account only through its on-chain `emailClaimHash`, never through a public email address. A verifier can hash the expected email locally and compare that claim hash with the registry record.

Every declared artifact includes `registryKey`. Set it to `null` when the
artifact is covered only by the lineage declaration; replace it with its
32-byte V2 registry key only when that exact file was separately registered.

Prepare the lineage JSON, which fingerprints every declared artifact locally:

```bash
digitalownership provenance prepare \
  --template evidence/software-run.template.json \
  --base-dir . --out evidence/software-run-v1.lineage.json
```

Register this lineage file before executing the run. At this point every
declared artifact already exists and has been fingerprinted. The declared
output path is deliberately the only planned file that does **not** yet exist.
This makes the lineage a pre-run commitment to the exact output the workflow
expects to create. The standard workflow registers three milestones: lineage,
output, then attestation. It need not register every input file individually
because their exact fingerprints are already inside the lineage.

```bash
digitalownership v2 register evidence/software-run-v1.lineage.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/lineage.digitalownership.json
```

Use a `Delegated` device only for deliberately unattended controlled hosts. With a `Pipeline` device, prepare this exact file and obtain an Approval-device signature using the normal V2 browser or CLI review route.

## 5. Run and register the output

Run your real command; DigitalOwnership never runs it for you. Then register the exact output declared in the lineage template:

```bash
node src/main.js --config config/run.json

digitalownership v2 register out/output.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/output.digitalownership.json
```

## 6. Attest the completed run

Create the attestation only after the output exists. Receipt options are validated against the retained files before their registry keys are copied into the attestation:

For `training-run`, the output can be a model file such as `out/model-v1.onnx`. The command still calls it `--output` so the same attestation command also works for reports, binaries, result sets, and other software-generated files.

```bash
digitalownership provenance attest \
  --lineage evidence/software-run-v1.lineage.json \
  --output out/output.json --base-dir . \
  --lineage-receipt evidence/receipts/lineage.digitalownership.json \
  --output-receipt evidence/receipts/output.digitalownership.json \
  --out evidence/software-run-v1.run-attestation.json

digitalownership v2 register evidence/software-run-v1.run-attestation.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/attestation.digitalownership.json
```

`provenance attest` validates the current lineage again, including every
declared input and closed dataset manifest, then checks that the selected
output is the exact path declared before the run. `provenance verify` repeats
those local checks later. Neither command proves that the software actually
read those inputs while producing the output; it proves that the attestation
links the retained output to the declared, matching inputs.

Optional `--metrics`, `--metrics-receipt`, and `--metrics-registry-key` add an evaluation report to the attestation. They do not change the output artifact.

## 7. Verify and retain evidence

Local verification checks the output, attestation, lineage, every declared artifact, and each declared dataset inventory without network access:

```bash
digitalownership provenance verify --base-dir . \
  --output out/output.json \
  --attestation evidence/software-run-v1.run-attestation.json
```

Then verify registered files through the normal V2 CLI verifier or the direct RPC verifier. Retain the original input manifest, lineage, output, attestation, and every receipt together. The receipt records the V2 registry key, transaction, signing device, and authorization path; it is not a substitute for the original file it fingerprints.

## Reference: schemas and commands

| Record | Schema | Created by |
| --- | --- | --- |
| Dataset manifest | `digitalownership-dataset-manifest-v1` | `provenance dataset-manifest` |
| Lineage template | `digitalownership-run-lineage-template-v1` | `provenance project init` or `provenance init` |
| Lineage declaration | `digitalownership-run-lineage-v1` | `provenance prepare` |
| Run attestation | `digitalownership-run-attestation-v1` | `provenance attest` |

`provenance attest --output` and `provenance verify --output` intentionally use generic naming. A training profile may call that file a model; a software profile may call it a report, release artifact, result set, or other output.

| Field | Meaning |
| --- | --- |
| `kind` | Profile used to create the template: `training-run` or `software-run`. |
| `artifacts.<name>.role` | Purpose of a declared file, such as `source`, `dataset-manifest`, `configuration`, or `environment`. Use lowercase letters, digits, hyphens, or underscores; underscores are stored canonically as hyphens, so `dataset_manifest` and `dataset-manifest` are equivalent. |
| `artifacts.<name>.sha512` | SHA-512 of that exact artifact, written by `provenance prepare`. |
| `artifacts.<name>.registryKey` | `null` when not separately registered; otherwise the V2 key for that exact artifact. |
| `declaredOutput` | Output path, format, and role expected before the run begins. |
| `run` | Declared command, source revision, and non-secret parameters; it is a claim, not proof of execution. |
| `lineage` | Fingerprint and optional V2 registry key of the pre-run lineage declaration. |
| `output` | Fingerprint and optional V2 registry key of the completed output. |
| `evaluation` | Optional metrics or evaluation-file fingerprint and registry key. |
| `account.expectedAccountEmail` | Optional lowercase local metadata. It is not stored on-chain; a verifier may hash it locally and compare the result with the V2 registration's on-chain `emailClaimHash`. |

For a whole Git source state rather than selected source files, teams may declare a deterministic source archive as one `source` artifact. That is an advanced policy choice, not part of the quick start; the ordinary workflow covers only the explicitly declared source artifacts.
