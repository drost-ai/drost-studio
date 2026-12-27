import type {
  CaseRun,
  EvidenceSnapshot,
  EvidenceRow,
  EvidenceArtifact,
} from "./api";

export type RecordItem = EvidenceRow | EvidenceArtifact;
export type SourceRequest = {
  revision?: number;
  highlightRef?: string;
  runId?: string;
};
export type RecordFilter = "All" | "Flagged" | "Cited" | "Files";

// A row number is only meaningful within its original snapshot. Never resolve an
// invalid citation against a different (possibly newer) capture with the same ID.
export function locateSource(
  revisions: EvidenceSnapshot[],
  runs: CaseRun[],
  current: number,
  request: SourceRequest,
) {
  const run = request.runId
    ? runs.find((r) => r.id === request.runId)
    : undefined;
  const revision = run?.revision ?? request.revision ?? current;
  const snap = revisions.find((s) => s.revision === revision);
  const ref = request.highlightRef;
  if (
    (request.runId && !run) ||
    !snap ||
    (run && (!run.snapshotDigest || run.snapshotDigest !== snap.digest))
  )
    return {
      error:
        "The original capture is missing or its fingerprint does not match this reply.",
    };
  if (run && request.revision != null && run.revision !== request.revision)
    return {
      error: `${ref ?? "This reference"} does not belong to E${run.revision}, the capture used for this reply.`,
    };
  const items: RecordItem[] = [...snap.rows, ...snap.artifacts];
  const item = items.find((item) => item.ref === ref);
  if (
    ref &&
    (!item ||
      !ref.startsWith(`E${revision}#`) ||
      (run && !run.verifiedRefs?.includes(ref)))
  )
    return {
      error: `${ref} is not a matched citation for this reply. Inspect E${revision} separately.`,
    };
  return { snap, items, item };
}

export function sourceIndex(snap: EvidenceSnapshot, runs: CaseRun[]) {
  const byRef = new Map<string, CaseRun[]>();
  const valid = new Set(
    [...snap.rows, ...snap.artifacts].map((item) => item.ref),
  );
  for (const r of runs) {
    if (
      r.revision !== snap.revision ||
      !snap.digest ||
      r.snapshotDigest !== snap.digest
    )
      continue;
    for (const ref of new Set(r.verifiedRefs || [])) {
      if (!valid.has(ref)) continue;
      if (!byRef.has(ref)) byRef.set(ref, []);
      byRef.get(ref)!.push(r);
    }
  }
  return byRef;
}

export function filterRecords(
  items: RecordItem[],
  byRef: Map<string, CaseRun[]>,
  filter: RecordFilter,
  query: string,
) {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (filter === "Cited" && !byRef.has(item.ref)) return false;
    if (filter === "Files" && !("name" in item)) return false;
    if (filter === "Flagged" && !("exception" in item && item.exception))
      return false;
    if (!needle) return true;
    const text =
      "name" in item
        ? [item.ref, item.name, item.sha256]
        : [
            item.ref,
            item.timestamp,
            item.actor,
            item.action,
            item.outcome,
            item.summary,
          ];
    return text.some((s) => s?.toLowerCase().includes(needle));
  });
}

// Preserve source order. Bins are contiguous ranges of records, not invented time intervals.
export function recordBands(rows: EvidenceRow[], max = 36) {
  const count = Math.min(rows.length, max);
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor((i * rows.length) / count);
    const end = Math.floor(((i + 1) * rows.length) / count);
    const slice = rows.slice(start, end);
    const flagged = slice.filter((r) => r.exception);
    return {
      start,
      end,
      flagged: flagged.length,
      ref: (flagged[0] ?? slice[0]).ref,
    };
  });
}
