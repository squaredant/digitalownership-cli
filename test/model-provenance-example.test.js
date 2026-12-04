import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("local model provenance example has consistent artifact, lineage, and attestation hashes", async () => {
  const { stdout } = await execFileAsync(
    process.execPath,
    ["examples/model-provenance/verify-local-example.mjs"],
    { cwd: root },
  );
  assert.match(stdout, /Local model provenance example is internally consistent\./);
});

test("provenance verify command accepts the local model provenance example", async () => {
  const { stdout } = await execFileAsync(
    process.execPath,
    [
      "bin/digitalownership.js", "provenance", "verify",
      "--base-dir", "examples/model-provenance",
      "--output", "artifacts/model-v1.json",
      "--attestation", "evidence/training-v1.run-attestation.json",
    ],
    { cwd: root },
  );
  const output = JSON.parse(stdout);
  assert.equal(output.ok, true);
  assert.equal(output.provenance.verified, true);
  assert.equal(output.provenance.embeddedLineage.matches, true);
});

test("provenance scaffold creates a portable workspace for the production CLI", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "digitalownership-provenance-scaffold-"));
  const workspace = path.join(parent, "workspace");
  const { stdout } = await execFileAsync(
    process.execPath,
    ["bin/digitalownership.js", "provenance", "scaffold", workspace],
    { cwd: root },
  );
  const scaffolded = JSON.parse(stdout);
  assert.equal(scaffolded.ok, true);
  assert.equal(scaffolded.provenance.action, "scaffolded");
  assert.equal(scaffolded.provenance.workspacePath, workspace);
  const template = JSON.parse(await readFile(path.join(workspace, "evidence", "training.template.json"), "utf8"));
  assert.equal(template.schema, "digitalownership-run-lineage-template-v1");
  assert.equal(template.kind, "training-run");
  assert.equal(template.artifacts.trainingCode.registryKey, null);
  assert.equal(template.artifacts.trainingData.path, "evidence/training-data-v1.dataset-manifest.json");

  const verified = await execFileAsync(
    process.execPath,
    [
      path.join(root, "bin/digitalownership.js"), "provenance", "verify",
      "--base-dir", ".",
      "--output", "artifacts/model-v1.json",
      "--attestation", "evidence/training-v1.run-attestation.json",
    ],
    { cwd: workspace },
  );
  assert.equal(JSON.parse(verified.stdout).provenance.verified, true);

  await writeFile(path.join(workspace, "data", "undeclared-input.csv"), "x,y\n1,2\n");
  await assert.rejects(
    () => execFileAsync(
      process.execPath,
      [
        path.join(root, "bin/digitalownership.js"), "provenance", "verify",
        "--base-dir", ".",
        "--output", "artifacts/model-v1.json",
        "--attestation", "evidence/training-v1.run-attestation.json",
      ],
      { cwd: workspace },
    ),
    /Dataset contains an undeclared file: data\/undeclared-input\.csv/,
  );

  await assert.rejects(
    () => execFileAsync(process.execPath, ["bin/digitalownership.js", "provenance", "scaffold", workspace], { cwd: root }),
    /Refusing to scaffold into a non-empty directory/,
  );
});

test("provenance project init creates an empty real-project workspace", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "digitalownership-provenance-project-"));
  const workspace = path.join(parent, "model-v1");
  const { stdout } = await execFileAsync(
    process.execPath,
    ["bin/digitalownership.js", "provenance", "project", "init", workspace],
    { cwd: root },
  );
  const output = JSON.parse(stdout);
  assert.equal(output.ok, true);
  assert.equal(output.provenance.action, "project-initialized");
  assert.equal(output.provenance.workspacePath, workspace);
  assert.deepEqual((await readdir(workspace)).sort(), [".gitignore", "README.md", "config", "data", "docs", "environment", "evidence", "out", "src"]);
  const template = JSON.parse(await readFile(path.join(workspace, "evidence", "training.template.json"), "utf8"));
  assert.equal(template.schema, "digitalownership-run-lineage-template-v1");
  const workspaceReadme = await readFile(path.join(workspace, "README.md"), "utf8");
  assert.match(workspaceReadme, /Files become provenance evidence only/);
  assert.match(workspaceReadme, /First evidence-building action: create the dataset manifest/);
  assert.match(await readFile(path.join(workspace, ".gitignore"), "utf8"), /evidence\/receipts/);
  await assert.rejects(
    () => execFileAsync(process.execPath, ["bin/digitalownership.js", "provenance", "project", "init", workspace], { cwd: root }),
    /Refusing to scaffold into a non-empty directory/,
  );
});

test("provenance project init creates a software-run workspace", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "digitalownership-software-project-"));
  const workspace = path.join(parent, "software-run-v1");
  const { stdout } = await execFileAsync(
    process.execPath,
    ["bin/digitalownership.js", "provenance", "project", "init", workspace, "--kind", "software-run"],
    { cwd: root },
  );
  const output = JSON.parse(stdout);
  assert.equal(output.provenance.action, "project-initialized");
  const template = JSON.parse(await readFile(path.join(workspace, "evidence", "software-run.template.json"), "utf8"));
  assert.equal(template.kind, "software-run");
  assert.equal(template.declaredOutput.role, "software-output");
  assert.equal(template.artifacts.source.registryKey, null);
  assert.equal(template.artifacts.inputs.path, "evidence/input-data-v1.dataset-manifest.json");
});
