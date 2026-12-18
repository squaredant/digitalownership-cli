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
flowchart LR
    D["Dataset manifest and declared inputs"] --> L["Run lineage"]
    L --> R["Software run"]
    R --> O["Declared outputs"]
    L --> A["Run attestation"]
    O --> A
```

This is also the overview included in the provenance time capsule. When
using registrations, register selected inputs and the lineage before the run,
then register selected outputs and the completed attestation. The capsule's
registration timeline checks the order and reports the intervals between
confirmed registrations.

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

Set the real paths, `purpose`, `run.command`, parameters, and `declaredOutputs`.

`provenance init` and `provenance project init` leave the optional `account`
section out of the generated template. If you want to record the expected
registration account in the lineage, add this top-level entry next to
`purpose` or `artifacts` in your editable template before running
`provenance prepare`:

```json
{
  "account": {
    "expectedAccountEmail": "your-account@example.com"
  }
}
```

`prepare` copies the address into the lineage JSON in lowercase when you
supply it. If you omit the entry, the lineage omits it too. Anyone who can
read the lineage JSON can see the address. `attest` and `verify` do not use
it to check the registration account. For an independent check, use the
artifact's registry key to look up its registration and compare the on-chain
`emailClaimHash` with the claim hash derived locally from the expected email.

If the source is committed to Git, record its commit ID in
`run.sourceRevision`. If there is no Git commit yet, omit that field. The
CLI still fingerprints each file declared in `artifacts`.

If your run uses several commands, you can record the sequence as one JSON
string in `run.command`. Run the commands yourself and list the scripts and
configuration files you want verified under `artifacts`.

Every declared artifact includes `registryKey`. Set it to `null` when the
artifact is covered only by the lineage declaration; replace it with its
32-byte V2 registry key only when that exact file was separately registered.

In the JSON template, put the full registry key from the receipt, including
`0x`, inside double quotes. For an unregistered artifact, use the JSON value
`null` without quotes. Replace this example key with the one from your receipt.

```json
"registryKey": "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
```

```json
"registryKey": null
```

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
digitalownership register evidence/software-run-v1.lineage.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/lineage.digitalownership.json
```

Use a `Delegated` device only for deliberately unattended controlled hosts. With a `Pipeline` device, prepare this exact file and obtain an Approval-device signature using the normal V2 browser or CLI review route.

For browser-approved Pipeline registrations, [write only the receipt](registration.md#write-only-the-receipt-after-browser-approval) with `archive-registration --no-archive --receipt-out` when the exact file already lives in your project.

## 5. Run and register the output

Run your real command; DigitalOwnership never runs it for you. Then register the exact output declared in the lineage template:

```bash
node src/main.js --config config/run.json

digitalownership register out/output.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/output.digitalownership.json
```

## 6. Attest the completed run

Once every declared output exists, create the attestation. The CLI reads all
output paths from the lineage. Use one `--output-receipt name=path` per
separately registered output. The name is the key in `declaredOutputs`.
The CLI checks each supplied receipt against the fingerprint of that file.

```bash
digitalownership provenance attest \
  --lineage evidence/software-run-v1.lineage.json \
  --base-dir . \
  --lineage-receipt evidence/receipts/lineage.digitalownership.json \
  --output-receipt result=evidence/receipts/output.digitalownership.json \
  --out evidence/software-run-v1.run-attestation.json

digitalownership register evidence/software-run-v1.run-attestation.json --account \
  --approval none --wait --device-file "$DEVICE_FILE" \
  --no-archive --receipt-out evidence/receipts/attestation.digitalownership.json
```

For a training job that produces a model and a validation plot, put both
in `training.template.json` before running `provenance prepare`:

```json
{
  "declaredOutputs": {
    "model": { "role": "model", "path": "out/trained_model.rds", "format": "rds" },
    "validationPlot": { "role": "evaluation", "path": "out/validation_plot.png", "format": "png" }
  }
}
```

If you register both files separately, pass both receipts when attesting:

```bash
digitalownership provenance attest --base-dir . \
  --lineage evidence/training-v1.lineage.json \
  --output-receipt model=evidence/receipts/model.digitalownership.json \
  --output-receipt validationPlot=evidence/receipts/plot.digitalownership.json \
  --out evidence/training-v1.run-attestation.json
```

Attestation and verification both check the declared inputs and dataset
inventories. Verification also compares every declared output with its saved
fingerprint. The attestation records the relationship you declare between
those inputs and outputs. Proving execution requires separate evidence.

### Record execution and deployment

If your run produces an execution log, list it under `declaredOutputs` before
`provenance prepare`. Have the runner record the command, start and finish
times, and exit status. Keep credentials and sensitive data out of the log.
`provenance attest` fingerprints the log alongside the other outputs. If
your workflow exports sign-in or approval logs during the run, you can also
declare those files as outputs when you need them. Include only entries
appropriate for the people who will receive the capsule.

If the same run deploys the output, declare the deployment record as another
output. Have the deployment process record the target environment, release
identifier, and fingerprint of the artifact it actually deployed.

If you deploy later, keep working in the same project folder. From that
folder, use `provenance init --kind software-run --out evidence/deployment.template.json`
to create a template for the deployment run. Under `artifacts`, reference the
model and training attestation at their existing paths, along with the
deployment script and any configuration it uses. Declare the deployment
record under `declaredOutputs`. Prepare the deployment lineage, run the
deployment, then attest the deployment record.

## 7. Verify and retain evidence

Local verification checks every declared output, the attestation, lineage, every declared artifact, and each declared dataset inventory without network access:

```bash
digitalownership provenance verify --base-dir . \
  --attestation evidence/software-run-v1.run-attestation.json
```

Then verify registered files through the normal V2 CLI verifier or the direct RPC verifier. Retain the original input manifest, lineage, outputs, attestation, and every receipt together. The receipt records the V2 registry key, transaction, signing device, and authorization path; it is not a substitute for the original file it fingerprints.

The attestation already exists when someone approves its registration, so
it cannot contain a log entry for that later approval. If your organisation
keeps such a log, store the entry with the registration receipt. This record
is optional. You can still verify the run without it.

## Export a provenance time capsule

After registering the attestation, run this from the project root. Set
`DIGITALOWNERSHIP_V2_RPC_URL` for the network used by your receipts, or
supply `--rpc-url`.

```bash
digitalownership create-time-capsule evidence/run.attestation.json \
  --receipt evidence/receipts/attestation.digitalownership.json \
  --include-provenance --base-dir . \
  --out evidence/run.time-capsule.zip
```

The CLI automatically looks for matching `*.digitalownership.json` receipts
in `evidence/receipts/`. For receipts stored elsewhere, supply one
`--provenance-receipt` per file. The CLI checks the matching registrations
via RPC and lists referenced registrations whose receipts are missing.
Original receipt filenames are preserved under `receipts/`, grouped by the
project file they cover. Saved RPC results go in `verification-at-export/`.

The capsule README includes a registration timeline with UTC timestamps,
intervals between registrations, and a workflow diagram. The order check
compares registered inputs, lineage, outputs, and attestation. It reports
out-of-order registrations and identifies incomplete checks, including stages
without a verified registration. Files without receipts remain covered by
local provenance verification. The included `--onchain` verifier refreshes
the timeline using live RPC results. Registration intervals show when the
evidence was anchored. To measure actual run duration, retain a run log.

For verification of an extracted capsule, the bundled verifier automatically
uses the public RPC endpoint for Arbitrum One or Arbitrum Sepolia, as recorded
in the capsule. Run the README command directly. If
`DIGITALOWNERSHIP_V2_RPC_URL` is set, it overrides that endpoint and must point
to the same network. For a chain without a bundled endpoint, set the variable
before verification.

The capsule preserves the relative paths of declared inputs and outputs,
including files listed in dataset manifests. To include a document, declare
it under `artifacts` before preparing the lineage, or under `declaredOutputs`
if the run produces it. Share the ZIP only with reviewers authorized to see
the files and registration details inside.

The included README gives reviewers separate commands for local provenance
verification and direct on-chain verification. The local check uses the
bundled verifier and requires Node.js and its npm dependencies. Both checks
can run without the DigitalOwnership API.

For separate training and deployment runs, export a capsule from each registered
attestation. The deployment capsule includes the training attestation JSON if
declared as an input. The training capsule supplies the files referenced by
that JSON because the exporter follows one run at a time. Verify both capsules
locally, then compare the model and training attestation fingerprints across
them. Also compare the deployed artifact fingerprint recorded by the deployment
process with the retained model.

## Reference: schemas and commands

| Record | Schema | Created by |
| --- | --- | --- |
| Dataset manifest | `digitalownership-dataset-manifest-v1` | `provenance dataset-manifest` |
| Lineage template | `digitalownership-run-lineage-template-v2` | `provenance project init` or `provenance init` |
| Lineage declaration | `digitalownership-run-lineage-v2` | `provenance prepare` |
| Run attestation | `digitalownership-run-attestation-v2` | `provenance attest` |

| Field | Meaning |
| --- | --- |
| `schema` | Identifier for the record format. See the schema table above. |
| `datasetId` | Name chosen for the dataset inventory. |
| `root` | Dataset directory relative to the project root. A dot means the project root itself. |
| `files[].relativePath`, `files[].bytes`, `files[].sha512` | Project-relative file path, length in bytes, and SHA-512 of the exact dataset file bytes. |
| `lineageId`, `declaredAt`, `purpose` | Run identifier, declared planning time, and description copied from the template into the lineage. |
| `artifacts.<name>.path` | Input file path relative to the project root. |
| `artifacts.<name>.containerImageDigest` | Optional container image reference copied from the template as metadata. |
| `run.command`, `run.sourceRevision`, `run.randomSeed`, `run.parameters` | Recorded command, source revision, seed, and non-secret run settings. These are metadata for reviewing or rerunning the work. |
| `attestationId`, `createdAt` | Attestation identifier and creation time. The on-chain registration time, if registered, is a separate value. |
| `sha512`, `hashAlgorithm`, `hashScope` | Recorded fingerprint, algorithm, and fingerprinting rule in the lineage, artifact, and output file records. See [hash scopes](receipt-schema.md#hash-scopes-and-includedentries). |
| `outputs.<name>.embeddedLineageSha512` | Optional lineage fingerprint embedded by the producer in a JSON output and checked by the CLI. |
| `runner.type`, `claim` | How the attestation was created and the relationship it declares between the retained outputs and lineage. |
| `kind` | Profile used to create the template: `training-run` or `software-run`. |
| `artifacts.<name>.role` | Purpose of a declared file, such as `source`, `dataset-manifest`, `configuration`, or `environment`. Use lowercase letters, digits, hyphens, or underscores; underscores are stored canonically as hyphens, so `dataset_manifest` and `dataset-manifest` are equivalent. |
| `artifacts.<name>.sha512` | SHA-512 fingerprint of the artifact, written by `provenance prepare` using the recorded `hashScope`. |
| `artifacts.<name>.registryKey` | `null` when not separately registered; otherwise the V2 key for that exact artifact. |
| `declaredOutputs.<name>` | Path, format, and role of a file expected when the run completes. |
| `run` | Declared command, source revision, and non-secret parameters; it is a claim, not proof of execution. |
| `lineage` | Fingerprint and optional V2 registry key of the pre-run lineage declaration. |
| `outputs.<name>` | Fingerprint and optional registry key of the completed file. |
| `account.expectedAccountEmail` | Optional template entry copied into the lineage JSON in lowercase by `prepare`. Local provenance verification does not check it against on-chain records. |

For a whole Git source state rather than selected source files, teams may declare a deterministic source archive as one `source` artifact. That is an advanced policy choice, not part of the quick start; the ordinary workflow covers only the explicitly declared source artifacts.
