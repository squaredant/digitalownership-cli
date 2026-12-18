import path from "node:path";

export function elapsedRegistrationTime(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds % 86400 / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`, `${seconds % 60}s`].filter(Boolean).join(" ");
}

export function provenanceTimeline(attestationPath, attestation, verified, registrations) {
  const stages = [
    { name: "Inputs", files: Object.values(verified.artifacts).flatMap((artifact) => [
      { path: artifact.path, registryKey: artifact.registryKey, role: artifact.role === "dataset-manifest" ? "Dataset manifest" : "Declared input" },
      ...(artifact.dataset?.files || []).map((file) => ({ path: file.relativePath, role: "Dataset file" })),
    ]) },
    { name: "Lineage", files: [{ ...attestation.lineage, role: "Run lineage" }] },
    { name: "Outputs", files: Object.values(attestation.outputs).map((file) => ({ ...file, role: `Output (${file.role})` })) },
    { name: "Attestation", files: [{ path: attestationPath, role: "Run attestation" }] },
  ];
  const rows = [];
  const missing = [];
  const ambiguous = [];
  const unregistered = [];
  const seen = new Set();
  const groups = stages.map((stage, stageIndex) => {
    const group = [];
    for (const file of stage.files) {
      const relative = path.posix.normalize(file.path);
      const identity = JSON.stringify([stageIndex, relative, file.registryKey?.toLowerCase() || null]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      const matches = registrations.filter(({ file: name, verification }) => name === relative &&
        (!file.registryKey || verification.registryKey.toLowerCase() === file.registryKey.toLowerCase()));
      if (!matches.length) {
        (file.registryKey || stageIndex === 3 ? missing : unregistered).push(relative);
        continue;
      }
      if (matches.length > 1) ambiguous.push(relative);
      for (const { verification } of matches) {
        const row = {
          file: relative, role: file.role, stage: stage.name,
          timestamp: Number(verification.registration.registeredAt),
          utc: verification.registration.registeredAtIso,
          chain: String(BigInt(verification.chainId)),
          block: verification.transaction?.blockNumber,
          registryKey: verification.registryKey,
        };
        rows.push(row);
        if (matches.length === 1) group.push(row);
      }
    }
    return group;
  });

  const checks = [];
  for (let before = 0; before < groups.length; before++) {
    for (let after = before + 1; after < groups.length; after++) {
      for (const first of groups[before]) {
        for (const second of groups[after]) {
          let status = "Unconfirmed";
          if (first.chain === second.chain) {
            if (first.timestamp > second.timestamp) status = "Out of order";
            else if (first.timestamp < second.timestamp) status = "In order";
            else if (Number.isSafeInteger(first.block) && Number.isSafeInteger(second.block)) {
              if (first.block < second.block) status = "In order";
              if (first.block > second.block) status = "Out of order";
            }
          }
          checks.push({ before: first.file, after: second.file, status });
        }
      }
    }
  }
  const status = checks.some((check) => check.status === "Out of order") ? "Out of order" :
    checks.some((check) => check.status === "Unconfirmed") || ambiguous.length || missing.length || groups.some((group) => !group.length)
      ? "Incomplete" : "In order";

  rows.sort((a, b) => a.timestamp - b.timestamp || (a.chain === b.chain ? (a.block ?? 0) - (b.block ?? 0) : a.chain.localeCompare(b.chain)));
  let previous;
  for (const row of rows) {
    row.elapsed = previous && previous.chain === row.chain ? elapsedRegistrationTime(row.timestamp - previous.timestamp) : "—";
    previous = row;
  }
  return { status, rows, checks, missing, ambiguous, unregistered };
}

export const timelineExplanation =
  "Order compares registered inputs, lineage, outputs, and attestation in that sequence. " +
  "Unregistered files are checked locally. Equal timestamps in the same block, registrations on different chains, and missing or ambiguous registrations can leave the order incomplete. " +
  "Intervals measure time between registrations. The actual execution duration requires a run log.";
