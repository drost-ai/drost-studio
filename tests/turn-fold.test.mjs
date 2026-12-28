import test from "node:test";
import assert from "node:assert/strict";
import { partitionSettledTurn } from "../src/turnFold.ts";

test("partitionSettledTurn folds pre-final thoughts, interim narration, and tools in exact chronological order", () => {
  const toolCalls = [
    {
      id: "call-1",
      title: "Bash curl -I https://target.example",
      name: "Bash",
      kind: "execute",
      status: "completed",
      locations: [],
      input: { command: "curl -I https://target.example" },
      output: "HTTP/2 200",
    },
    {
      id: "call-2",
      title: "Read openapi.json",
      name: "Read",
      kind: "read",
      status: "completed",
      locations: ["/tmp/openapi.json"],
      input: { file_path: "/tmp/openapi.json" },
      output: "{}",
    },
  ];
  const segments = [
    { id: "s1", kind: "thought", text: "Start with HTTP fingerprinting." },
    {
      id: "s2",
      kind: "text",
      text: "I'll start with HTTP/TLS reconnaissance on the apex.",
    },
    { id: "s3", kind: "tool", toolId: "call-1" },
    { id: "s4", kind: "thought", text: "Found OpenAPI spec; reading paths." },
    {
      id: "s5",
      kind: "text",
      text: "\n\nInitial fingerprint shows Caddy + FastAPI. Reading `/openapi.json` next.",
    },
    { id: "s6", kind: "tool", toolId: "call-2" },
    { id: "s7", kind: "thought", text: "Synthesize final verified findings." },
    {
      id: "s8",
      kind: "text",
      text: "\n\n# Engagement result\n\nConfirmed PostgreSQL injection in caption indexing.",
    },
  ];

  const res = partitionSettledTurn({
    segments,
    streamedText: segments
      .filter((s) => s.kind === "text")
      .map((s) => s.text)
      .join(""),
    thoughtText: "Start...\nFound...\nSynthesize...",
    toolCalls,
  });

  assert.equal(res.hasChronologicalSegments, true);
  assert.deepEqual(
    res.foldSegments.map((s) => s.id),
    ["s1", "s2", "s3", "s4", "s5", "s6", "s7"],
  );
  assert.deepEqual(
    res.tailSegments.map((s) => s.id),
    ["s8"],
  );
  assert.equal(
    res.visibleAnswerText,
    "# Engagement result\n\nConfirmed PostgreSQL injection in caption indexing.",
  );
});

test("partitionSettledTurn retains substantive report when followed by 1 tool and a thin sign-off", () => {
  const longReport =
    "# Engagement result\n\n" +
    "Confirmed critical stacked PostgreSQL injection in the Studio caption indexing pipeline with verified timing and error oracle reproduction across multiple isolated requests. ".repeat(
      3,
    );
  const toolCalls = [
    {
      id: "t-recon",
      title: "Bash curl",
      name: "Bash",
      kind: "execute",
      status: "completed",
    },
    {
      id: "t-save",
      title: "Write engagement-report.md",
      name: "Write",
      kind: "edit",
      status: "completed",
    },
  ];
  const segments = [
    { id: "s1", kind: "thought", text: "Recon step" },
    { id: "s2", kind: "text", text: "Probing target endpoints..." },
    { id: "s3", kind: "tool", toolId: "t-recon" },
    { id: "s4", kind: "text", text: `\n\n${longReport}` },
    { id: "s5", kind: "tool", toolId: "t-save" },
    {
      id: "s6",
      kind: "text",
      text: "\n\nSaved the full engagement report to `engagement-report.md`.",
    },
  ];

  const res = partitionSettledTurn({
    segments,
    streamedText: "",
    thoughtText: "Recon step",
    toolCalls,
  });

  assert.deepEqual(
    res.foldSegments.map((s) => s.id),
    ["s1", "s2", "s3"],
  );
  assert.deepEqual(
    res.tailSegments.map((s) => s.id),
    ["s4", "s5", "s6"],
  );
  assert(res.visibleAnswerText.includes("# Engagement result"));
  assert(res.visibleAnswerText.includes("Saved the full engagement report"));
});

test("partitionSettledTurn keeps final status and unfinished tool visible on mid-tool failure", () => {
  const toolCalls = [
    {
      id: "t-1",
      title: "Bash curl",
      name: "Bash",
      kind: "execute",
      status: "completed",
    },
    {
      id: "t-2",
      title: "Bash python3 scope probe",
      name: "Bash",
      kind: "execute",
      status: "in_progress",
    },
  ];
  const segments = [
    { id: "s1", kind: "thought", text: "Initial recon" },
    { id: "s2", kind: "text", text: "Starting recon." },
    { id: "s3", kind: "tool", toolId: "t-1" },
    { id: "s4", kind: "thought", text: "Found /api/agent/connect/start" },
    {
      id: "s5",
      kind: "text",
      text: "\n\nTwo agent endpoints found; probing valid scope keys.",
    },
    { id: "s6", kind: "tool", toolId: "t-2" },
  ];

  const res = partitionSettledTurn({
    segments,
    streamedText: "",
    thoughtText: "",
    toolCalls,
  });

  assert.deepEqual(
    res.foldSegments.map((s) => s.id),
    ["s1", "s2", "s3", "s4"],
  );
  assert.deepEqual(
    res.tailSegments.map((s) => s.id),
    ["s5", "s6"],
  );
  assert.equal(
    res.visibleAnswerText,
    "Two agent endpoints found; probing valid scope keys.",
  );
});

test("partitionSettledTurn falls back cleanly for legacy historical runs without segments", () => {
  const res = partitionSettledTurn({
    segments: undefined,
    streamedText: "Legacy combined output",
    thoughtText: "Legacy thought",
    toolCalls: [],
  });
  assert.equal(res.hasChronologicalSegments, false);
  assert.equal(res.visibleAnswerText, "Legacy combined output");
});
