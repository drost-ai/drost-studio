const fs = require("node:fs/promises");
const path = require("node:path");
const { canonicalJson, sha256 } = require("./store.cjs");

const templates = ["Investigation", "Executive brief", "Evidence register"];
const reportLimit = 128 * 1024;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function text(value, max = 4000) {
  check(
    typeof value === "string" && !value.includes("\0") && value.length <= max,
    `Expected plain text up to ${max} characters.`,
  );
  return value;
}

function snapshot(doc, revision) {
  const found = doc.revisions.find((s) => s.revision === revision);
  check(found, "Frozen evidence revision not found.");
  return found;
}

function sources(s) {
  return [...s.rows, ...s.artifacts];
}

// Rebuild the same manifest as EvidenceService._finalizeSnapshot. The file
// preview is an excerpt, not the content addressed by its stored file hash.
function intact(s) {
  const {
    revision,
    sourceType,
    sourceLabel,
    windowLabel,
    total,
    totalSupplied,
    truncated,
    normal,
    exceptions,
    labels,
    rows,
  } = s;
  const artifacts = s.artifacts.map(({ ref, name, bytes, sha256 }) => ({
    ref,
    name,
    bytes,
    sha256,
  }));
  const core = {
    revision,
    sourceType,
    sourceLabel,
    windowLabel,
    total,
    totalSupplied,
    truncated,
    normal,
    exceptions,
    labels,
    rows,
    artifacts,
  };
  return s.digest === `sha256:${sha256(canonicalJson(core))}`;
}

function key(item, exact) {
  if ("sha256" in item)
    return JSON.stringify(
      exact
        ? ["file", item.name, item.bytes, item.sha256]
        : ["file", item.name],
    );
  const fields = ["row", item.timestamp, item.actor, item.action];
  if (exact) fields.push(item.outcome, item.exception, item.summary);
  return JSON.stringify(fields);
}

// Consume identical records one-for-one, including repeated rows. A reference
// is local to a revision: matching row numbers alone means nothing.
function diff(from, to) {
  const left = sources(from),
    right = sources(to);
  const exact = Map.groupBy(right, (item) => key(item, true));
  const paired = new Map(),
    used = new Set();
  function pair(a, b, change) {
    paired.set(a.ref, { before: a.ref, after: b.ref, change });
    used.add(b.ref);
  }
  for (const a of left) {
    const b = exact.get(key(a, true))?.shift();
    if (b) pair(a, b, "unchanged");
  }
  const identity = (item) => key(item, false);
  const oldGroups = Map.groupBy(
    left.filter((a) => !paired.has(a.ref)),
    identity,
  );
  const newGroups = Map.groupBy(
    right.filter((b) => !used.has(b.ref)),
    identity,
  );
  for (const [id, old] of oldGroups) {
    const next = newGroups.get(id);
    if (old.length === 1 && next?.length === 1)
      pair(old[0], next[0], "changed");
  }
  return [
    ...left.map(
      (a) =>
        paired.get(a.ref) ?? { before: a.ref, after: null, change: "removed" },
    ),
    ...right
      .filter((b) => !used.has(b.ref))
      .map((b) => ({ before: null, after: b.ref, change: "added" })),
  ];
}

function revalidate(doc, finding, at) {
  const from = snapshot(doc, finding.revision);
  const to = snapshot(doc, doc.currentRevision);
  const run = doc.runs.find((r) => r.id === finding.runId);
  const valid =
    run?.status === "completed" &&
    run.revision === from.revision &&
    run.snapshotDigest === from.digest &&
    finding.snapshotDigest === from.digest &&
    intact(from) &&
    (to === from || intact(to));
  const byRef = new Map(diff(from, to).map((pair) => [pair.before, pair]));
  const refs = (finding.citations || []).map((ref) => {
    const match = byRef.get(ref);
    if (!valid || !match || !run.verifiedRefs?.includes(ref))
      return { before: ref, after: null, change: "unverified" };
    return match;
  });
  const result = !valid
    ? "Provenance mismatch"
    : !refs.length
      ? "No citations"
      : refs.every((entry) => entry.change === "unchanged")
        ? "Citations matched"
        : "Review required";
  return { at, revision: to.revision, digest: to.digest, result, refs };
}

function findingReview(doc, data, payload, op, at) {
  const finding = doc.findings.find((f) => f.id === payload.findingId);
  check(
    finding && !Object.hasOwn(Object.prototype, finding.id),
    "Finding not found.",
  );
  const current = data.findings[finding.id] ?? {
    status: "Open",
    confidence: "Unrated",
    annotation: "",
    duplicateOf: null,
  };
  if (op === "revalidate") {
    data.findings[finding.id] = {
      ...current,
      check: revalidate(doc, finding, at),
    };
    return;
  }
  const { status, confidence, duplicateOf = null } = payload;
  check(
    ["Open", "Investigating", "Monitoring", "Resolved"].includes(status),
    "Invalid review status.",
  );
  check(
    ["Unrated", "Low", "Medium", "High"].includes(confidence),
    "Invalid confidence.",
  );
  if (duplicateOf !== null) {
    check(
      duplicateOf !== finding.id &&
        doc.findings.some((f) => f.id === duplicateOf),
      "Choose a different finding.",
    );
    check(
      !data.findings[duplicateOf]?.duplicateOf &&
        !doc.findings.some(
          (f) => data.findings[f.id]?.duplicateOf === finding.id,
        ),
      "Unlink existing duplicates before creating a chain or cycle.",
    );
  }
  data.findings[finding.id] = {
    ...current,
    status,
    confidence,
    duplicateOf,
    annotation: text(payload.annotation),
    at,
  };
}

// Generated Markdown uses text fields only. Never include config, tool I/O,
// raw source previews, pending permissions, or model reasoning in a template.
function field(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*\[\]]/g, "\\$&");
}

function report(doc, data, template) {
  check(templates.includes(template), "Unknown report template.");
  const lines = [
    `# ${field(doc.title)}`,
    "",
    `${template} · ${field(doc.projectName)} · E${doc.currentRevision}`,
    "",
  ];
  if (template !== "Evidence register") {
    lines.push("## Findings", "");
    if (!doc.findings.length) lines.push("No accepted findings.", "");
    for (const f of doc.findings) {
      const review = data.findings[f.id];
      lines.push(
        `### ${field(f.severity)} · ${field(f.title)}`,
        "",
        `- ${field(f.id)} · ${review?.status || "Open"} · Confidence: ${review?.confidence || "Unrated"}`,
      );
      if (review?.duplicateOf)
        lines.push(`- Duplicate of ${field(review.duplicateOf)}`);
      if (template === "Investigation") {
        lines.push(
          `- Run ${field(f.runId)} · E${f.revision} · ${field(f.snapshotDigest)}`,
          `- References: ${(f.citations || []).map(field).join(", ") || "None"}`,
        );
        if (review?.check)
          lines.push(
            `- E${review.check.revision} check: ${review.check.result} · ${review.check.at}`,
          );
        if (review?.annotation)
          lines.push(`- Analyst: ${field(review.annotation)}`);
        lines.push("", field(f.summary));
      }
      lines.push("");
    }
  }
  if (template !== "Executive brief") {
    lines.push("## Frozen evidence", "");
    for (const s of doc.revisions) {
      lines.push(
        `- E${s.revision} · ${field(s.sourceLabel)} · ${field(s.windowLabel)} · ${field(s.capturedAt)}${s.isSample ? " · Sample" : ""}`,
        `  - ${field(s.coverageNote)} ${s.exceptions} flagged · ${field(s.digest)}`,
      );
      for (const file of s.artifacts)
        lines.push(
          `  - ${field(file.ref)} · ${field(file.name)} · ${file.bytes} bytes · ${field(file.sha256)}`,
        );
      for (const item of sources(s)) {
        const note = data.notes[item.ref];
        if (note?.digest === s.digest)
          lines.push(
            `  - ${field(item.ref)} · Analyst: ${field(note.annotation)}`,
          );
      }
    }
    lines.push("", "## Run history", "");
    for (const r of doc.runs) {
      if (r.status !== "running")
        lines.push(
          `- ${field(r.id)} · E${r.revision} · ${field(r.runtimeName)} / ${field(r.model)} · ${field(r.status)} · ${r.verifiedRefs?.length || 0} verified, ${r.invalidRefs?.length || 0} unverified`,
        );
    }
  }
  return text(lines.join("\n"), reportLimit);
}

function redact(payload) {
  const terms = text(payload.terms ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  check(terms.length <= 64, "Use up to 64 literal terms at once.");
  let masked = text(payload.markdown, reportLimit)
    .replace(
      /-----BEGIN [^\r\n-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n-]*PRIVATE KEY-----|$)/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:authorization|cookie|password|passwd|secret|api[_-]?key|(?:access[_-]?)?token)["']?\s*[:=][^\r\n]*/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:Bearer\s+\S+|sk-[\w-]{8,}|https?:\/\/[^\s]+)/gi,
      "[redacted]",
    )
    .replace(/\b[\w.%+-]{1,128}@[\w.-]+\.[a-z]{2,}\b/gi, "[redacted]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[redacted]");
  for (const term of terms.sort((a, b) => b.length - a.length)) {
    masked = text(masked.replaceAll(term, "█"), reportLimit);
  }
  return text(masked, reportLimit);
}

async function printText(BrowserWindow, markdown) {
  const printer = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: "review-print",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      javascript: false,
      images: false,
      spellcheck: false,
    },
  });
  try {
    const wc = printer.webContents;
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    // Chromium's text/plain document is the renderer. No HTML, script, or
    // stylesheet interpolation; the URL contains only base64 UTF-8 text.
    const mime = "text/plain;charset=utf-8";
    await printer.loadURL(
      `data:${mime};base64,${Buffer.from(markdown).toString("base64")}`,
    );
    await wc.insertCSS(
      "pre { white-space:pre-wrap !important; overflow-wrap:anywhere; font:10pt/1.5 monospace; color:black; }",
    );
    return await wc.printToPDF({ pageSize: "A4", displayHeaderFooter: false });
  } catch {
    // Navigation errors can include the entire data URL.
    throw new Error("PDF print failed. Try saving as Markdown.");
  } finally {
    printer.destroy();
  }
}

async function download(data, { number, format }, win) {
  const version = data.versions.find((v) => v.number === number);
  check(
    version && ["md", "pdf"].includes(format),
    "Choose a saved version and format.",
  );
  const markdown = text(version.markdown, reportLimit);
  const { dialog, BrowserWindow } = require("electron");
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: "Save review as a new file",
    defaultPath: `drost-review-v${version.number}.${format}`,
    filters: [
      { name: format === "md" ? "Markdown" : "PDF", extensions: [format] },
    ],
    properties: ["showOverwriteConfirmation", "createDirectory"],
  });
  if (canceled || !filePath) return { canceled: true };
  check(
    path.isAbsolute(filePath) &&
      path.extname(filePath).toLowerCase() === `.${format}`,
    `Choose a .${format} file.`,
  );
  const content =
    format === "md" ? markdown : await printText(BrowserWindow, markdown);
  try {
    // Exclusive create: never follow a pre-existing link or replace a file.
    await fs.writeFile(filePath, content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    throw new Error(
      error.code === "EEXIST"
        ? "File already exists. Choose a new name."
        : "Could not save the report.",
    );
  }
  return { canceled: false };
}

async function review(cases, id, op, payload = {}, win) {
  check(
    payload && typeof payload === "object" && !Array.isArray(payload),
    "Invalid review request.",
  );
  // No getCase(): that view overlays streaming text and pending permissions.
  // All writes are synchronous read-modify-write, never across a dialog/await.
  const doc = cases._readCaseFile(id);
  check(doc && doc.id === id, "Investigation not found.");
  const data = {
    findings: { ...doc.review?.findings },
    notes: { ...doc.review?.notes },
    versions: [...(doc.review?.versions ?? [])],
  };
  if (op === "diff")
    return diff(snapshot(doc, payload.from), snapshot(doc, payload.to));
  if (op === "template") return report(doc, data, payload.template);
  if (op === "redact") return redact(payload);
  if (op === "download") return download(data, payload, win);
  check(
    !doc.runs.some((r) => r.status === "running"),
    "Wait for this run to finish before saving review changes.",
  );
  cases.idle?.(id);
  cases.writable?.(doc);
  const at = new Date().toISOString();
  switch (op) {
    case "finding":
    case "revalidate":
      findingReview(doc, data, payload, op, at);
      break;
    case "annotate": {
      const s = snapshot(doc, payload.revision);
      check(
        s.digest === payload.digest &&
          sources(s).some((item) => item.ref === payload.ref),
        "Frozen source not found.",
      );
      const annotation = text(payload.annotation);
      if (annotation.trim())
        data.notes[payload.ref] = { annotation, at, digest: s.digest };
      else delete data.notes[payload.ref];
      break;
    }
    case "version": {
      check(templates.includes(payload.template), "Unknown report template.");
      const markdown = text(payload.markdown, reportLimit);
      check(markdown.trim(), "Write a report first.");
      data.versions.push({
        number: data.versions.length + 1,
        at,
        template: payload.template,
        markdown,
      });
      break;
    }
    default:
      throw new Error("Unknown review operation.");
  }
  // Bound auxiliary data without serializing unrelated case history.
  check(
    Buffer.byteLength(JSON.stringify(data)) < 4 * 1024 * 1024,
    "Local review storage limit reached.",
  );
  const summary = cases._writeCaseFile({ ...doc, review: data });
  cases.emit({ type: "case_updated", caseId: id, summary });
  return data;
}

module.exports = { review };
