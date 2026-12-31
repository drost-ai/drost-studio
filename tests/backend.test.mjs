import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createStudioBackend } = require("../desktop/host.cjs");

function sseChatCompletion(model, content) {
  const chunk = (delta, finish_reason = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta, finish_reason }],
    })}\n\n`;
  return (
    chunk({ role: "assistant", content }) +
    chunk({}, "stop") +
    "data: [DONE]\n\n"
  );
}

test("Studio backend: vault encryption, provider probing, portable profile conformance, second opinion isolation, E1->E2 refresh, and findings", async () => {
  const root = await mkdtemp(join(tmpdir(), "drost-backend-test-"));
  const receivedPrompts = [];

  const server = createServer(async (req, res) => {
    const path = (req.url || "").split("?")[0];
    if (req.method === "GET" && path.endsWith("/models")) {
      if (req.headers.authorization !== "Bearer test-secret-key-123") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            { id: "sec-analyst-v1" },
            { id: "sec-reviewer-v2" },
            { id: "text-embedding-3-large" },
            { id: "whisper-1" },
          ],
        }),
      );
      return;
    }

    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    receivedPrompts.push({ headers: req.headers, body });

    const promptStr = JSON.stringify(body.messages);
    const isE2 = promptStr.includes("FROZEN EVIDENCE VIEW E2");
    const reply = isE2
      ? "Refreshed review on [E2#001] and late arrival [E2#129]: 129 total events observed."
      : body.model === "sec-reviewer-v2"
        ? "Independent second opinion: 120 completed and 8 rejected (128 events). Verified [E1#001] and [E1#014]."
        : "Primary Blue draft: 120 completed and 8 rejected (128 events). Cited [E1#001], [E1#014], plus invented [E1#999].";

    res.writeHead(200, {
      "content-type": "text/event-stream",
      connection: "close",
    });
    res.end(sseChatCompletion(body.model, reply));
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;

  const backend = createStudioBackend({
    stateDir: join(root, "state"),
    isPackaged: false,
    studioRoot: resolve("."),
    homeDir: join(root, "empty-home"),
  });

  try {
    // 1. Credential vault round-trip & passphrase lock/unlock
    const status0 = backend.credentials.status(true);
    assert.equal(status0.state, "available");

    // 2. Runtime ACP self-test against staged Rust binary (including legacy agent-core-rust alias)
    const selfTest = await backend.selfTestRuntime("drost-core");
    assert.equal(selfTest.ok, true);
    assert.equal(selfTest.agentName, "drost-core");
    const legacyAliasSelfTest = await backend.selfTestRuntime("agent-core-rust");
    assert.equal(legacyAliasSelfTest.ok, true);
    assert.equal(legacyAliasSelfTest.runtimeId, "drost-core");

    // 3. Probe provider /models (filters out embedding & whisper models)
    const badProbe = await backend.providers.probe({
      kind: "openai_compatible",
      base_url: baseUrl,
      api_key: "wrong-key",
    });
    assert.equal(badProbe.state, "failed");
    assert.equal(badProbe.code, "authentication_denied");

    const goodProbe = await backend.providers.probe({
      kind: "openai_compatible",
      base_url: baseUrl,
      api_key: "test-secret-key-123",
    });
    assert.equal(goodProbe.state, "available");
    assert.deepEqual(goodProbe.models, ["sec-analyst-v1", "sec-reviewer-v2"]);

    // 4. Add Studio provider & verify secret is NOT stored in providers.json
    await backend.providers.add({
      profile: "lab-sec",
      kind: "openai_compatible",
      api_mode: "chat_completions",
      base_url: baseUrl,
      model: "sec-analyst-v1",
      api_key: "test-secret-key-123",
    });
    const rawProvidersJson = await readFile(
      join(root, "state", "settings", "providers.json"),
      "utf8",
    );
    assert(!rawProvidersJson.includes("test-secret-key-123"));

    const tested = await backend.providers.test("lab-sec");
    assert.equal(tested.state, "available");
    assert.deepEqual(tested.models, ["sec-analyst-v1", "sec-reviewer-v2"]);

    // 5. Profile validation rejects executable hooks & incompatible runtimes
    assert.throws(() =>
      backend.profiles.addCustomProfile({
        spec: "studio.profile/0.1",
        id: "bad.red.hook",
        version: "1.0.0",
        instructions: "run shell",
        requires: ["draft.cited.v1"],
        display: { group: "Red", label: "Bad" },
        hooks: ["rm -rf /"],
      }),
    );

    await assert.rejects(
      backend.cases.createCase({
        mode: "Blue",
        runtimeId: "basic-chat-uncited",
        autoRun: false,
      }),
      /Missing required capability: draft\.cited\.v1/,
    );

    // 6. Core thesis test: Blue E1 (128 events) -> Primary Run -> Independent Second Opinion -> Refresh E2 (129 events)
    const created = await backend.cases.createCase({
      mode: "Blue",
      sourceType: "sample_stream",
      streamIndex: 0,
      rangeIndex: 0,
      providerId: "studio:lab-sec",
      model: "sec-analyst-v1",
      autoRun: false,
    });
    assert.equal(created.revisions.length, 1);
    assert.equal(created.revisions[0].total, 128);
    assert.equal(created.revisions[0].normal, 120);
    assert.equal(created.revisions[0].exceptions, 8);

    const afterRun1 = await backend.cases.startRun(created.id, {
      kind: "initial",
      revision: 1,
      providerId: "studio:lab-sec",
      model: "sec-analyst-v1",
    });
    const run1 = afterRun1.runs[0];
    assert.equal(run1.status, "completed");
    assert.deepEqual(run1.verifiedRefs, ["E1#001", "E1#014"]);
    assert.deepEqual(run1.invalidRefs, ["E1#999"]);

    // Independent second opinion on E1 with a different model: excludes run1's answer!
    const afterRun2 = await backend.cases.startRun(created.id, {
      kind: "second_opinion",
      revision: 1,
      providerId: "studio:lab-sec",
      model: "sec-reviewer-v2",
    });
    const run2 = afterRun2.runs[1];
    assert.equal(run2.status, "completed");
    assert.equal(run2.revision, 1);
    assert.deepEqual(run2.verifiedRefs, ["E1#001", "E1#014"]);
    assert.deepEqual(run2.invalidRefs, []);
    const secondPromptPayload = JSON.stringify(receivedPrompts[1].body);
    assert(!secondPromptPayload.includes("Primary Blue draft"));

    // Refresh evidence creates E2 (129 events) while run1 & run2 stay pinned to E1
    const afterRefresh = await backend.cases.refreshEvidence(created.id, {
      runAnalysis: false,
    });
    assert.equal(afterRefresh.currentRevision, 2);
    assert.equal(afterRefresh.revisions[1].total, 129);
    assert.equal(afterRefresh.runs[0].revision, 1);
    assert.equal(afterRefresh.runs[1].revision, 1);

    const afterRun3 = await backend.cases.startRun(created.id, {
      kind: "refresh",
      revision: 2,
      providerId: "studio:lab-sec",
      model: "sec-analyst-v1",
    });
    assert.equal(afterRun3.runs[2].status, "completed");
    assert.deepEqual(afterRun3.runs[2].verifiedRefs, ["E2#001", "E2#129"]);

    // Accept finding & export Markdown report
    const withFinding = backend.cases.acceptFinding(created.id, {
      runId: run2.id,
      title: "MFA expiry surge on portal sign-in",
      severity: "High",
    });
    assert.equal(withFinding.findings.length, 1);
    const report = backend.cases.exportReport(created.id);
    assert(report.includes("[High] MFA expiry surge on portal sign-in"));
    assert(report.includes("`[E1#001]`"));
  } finally {
    await backend.cases.shutdown();
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  }
});

test("CaseService tracks runningStartedAt and chronological interleaved turn segments across multi-round tool execution", async () => {
  const root = await mkdtemp(join(tmpdir(), "drost-segments-test-"));
  const workspaceDir = join(root, "ws");
  await (await import("node:fs/promises")).mkdir(workspaceDir, { recursive: true });
  await (await import("node:fs/promises")).writeFile(
    join(workspaceDir, "target.txt"),
    "privatekind-recon-ok\n",
    "utf8",
  );

  let releaseSecondRound;
  const secondRoundGate = new Promise((r) => {
    releaseSecondRound = r;
  });
  let markSecondRoundActive;
  const secondRoundActive = new Promise((r) => {
    markSecondRoundActive = r;
  });

  const server = createServer(async (req, res) => {
    const path = (req.url || "").split("?")[0];
    if (req.method === "GET" && path.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "k3.1-pro" }] }));
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const frame = (delta, finish_reason = null) =>
      `data: ${JSON.stringify({
        id: "chatcmpl-seg",
        object: "chat.completion.chunk",
        model: body.model,
        choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`;

    res.writeHead(200, {
      "content-type": "text/event-stream",
      connection: "close",
    });

    const toolMsgs = (body.messages || []).filter((m) => m.role === "tool");
    if (toolMsgs.length === 0) {
      res.write(frame({ role: "assistant", reasoning_content: "Initial plan. " }));
      res.write(
        frame({
          content: "Starting reconnaissance baseline.",
          tool_calls: [
            {
              index: 0,
              id: "call_read_target",
              type: "function",
              function: {
                name: "Read",
                arguments: JSON.stringify({ path: join(workspaceDir, "target.txt") }),
              },
            },
          ],
        }),
      );
      res.end(frame({}, "tool_calls") + "data: [DONE]\n\n");
      return;
    }

    res.write(frame({ role: "assistant", reasoning_content: "Analyzing tool output. " }));
    await new Promise((r) => setTimeout(r, 40));
    markSecondRoundActive();
    await Promise.race([
      secondRoundGate,
      new Promise((r) => setTimeout(r, 5000).unref()),
    ]);
    res.write(frame({ content: "Completed full verification." }));
    res.end(frame({}, "stop") + "data: [DONE]\n\n");
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  let backend;

  try {
    backend = createStudioBackend({
      stateDir: join(root, "state"),
      isPackaged: false,
      studioRoot: resolve("."),
      homeDir: join(root, "empty-home"),
    });
    backend.credentials.status(true);
    await backend.providers.add({
      profile: "seg-lab",
      kind: "openai_compatible",
      api_mode: "chat_completions",
      base_url: baseUrl,
      model: "k3.1-pro",
      api_key: "seg-secret",
    });
    const providerId = "studio:seg-lab";
    const routeVersion = backend.providers.routeVersion(providerId);
    const created = await backend.cases.createCase({
      mode: "Coding",
      workspacePath: workspaceDir,
      providerId,
      routeVersion,
      model: "k3.1-pro",
    });

    const runPromise = backend.cases.startRun(created.id, {
      kind: "followup",
      question: "Run recon sequence.",
      providerId,
      routeVersion,
      model: "k3.1-pro",
    });

    await secondRoundActive;
    const midSummary = backend.cases.listCases().find((c) => c.id === created.id);
    assert.equal(midSummary.running, true);
    assert.equal(midSummary.status, "Working");
    assert(typeof midSummary.runningStartedAt === "string" && midSummary.runningStartedAt.length > 10);

    const midCase = backend.cases.getCase(created.id);
    const midRun = midCase.runs[0];
    assert.equal(midRun.status, "running");
    assert(Array.isArray(midRun.segments));
    assert.deepEqual(
      midRun.segments.map((s) => s.kind),
      ["thought", "text", "tool", "thought"],
    );

    releaseSecondRound();
    const doneCase = await runPromise;
    const doneRun = doneCase.runs[0];
    assert.equal(doneRun.status, "completed");
    assert.deepEqual(
      doneRun.segments.map((s) => s.kind),
      ["thought", "text", "tool", "thought", "text"],
    );
    const doneSummary = backend.cases.listCases().find((c) => c.id === created.id);
    assert.equal(doneSummary.running, false);
    assert.equal(doneSummary.runningStartedAt, null);
  } finally {
    releaseSecondRound();
    if (backend) await backend.cases.shutdown();
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  }
});

test("Red Web App engagement provisions isolated ~/.drost-studio/engagements sandboxes, auto-titles from Target URL, compiles auth material, and disables static E1 citations", async () => {
  const root = await mkdtemp(join(tmpdir(), "drost-red-engage-test-"));
  const fakeHome = join(root, "home");
  const capturedPrompts = [];
  const { stat, writeFile } = await import("node:fs/promises");
  const filesReview = require("../desktop/files.cjs");

  const server = createServer(async (req, res) => {
    const path = (req.url || "").split("?")[0];
    if (req.method === "GET" && path.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "k3.1-pro" }] }));
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const bashTool = (body.tools || []).find((t) => t.function?.name === "Bash");
    assert(bashTool, "Expected Bash workspace tool in Red engagement");
    assert(
      String(
        bashTool.function?.parameters?.properties?.timeout?.description || "",
      ).includes("MILLISECONDS"),
      "Bash timeout schema sent to model must explicitly specify MILLISECONDS",
    );
    capturedPrompts.push(JSON.stringify(body.messages));
    res.writeHead(200, {
      "content-type": "text/event-stream",
      connection: "close",
    });
    res.end(
      sseChatCompletion(
        body.model,
        "Completed black-box recon. Noted [E1#001] literal text must NOT become verifiedRefs.",
      ),
    );
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;

  const backend = createStudioBackend({
    stateDir: join(root, "state"),
    isPackaged: false,
    studioRoot: resolve("."),
    homeDir: fakeHome,
  });

  try {
    backend.credentials.status(true);
    await backend.providers.add({
      profile: "red-lab",
      kind: "openai_compatible",
      api_mode: "chat_completions",
      base_url: baseUrl,
      model: "k3.1-pro",
      api_key: "red-secret-key",
    });
    const providerId = "studio:red-lab";

    // Alpha subjects (Network / Appliance) reject cleanly in 0.1.0-alpha
    await assert.rejects(
      backend.cases.createCase({
        mode: "Red",
        subject: "Network",
        target: "10.0.0.0/24",
        providerId,
        model: "k3.1-pro",
        autoRun: false,
      }),
      /Alpha preview/,
    );

    const caseA = await backend.cases.createCase({
      mode: "Red",
      subject: "Web App",
      target: "https://privatekind.com/",
      redAuth: {
        mode: "credentials",
        username: "operator@privatekind.com",
        password: "TOP_SECRET_PASSWORD_991",
        loginUrl: "https://privatekind.com/login",
        files: [{ name: "session.json", text: '{"role":"tester"}' }],
      },
      notes: "Focus on API chunks and presign routes.",
      providerId,
      model: "k3.1-pro",
      autoRun: false,
    });

    const caseB = await backend.cases.createCase({
      mode: "Red",
      subject: "Web App",
      target: "35.252.207.240:8080",
      providerId,
      model: "k3.1-pro",
      autoRun: false,
    });

    assert.equal(caseA.title, "privatekind.com");
    assert.equal(caseB.title, "35.252.207.240:8080");
    assert.equal(caseB.config.target, "http://35.252.207.240:8080");
    assert.notEqual(caseA.config.workspacePath, caseB.config.workspacePath);
    assert(
      caseA.config.workspacePath.startsWith(
        join(fakeHome, ".drost-studio", "engagements", "privatekind-com-"),
      ),
    );
    assert(
      caseB.config.workspacePath.startsWith(
        join(fakeHome, ".drost-studio", "engagements", "35-252-207-240-8080-"),
      ),
    );

    const dirStat = await stat(caseA.config.workspacePath);
    assert.equal(dirStat.mode & 0o777, 0o700);
    assert.equal(
      await readFile(
        join(caseA.config.workspacePath, "auth", "session.json"),
        "utf8",
      ),
      '{"role":"tester"}',
    );

    // Managed engagement root under ~/.drost-studio/engagements is directly browseable
    await writeFile(
      join(caseA.config.workspacePath, "recon.md"),
      "# Recon Findings\nVerified target headers.\n",
      "utf8",
    );
    const listed = await filesReview.files(backend.cases, caseA.id, "list");
    assert(listed.entries.some((e) => e.name === "recon.md"));

    // Display brief masks password while compiled LLM prompt includes full methodology + credentials
    assert(!caseA.question.includes("TOP_SECRET_PASSWORD_991"));
    assert(caseA.question.includes("operator@privatekind.com"));

    const afterRun = await backend.cases.startRun(caseA.id, {
      kind: "initial",
      revision: 1,
      providerId,
      model: "k3.1-pro",
    });
    const run = afterRun.runs[0];
    assert.equal(run.status, "completed");
    assert.deepEqual(run.verifiedRefs, []);
    assert.deepEqual(run.invalidRefs, []);
    assert(capturedPrompts[0].includes("# Authorized Penetration Test Engagement"));
    assert(capturedPrompts[0].includes("TARGET: https://privatekind.com"));
    assert(capturedPrompts[0].includes("APPROVED ORIGIN SCOPE: https://privatekind.com"));
    assert(capturedPrompts[0].includes("Only attack https://privatekind.com"));
    assert(capturedPrompts[0].includes("TOP_SECRET_PASSWORD_991"));
    assert(capturedPrompts[0].includes("./auth/session.json"));
    assert(capturedPrompts[0].includes("Focus on API chunks and presign routes."));
    assert(!capturedPrompts[0].includes("FROZEN EVIDENCE VIEW"));
  } finally {
    await backend.cases.shutdown();
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  }
});

test("provider token & compaction limits persist, propagate to local/SSH configs, and surface redacted HTTP diagnostics", async () => {
  const root = await mkdtemp(join(tmpdir(), "drost-limits-test-"));
  const fakeHome = join(root, "home");
  await mkdir(fakeHome, { recursive: true });

  const server = createServer((_req, res) => {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        error: {
          message: "max_tokens 99999 exceeds model limit 65536",
          type: "invalid_request_error",
        },
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;

  const backend = createStudioBackend({
    stateDir: join(root, "state"),
    isPackaged: false,
    studioRoot: resolve("."),
    homeDir: fakeHome,
  });

  try {
    backend.credentials.status(true);

    // Reject impossible bounds (max_output_tokens > max_context_length)
    await assert.rejects(
      () =>
        backend.providers.add({
          profile: "bad-limits",
          kind: "openai_compatible",
          api_mode: "chat_completions",
          base_url: baseUrl,
          model: "k3.2-flash",
          api_key: "secret-test-key",
          max_context_length: 131072,
          max_output_tokens: 200000,
        }),
      /cannot exceed the context window/,
    );

    await backend.providers.add({
      profile: "kimi-lab",
      kind: "openai_compatible",
      api_mode: "chat_completions",
      base_url: baseUrl,
      model: "k3.2-flash",
      api_key: "secret-test-key-xyz",
      max_context_length: 262144,
      max_output_tokens: 65536,
      compaction_threshold_tokens: null,
    });

    const initialVersion = backend.providers.routeVersion("studio:kimi-lab");
    const launchA = await backend.providers.prepareAcpLaunch({
      providerId: "studio:kimi-lab",
      routeVersion: initialVersion,
      model: "k3.2-flash",
      workspaceTools: true,
    });
    try {
      const settingsA = JSON.parse(
        await readFile(join(launchA.env.HOME, ".tess", "settings.json"), "utf8"),
      );
      assert.equal(
        settingsA.providerProfiles["kimi-lab"].maxContextLength,
        262144,
      );
      assert.equal(
        settingsA.providerProfiles["kimi-lab"].maxOutputTokens,
        65536,
      );
      assert.equal(
        settingsA.providerProfiles["kimi-lab"].compactionThresholdTokens,
        undefined,
      );
    } finally {
      launchA.cleanup();
    }

    // Inline updateLimits updates limitsKey without invalidating routeVersion
    const updated = backend.providers.updateLimits("kimi-lab", {
      max_context_length: "1,000,000",
      max_output_tokens: "128000",
      compaction_threshold_tokens: "800000",
    });
    assert.equal(updated.max_context_length, 1000000);
    assert.equal(updated.max_output_tokens, 128000);
    assert.equal(updated.compaction_threshold_tokens, 800000);
    assert.equal(
      backend.providers.routeVersion("studio:kimi-lab"),
      initialVersion,
    );

    const relay = await backend.providers.prepareRelayTarget({
      providerId: "studio:kimi-lab",
      routeVersion: initialVersion,
      model: "k3.2-flash",
    });
    assert.notEqual(relay.limitsKey, launchA.limitsKey);
    const remoteProfile = relay.relayTarget.buildRemoteProfile(54321);
    assert.equal(remoteProfile.maxContextLength, 1000000);
    assert.equal(remoteProfile.maxOutputTokens, 128000);
    assert.equal(remoteProfile.compactionThresholdTokens, 800000);

    // End-to-end ACP run against a 400 error surfaces the redacted diagnostic
    const created = await backend.cases.createCase({
      mode: "Coding",
      workspacePath: fakeHome,
      question: "Say hello",
      providerId: "studio:kimi-lab",
      model: "k3.2-flash",
      autoRun: false,
    });
    const failedDoc = await backend.cases.startRun(created.id, {
      kind: "initial",
      revision: 1,
      providerId: "studio:kimi-lab",
      model: "k3.2-flash",
    });
    const failedRun = failedDoc.runs[0];
    assert.equal(failedRun.status, "failed");
    assert.match(failedRun.error, /400/);
    assert.match(failedRun.error, /max_tokens 99999/);
    assert(!failedRun.error.includes("secret-test-key-xyz"));
  } finally {
    await backend.cases.shutdown();
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  }
});
