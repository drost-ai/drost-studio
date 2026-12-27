import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import { EvidenceService } from "../desktop/evidence.cjs";
import { review } from "../desktop/review.cjs";

// Synthetic in-memory inputs only. Use Studio's real manifest construction,
// without captureSnapshot(), the host store, a runtime, or a connector.
function fixture() {
  const evidence = new EvidenceService({ ensureDir() {} }, null);
  const row = (actor, summary = "Seen") => ({
    timestamp: "2026-01-01T00:00:00Z",
    actor,
    action: "check",
    summary,
  });
  function snapshot(revision, rawRows) {
    return evidence._finalizeSnapshot({
      revision,
      rawRows,
      capturedAt: "2026-01-02T00:00:00Z",
      sourceType: "log_import",
      sourceLabel: "records",
      windowLabel: "fixture",
      artifacts: [
        {
          ref: `E${revision}#file-1`,
          name: "example.txt",
          bytes: 5,
          sha256: String(revision).repeat(64),
          preview: "not-in-report",
        },
      ],
    });
  }
  const a = snapshot(1, [row("a"), row("b"), row("a"), row("c")]);
  const b = snapshot(2, [row("c"), row("a"), row("d"), row("b", "Changed")]);
  const run = {
    id: "run-1",
    revision: 1,
    snapshotDigest: a.digest,
    status: "completed",
    verifiedRefs: ["E1#001", "E1#002", "E1#004", "E1#file-1"],
    thinking: "not-in-report",
  };
  const finding = {
    runId: run.id,
    revision: 1,
    snapshotDigest: a.digest,
    title: "Example",
    summary: "<b>sample</b>",
    severity: "Low",
    citations: ["E1#004"],
  };
  const doc = {
    id: "case-1",
    title: "Test",
    projectName: "Lab",
    currentRevision: 2,
    revisions: [a, b],
    runs: [run],
    findings: [
      { ...finding, id: "f-1" },
      { ...finding, id: "f-2", citations: ["E1#002", "E1#file-1"] },
    ],
    config: { rawText: "not-in-report" },
  };
  const events = [];
  const cases = {
    getCase() {
      assert.fail("Never persist a view with live overlays");
    },
    _readCaseFile(id) {
      assert.equal(id, doc.id);
      return structuredClone(doc);
    },
    _writeCaseFile(next) {
      Object.assign(doc, structuredClone(next));
      return { id: doc.id };
    },
    emit(event) {
      events.push(event);
    },
  };
  return {
    doc,
    cases,
    events,
    call: (op, payload, win) => review(cases, doc.id, op, payload, win),
  };
}

const edit = {
  findingId: "f-1",
  status: "Monitoring",
  confidence: "Medium",
  annotation: "Analyst text",
  duplicateOf: "f-2",
};

test("diff matches reordered and repeated records by content and tracks changed artifacts", async () => {
  const { call, events } = fixture();
  const result = await call("diff", { from: 1, to: 2 });
  assert.deepEqual(
    result.map((p) => [p.before, p.after, p.change]),
    [
      ["E1#001", "E2#002", "unchanged"],
      ["E1#002", "E2#004", "changed"],
      ["E1#003", null, "removed"],
      ["E1#004", "E2#001", "unchanged"],
      ["E1#file-1", "E2#file-1", "changed"],
      [null, "E2#003", "added"],
    ],
  );
  await assert.rejects(call("diff", { from: 1, to: 9 }), /revision/);
  assert.equal(events.length, 0);
});

test("review metadata is separate; prevents self-links, cycles, unknown IDs, and invalid fields", async () => {
  const { doc, call, events } = fixture();
  const original = structuredClone(doc);
  await call("finding", { ...edit, summary: "ignored", severity: "Critical" });
  const { review: state, ...remaining } = doc;
  assert.deepEqual(remaining, original);
  assert.equal(state.findings["f-1"].confidence, "Medium");
  assert.equal(state.findings["f-1"].duplicateOf, "f-2");
  assert.equal(state.findings["f-1"].summary, undefined);
  for (const change of [
    { duplicateOf: "f-1" },
    { duplicateOf: "bad" },
    { findingId: "f-2", duplicateOf: "f-1" },
    { findingId: "__proto__" },
    { status: "Rejected" },
    { confidence: 2 },
    { annotation: "x".repeat(4001) },
  ]) {
    await assert.rejects(call("finding", { ...edit, ...change }));
  }
  await assert.rejects(call("accept", edit));
  assert.deepEqual(events, [
    { type: "case_updated", caseId: doc.id, summary: { id: doc.id } },
  ]);
  const unlinked = await call("finding", { ...edit, duplicateOf: null });
  assert.equal(unlinked.findings["f-1"].duplicateOf, null);
});

test("revalidation checks manifests, original verified references and target content, not positions", async () => {
  const { doc, call } = fixture();
  await call("finding", edit);
  const validate = async (findingId = "f-1") =>
    (await call("revalidate", { findingId })).findings[findingId].check;
  const result = await validate();
  assert.equal(result.result, "Citations matched");
  assert.equal(result.refs[0].after, "E2#001");
  assert.equal(doc.review.findings["f-1"].annotation, edit.annotation);
  assert.equal((await validate("f-2")).result, "Review required");
  doc.findings[0].citations = [];
  assert.equal((await validate()).result, "No citations");
  doc.findings[0].citations = ["E1#003"];
  assert.equal((await validate()).refs[0].change, "unverified");
  doc.findings[0].citations = ["E1#004"];
  doc.revisions[1].rows[0].summary = "tamper";
  assert.equal((await validate()).result, "Provenance mismatch");
});

test("notes bind to frozen sources; writes respect the host lock and never touch active runs", async () => {
  const { doc, cases, call, events } = fixture();
  const note = {
    revision: 1,
    digest: doc.revisions[0].digest,
    ref: "E1#file-1",
    annotation: "context",
  };
  await assert.rejects(call("annotate", { ...note, digest: "other" }));
  await assert.rejects(call("annotate", { ...note, ref: "E2#001" }));
  await call("annotate", note);
  assert.equal(doc.review.notes[note.ref].annotation, note.annotation);
  await call("annotate", { ...note, annotation: "" });
  assert.deepEqual(doc.review.notes, {});
  cases.idle = () => {
    throw new Error("refreshing");
  };
  await assert.rejects(call("finding", edit), /refreshing/);
  doc.runs[0].status = "running";
  const before = structuredClone(doc);
  for (const op of ["finding", "revalidate", "annotate", "version"])
    await assert.rejects(call(op, edit), /run to finish/);
  await call("diff", { from: 1, to: 2 });
  assert.deepEqual(doc, before);
  assert.equal(events.length, 2);
});

test("templates exclude raw data; manual/automatic redaction and new versions retain the original", async () => {
  const { doc, call } = fixture();
  await call("finding", edit);
  const template = "Investigation";
  const markdown = await call("template", { template });
  assert.match(markdown, /Analyst text/);
  assert.match(markdown, /&lt;b&gt;/);
  assert.doesNotMatch(markdown, /not-in-report/);
  assert.doesNotMatch(
    await call("template", { template: "Executive brief" }),
    /Analyst text|Run history/,
  );
  assert.doesNotMatch(
    await call("template", { template: "Evidence register" }),
    /## Findings/,
  );
  await call("version", { template, markdown });
  const masked = await call("redact", {
    markdown:
      markdown +
      "\nfoo@example.test 192.0.2.1 https://example.test\npassword=sample\nBearer example\na.*b",
    terms: "Analyst text\na.*b",
  });
  assert.doesNotMatch(
    masked,
    /Analyst text|example\.test|192\.0\.2|sample\nBearer|password|Bearer|a\.\*b/,
  );
  assert.match(masked, /Findings/);
  await call("version", { template, markdown: masked, number: 1 });
  assert.equal(doc.review.versions[0].markdown, markdown);
  assert.equal(doc.review.versions[1].number, 2);
  assert.equal(doc.review.versions[1].markdown, masked);
  await assert.rejects(
    call("version", { template, markdown: "x".repeat(131073) }),
  );
  await assert.rejects(call("template", { template: "unknown" }));
});

test("exports only stored versions via native dialog; PDF is isolated text and always destroys its window", async (t) => {
  const { call } = fixture();
  const markdown = "# UTF-8 · <img src='invalid'>\n<script>not code</script>";
  await call("version", { template: "Investigation", markdown });
  const win = {};
  let choice = { canceled: true },
    destroyed = 0,
    fail = false;
  const write = t.mock.method(fs, "writeFile", async () => {});
  const require = createRequire(import.meta.url);
  const key = require.resolve("electron");
  const original = require.cache[key];
  t.after(() => {
    if (original) require.cache[key] = original;
    else delete require.cache[key];
  });
  require.cache[key] = {
    loaded: true,
    exports: {
      dialog: {
        async showSaveDialog(parent, opts) {
          assert.equal(parent, win);
          assert.match(opts.defaultPath, /^drost-review-v1\.(md|pdf)$/);
          return choice;
        },
      },
      BrowserWindow: class {
        constructor({ show, webPreferences: p }) {
          assert.equal(show, false);
          assert.equal(p.nodeIntegration, false);
          assert.equal(p.sandbox, true);
          assert.equal(p.javascript, false);
          assert.equal(p.preload, undefined);
        }
        webContents = {
          setWindowOpenHandler(fn) {
            assert.equal(fn().action, "deny");
          },
          on() {},
          async insertCSS(css) {
            assert.ok(!css.includes(markdown));
          },
          async printToPDF(opts) {
            assert.equal(opts.displayHeaderFooter, false);
            if (fail) throw Error("print failed");
            return Buffer.from("pdf");
          },
        };
        async loadURL(url) {
          const [type, encoded] = url.split(",");
          assert.equal(type, "data:" + "text/plain;charset=utf-8;base64");
          assert.equal(Buffer.from(encoded, "base64").toString(), markdown);
        }
        destroy() {
          destroyed++;
        }
      },
    },
  };
  const save = (format, number = 1) =>
    call(
      "download",
      { number, format, markdown: "not saved", filePath: "ignored" },
      win,
    );
  await assert.rejects(save("html"));
  await assert.rejects(save("md", 2));
  assert.deepEqual(await save("pdf"), { canceled: true });
  assert.equal(write.mock.callCount(), 0);
  choice = { canceled: false, filePath: "/mock/report.md" };
  await assert.rejects(save("pdf"), /\.pdf/);
  await save("md");
  assert.deepEqual(write.mock.calls[0].arguments, [
    choice.filePath,
    markdown,
    { flag: "wx", mode: 0o600 },
  ]);
  choice.filePath = "/mock/report.pdf";
  await save("pdf");
  assert.deepEqual(write.mock.calls[1].arguments[1], Buffer.from("pdf"));
  fail = true;
  await assert.rejects(save("pdf"), /print failed/);
  assert.equal(destroyed, 2);
  assert.equal(write.mock.callCount(), 2);
});
