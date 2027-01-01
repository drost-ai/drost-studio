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

test("operator Stop, app restart, and model switch all preserve settled multi-tool engagement history", async () => {
  const root = await mkdtemp(join(tmpdir(), "drost-stop-continuity-"));
  const fakeHome = join(root, "home");
  await mkdir(fakeHome, { recursive: true });

  const seenBodies = [];
  let holdSecondRound = null;
  let secondRoundStreaming = Promise.withResolvers();
  let callIndex = 0;

  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "k3.1-pro" }, { id: "k3.2-flash" }] }));
        return;
      }
      const body = JSON.parse(raw);
      seenBodies.push(body);
      callIndex += 1;

      if (callIndex === 1) {
        // Round 1 of Turn 1: emit a Bash tool call
        const chunk1 = `data: ${JSON.stringify({
          id: "cmpl-1",
          object: "chat.completion.chunk",
          model: body.model,
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                content: "Probing showcase?sort parameter now.",
                tool_calls: [
                  {
                    index: 0,
                    id: "call_sqli_1",
                    type: "function",
                    function: {
                      name: "Bash",
                      arguments: JSON.stringify({
                        command: "printf 'SHOWCASE_SORT_PROBE_OK_403'",
                      }),
                    },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        })}\n\n`;
        const chunk2 = `data: ${JSON.stringify({
          id: "cmpl-1",
          object: "chat.completion.chunk",
          model: body.model,
          choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        })}\n\ndata: [DONE]\n\n`;
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(chunk1 + chunk2);
        return;
      }

      if (callIndex === 2) {
        // Round 2 of Turn 1 (after Bash tool completed!): stream partial thought & hang until user clicks Stop!
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(
          `data: ${JSON.stringify({
            id: "cmpl-2",
            object: "chat.completion.chunk",
            model: body.model,
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  reasoning_content: "Analyzing showcase?sort probe result before next step...",
                },
                finish_reason: null,
              },
            ],
          })}\n\n`,
        );
        holdSecondRound = res;
        secondRoundStreaming.resolve();
        req.on("close", () => {
          try {
            res.end();
          } catch {}
        });
        return;
      }

      // Subsequent turns (Turn 2 Live, Turn 3 Resumed after restart, Turn 4 Reconstructed after model switch)
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sseChatCompletion(body.model, `Confirmed prior history on call ${callIndex}.`));
    });
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  const stateDir = join(root, "state");

  let backend = createStudioBackend({
    stateDir,
    isPackaged: false,
    studioRoot: resolve("."),
    homeDir: fakeHome,
  });

  try {
    backend.credentials.status(true);
    await backend.providers.add({
      profile: "kimi",
      kind: "openai_compatible",
      api_mode: "chat_completions",
      base_url: baseUrl,
      model: "k3.1-pro",
      detected_models: ["k3.1-pro", "k3.2-flash"],
      api_key: "test-key-continuity",
    });

    const engagement = await backend.cases.createCase({
      mode: "Red",
      subject: "Web App",
      target: "https://a0.dev",
      permissionMode: "bypassPermissions",
      providerId: "studio:kimi",
      model: "k3.1-pro",
      autoRun: false,
    });

    // 1. Start Turn 1, wait until Tool #1 completes and Round 2 starts streaming, then hit Stop!
    const turn1Promise = backend.cases.startRun(engagement.id, {
      kind: "initial",
      revision: 1,
      providerId: "studio:kimi",
      model: "k3.1-pro",
    });
    await secondRoundStreaming.promise;
    const stopRes = await backend.cases.stopRun(engagement.id);
    assert.equal(stopRes.stopped, true);
    const afterStop = await turn1Promise;
    assert.equal(afterStop.runs[0].status, "cancelled");
    assert.equal(afterStop.runs[0].toolCalls.length, 1);

    // 2. Layer 1: Follow-up right after Stop reuses the LIVE drost-core session with full native tool history!
    const afterLiveFollowup = await backend.cases.startRun(engagement.id, {
      kind: "followup",
      question: "What was the last action you took?",
      revision: 1,
      providerId: "studio:kimi",
      model: "k3.1-pro",
    });
    const run2 = afterLiveFollowup.runs[1];
    assert.equal(run2.status, "completed");
    assert.equal(run2.continuity, "Live");
    const livePayloadStr = JSON.stringify(seenBodies[2].messages);
    assert(
      livePayloadStr.includes("SHOWCASE_SORT_PROBE_OK_403"),
      "Live post-Stop session must retain settled Bash tool call and output",
    );

    // 3. Layer 2: Shut down Studio completely, reopen from disk, and verify native session/load Resume!
    await backend.cases.shutdown();
    backend = createStudioBackend({
      stateDir,
      isPackaged: false,
      studioRoot: resolve("."),
      homeDir: fakeHome,
    });
    backend.credentials.status(true);

    const afterRestartFollowup = await backend.cases.startRun(engagement.id, {
      kind: "followup",
      question: "Continue after app restart.",
      revision: 1,
      providerId: "studio:kimi",
      model: "k3.1-pro",
    });
    const run3 = afterRestartFollowup.runs[2];
    assert.equal(run3.status, "completed");
    assert.equal(run3.continuity, "Resumed");
    const resumedPayloadStr = JSON.stringify(seenBodies[3].messages);
    assert(
      resumedPayloadStr.includes("SHOWCASE_SORT_PROBE_OK_403"),
      "Resumed drost-core session after app restart must retain native Bash tool history",
    );

    // 4. Layer 3: Switch model (forcing a fresh session + reconstruction) and verify stopped Turn 1 + tool calls are reconstructed AND Full autonomy (bypassPermissions) survives BOTH app restart and model switch!
    assert.equal(
      backend.cases.getCase(engagement.id).permissionMode,
      "bypassPermissions",
      "App restart must preserve session permissionMode",
    );
    const routeVersion = backend.providers.routeVersion("studio:kimi");
    backend.cases.updateCase(engagement.id, {
      defaultProviderId: "studio:kimi",
      defaultModel: "k3.2-flash",
      routeVersion,
    });
    assert.equal(
      backend.cases.getCase(engagement.id).permissionMode,
      "bypassPermissions",
      "Model switch must preserve session permissionMode",
    );
    const afterModelSwitch = await backend.cases.startRun(engagement.id, {
      kind: "followup",
      question: "Summarize everything tested so far.",
      revision: 1,
      providerId: "studio:kimi",
      model: "k3.2-flash",
    });
    const run4 = afterModelSwitch.runs[3];
    assert.equal(run4.status, "completed");
    assert.equal(run4.continuity, "Reconstructed");
    assert.match(run4.contextNote, /1 tool calls\) reconstructed/);
    const reconstructedPayloadStr = JSON.stringify(seenBodies.at(-1).messages);
    assert(
      reconstructedPayloadStr.includes("stopped_by_user") &&
        reconstructedPayloadStr.includes("SHOWCASE_SORT_PROBE_OK_403"),
      `Model-switch reconstruction must include stopped turn status and tool execution output; got bodies=${seenBodies.length}: ${reconstructedPayloadStr.slice(-600)}`,
    );

    // 5. Edge case: Stop Turn 1 on a new engagement BEFORE any tool call finishes (0 settled tool calls),
    //    verify Studio drops the 0-message native session and reconstructs the stopped turn cleanly!
    const earlyStopEngagement = await backend.cases.createCase({
      mode: "Red",
      subject: "Web App",
      target: "https://early.example.test",
      permissionMode: "bypassPermissions",
      providerId: "studio:kimi",
      model: "k3.1-pro",
      autoRun: false,
    });
    // Inject a simulated stopped initial turn with partial text + unfinished tool call (0 completed tools)
    const earlyDoc = backend.cases.doc(earlyStopEngagement.id);
    earlyDoc.runs.push({
      id: "run-early-0",
      kind: "initial",
      revision: 1,
      snapshotDigest: earlyDoc.revisions[0].digest,
      profileId: earlyDoc.profile.id,
      profileDigest: earlyDoc.profile.digest,
      runtimeId: "drost-core",
      runtimeName: "Drost Core",
      providerId: "studio:kimi",
      model: "k3.1-pro",
      question: "Web App Engagement · https://early.example.test\nAuth: Unauthenticated (black-box)",
      answer: "Initial TLS check started before user clicked Stop.",
      thinking: "Preparing curl baseline against early.example.test...",
      toolCalls: [
        {
          id: "tc-unfinished-1",
          name: "Bash",
          status: "in_progress",
          input: { command: "curl -sI https://early.example.test" },
        },
      ],
      status: "cancelled",
      stopReason: "cancelled",
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      verifiedRefs: [],
      invalidRefs: [],
    });
    backend.cases.publish(earlyDoc);

    const afterEarlyFollowup = await backend.cases.startRun(earlyStopEngagement.id, {
      kind: "followup",
      question: "What was happening right before Stop?",
      revision: 1,
      providerId: "studio:kimi",
      model: "k3.1-pro",
    });
    const earlyRun2 = afterEarlyFollowup.runs[1];
    assert.equal(earlyRun2.status, "completed");
    assert.equal(earlyRun2.continuity, "Reconstructed");
    const earlyPayloadStr = JSON.stringify(seenBodies.at(-1).messages);
    assert(
      earlyPayloadStr.includes("Initial TLS check started") &&
        earlyPayloadStr.includes("curl -sI https://early.example.test"),
      "Early-stop reconstruction must preserve partial answer and in-progress tool command",
    );

    // 6. Red engagements default to Full autonomy (bypassPermissions) even when permissionMode is omitted,
    //    and branch/archive/fresh-context preserve it.
    const defaultRed = await backend.cases.createCase({
      mode: "Red",
      subject: "Web App",
      target: "https://default-autonomy.example.test",
      providerId: "studio:kimi",
      model: "k3.1-pro",
      autoRun: false,
    });
    assert.equal(defaultRed.permissionMode, "bypassPermissions");
    backend.cases.updateCase(defaultRed.id, { archived: true });
    const unarchived = backend.cases.updateCase(defaultRed.id, { archived: false });
    assert.equal(unarchived.permissionMode, "bypassPermissions");
    const branched = backend.cases.branch(engagement.id, "branch");
    assert.equal(branched.permissionMode, "bypassPermissions");
  } finally {
    try {
      holdSecondRound?.end();
    } catch {}
    await backend.cases.shutdown();
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  }
});
