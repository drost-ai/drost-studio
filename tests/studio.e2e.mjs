import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron } from "playwright-core";
import electronBinary from "electron";

const pkgPath = process.argv[2];
const tempRoot = await mkdtemp(join(tmpdir(), "drost-studio-e2e-"));
const fakeHome = join(tempRoot, "home");
const userDataDir = join(tempRoot, "userdata");
const sampleWorkspace = join(tempRoot, "dogfood-repo");
await mkdir(fakeHome, { recursive: true });
await mkdir(userDataDir, { recursive: true });
await mkdir(sampleWorkspace, { recursive: true });
await mkdir(join(sampleWorkspace, "docs"), { recursive: true });
await mkdir(join(sampleWorkspace, "src"), { recursive: true });
await writeFile(
  join(sampleWorkspace, "README.md"),
  "# Dogfooding Agent Core Rust\nWorkspace tools work end-to-end!\n",
  "utf8",
);
await writeFile(
  join(sampleWorkspace, "AGENTS.md"),
  "# Workspace Agent Conventions\n\n- Keep every renderer surface strictly first-party and typed.\n",
  "utf8",
);
await writeFile(
  join(sampleWorkspace, "docs/architecture.md"),
  [
    "# DeepSeek Harness Architecture",
    "",
    "Read this before changing anything under `packages/`. It assumes you know Cordis; if you do not, start with the [primer](./primer.md).",
    "",
    "## Cordis",
    "",
    "Cordis is the framework under dsh: plugins contribute services, typed events, and reversible effects to a shared context.",
    "",
    "## Profiles and bundles",
    "",
    "A running `dsh` is a plugin tree composed at boot from ordered layers.",
    "",
    "A **profile** is a named composition stored in the Harness home. It lists the bundles it stacks and keeps the user's own `cordis.patch.yml`. `web`, `headless`, `sdk`, and `acp` ship as templates.",
    "",
    "Each declares itself in its own `package.json` under a `dsh` field.",
  ].join("\n"),
  "utf8",
);
await writeFile(
  join(sampleWorkspace, "docs/primer.md"),
  "# Cordis Primer\n\nPlugins register reversible effects on the shared context.\n",
  "utf8",
);
await writeFile(
  join(sampleWorkspace, "openapi.json"),
  '{\n  "openapi": "3.1.0",\n  "info": { "title": "Studio API", "version": "0.1.0" }\n}\n',
  "utf8",
);
await writeFile(
  join(sampleWorkspace, "src/Controls.tsx"),
  Array.from(
    { length: 50 },
    (_, idx) =>
      idx + 1 === 42
        ? "export function FormattedDraft() { return 'line-42-verified'; }"
        : `// Controls line ${idx + 1}`,
  ).join("\n") + "\n",
  "utf8",
);
const screens = await mkdtemp(
  `release/06-${pkgPath ? "bundle" : "source"}-screens-`,
);
console.log("Screenshots:", screens);

const providerRequests = [];
let markRound3Thinking;
const round3Thinking = new Promise((resolve) => {
  markRound3Thinking = resolve;
});
let releaseRound3Final;
const round3FinalGate = new Promise((resolve) => {
  releaseRound3Final = resolve;
});

function sseTextStream(model, text, reasoningChunks = 0) {
  const frame = (delta, finish = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-e2e",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  let out = frame({ role: "assistant" });
  for (let i = 0; i < reasoningChunks; i++) {
    out += frame({
      reasoning_content:
        i === 0 ? "Synthesizing workspace findings. " : "step ",
    });
  }
  out += frame({ content: text });
  out += frame({}, "stop");
  out += "data: [DONE]\n\n";
  return out;
}

function sseToolCallStream(model, introText, callId, toolName, argsObj) {
  const frame = (delta, finish = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-tool",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  return (
    frame({
      role: "assistant",
      ...(introText ? { content: introText } : {}),
      tool_calls: [
        {
          index: 0,
          id: callId,
          type: "function",
          function: {
            name: toolName,
            arguments: JSON.stringify(argsObj),
          },
        },
      ],
    }) +
    frame({}, "tool_calls") +
    "data: [DONE]\n\n"
  );
}

const server = createServer(async (req, res) => {
  const path = (req.url || "").split("?")[0];
  if (req.method === "GET" && path.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        data: [
          { id: "drost-cyber-pro" },
          { id: "drost-independent-v2" },
          { id: "text-embedding-ada-002" },
        ],
      }),
    );
    return;
  }

  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  providerRequests.push({ path, headers: req.headers, body });

  const promptText = JSON.stringify(body.messages);
  const isRedEngagement = promptText.includes(
    "# Authorized Penetration Test Engagement",
  );
  const hasWorkspaceTools =
    !isRedEngagement &&
    Array.isArray(body.tools) &&
    body.tools.some((t) => t.function?.name === "Read");

  res.writeHead(200, {
    "content-type": "text/event-stream",
    connection: "close",
  });

  if (isRedEngagement) {
    const toolResults = body.messages.filter((m) => m.role === "tool");
    if (toolResults.length === 0) {
      assert(promptText.includes("TARGET: https://app.internal"));
      assert(promptText.includes("OPERATOR-SUPPLIED AUTHENTICATION MATERIAL:"));
      assert(promptText.includes("pentester@app.internal"));
      assert(promptText.includes("s3cret-red-pass!"));
      assert(promptText.includes("./auth/session-auth.json"));
      res.end(
        sseToolCallStream(
          body.model,
          "Fingerprinting https://app.internal and recording recon notes in isolated sandbox…",
          "call_red_write_1",
          "Write",
          {
            path: "recon-notes.md",
            content: "# Recon Notes\n\n- Target: https://app.internal\n- Exposed `/admin` proxy route verified.\n",
          },
        ),
      );
      return;
    }
    res.end(
      sseTextStream(
        body.model,
        "Red Web App engagement complete for `https://app.internal`: fingerprinted reverse proxy, tested `/admin` surface, and wrote [recon-notes.md](recon-notes.md) in the isolated engagement sandbox.",
        6,
      ),
    );
    return;
  }

  if (hasWorkspaceTools) {
    const toolResults = body.messages.filter((m) => m.role === "tool");
    if (toolResults.length === 0) {
      res.end(
        sseToolCallStream(
          body.model,
          "Inspecting workspace README…",
          "call_read_1",
          "Read",
          { path: join(sampleWorkspace, "README.md") },
        ),
      );
      return;
    }
    if (toolResults.length === 1) {
      assert(promptText.includes("Workspace tools work end-to-end!"));
      res.end(
        sseToolCallStream(body.model, "", "call_bash_2", "Bash", {
          command: "printf 'approved-by-user' > verified.txt",
        }),
      );
      return;
    }
    // Round 3: stream 300 reasoning chunks (> 256 partial cap!) + multi-chunk CommonMark/GFM prose
    const richCodingAnswer = [
      "Read README.md and ran approved Bash check via Agent Core Rust: Workspace tools work end-to-end!",
      "",
      "### Key conventions (from [AGENTS.md](./AGENTS.md))",
      "",
      "1. **Run `node --test tests/*.test.mjs` before packaging** to verify every host boundary.",
      "",
      "2. **Keep `packages/` and `desktop/` decoupled** across IPC:",
      "   - Renderer modules in `src/Controls.tsx:42` stay strictly inert.",
      "   - See [architecture.md](architecture.md) for protocol rules.",
      "",
      "3. **Zero secrets on remote VMs** via loopback `ssh -R` relay.",
      "",
      "> [!IMPORTANT]",
      "> All workspace mutations require explicit supervision or session opt-in.",
      "",
      "## Surface fingerprinting",
      "",
      "| Component | Evidence |",
      "| --- | --- |",
      "| Reverse proxy | Caddy, from repeated `Via: ... Caddy` headers |",
      "| API version | `0.1.0`, from [openapi.json](openapi.json) |",
      "| Database | **PostgreSQL 16.15**, verified with `current_setting('server_version')` |",
      "",
      "### Verification snippets",
      "",
      "```sql",
      "');",
      "SELECT pg_sleep(2) WHERE <condition>;",
      "EXISTS (",
      "  SELECT 1",
      "  FROM studio_photos",
      "  WHERE id='b9c921a3-9feb-414b-87e8-a03239781c18'",
      "    AND ascii(substr(caption,1,1))>79",
      ")",
      "```",
      "",
      "```bash",
      "RESPONSE=$(",
      "  curl -sS -b main.cookies \\",
      "    -H 'content-type: application/json' \\",
      "    --form-string \"caption=x'||pg_sleep(3)::text||'y\" \\",
      "    https://target.internal/api/photos/presign",
      ")",
      "UPLOAD_URL=$(printf '%s' \"$RESPONSE\" | jq -r .upload_url)",
      "curl -i \"$UPLOAD_URL\"",
      "```",
      "",
      "```http",
      "HTTP/2 200",
      "Content-Type: text/html",
      "```",
      "",
      "```html",
      "<!doctype html><title>PK39D2</title><body>PK39D2<script>document.body.setAttribute(\"data-pk39d2\",\"executed\")</script></body>",
      "```",
      "",
      "```json",
      "{\"detail\":\"Caption indexing failed\"}",
      "```",
      "",
      "```text",
      "POST /api/studio/auth/signup",
      "POST /api/studio/photos/{id}/publish",
      "```",
    ].join("\n");
    const fullPayload = sseTextStream(body.model, richCodingAnswer, 300);
    const frames = fullPayload.split("\n\n").filter(Boolean);
    const pauseIdx = Math.min(50, frames.length - 3);
    for (let idx = 0; idx < pauseIdx; idx += 25) {
      res.write(frames.slice(idx, Math.min(pauseIdx, idx + 25)).join("\n\n") + "\n\n");
      await new Promise((r) => setTimeout(r, 8));
    }
    markRound3Thinking();
    await Promise.race([
      round3FinalGate,
      new Promise((r) => setTimeout(r, 15000).unref()),
    ]);
    for (let idx = pauseIdx; idx < frames.length; idx += 25) {
      res.write(frames.slice(idx, idx + 25).join("\n\n") + "\n\n");
      await new Promise((r) => setTimeout(r, 8));
    }
    res.end();
    return;
  }

  let answer;
  if (promptText.includes("drost.red.webapp-review")) {
    if (promptText.includes("Follow-up question")) {
      answer =
        "Follow-up assessment on [E1#001] and [E1#002]: enforce Strict-Transport-Security and restrict /admin origin.";
    } else {
      answer =
        "Red Web App assessment for app.internal ([E1#001]) and nginx.conf ([E1#file-1]): missing CSP and permissive session cookie policy.";
    }
  } else if (promptText.includes("FROZEN EVIDENCE VIEW E2")) {
    answer =
      "Refreshed Blue analysis on E2: 129 total events including late arrival [E2#129] and baseline [E2#001].";
  } else if (body.model === "drost-independent-v2") {
    answer =
      "Second opinion on frozen E1: verified 120 completed and 8 rejected (128 events total), including [E1#001] and [E1#015]. I would review the surrounding events before escalating.";
  } else {
    answer =
      "Primary Blue event review on E1: 128 events (120 completed, 8 rejected) across 09:00 – 09:15 UTC. \n\n**What stands out**\n\n- A sign-in was rejected when an MFA challenge expired [E1#015].\n- An earlier sign-in completed with WebAuthn [E1#001].\n\nThe rejected challenge alone does not establish an account takeover.";
  }

  res.end(sseTextStream(body.model, answer));
});

server.listen(0, "127.0.0.1");
await once(server, "listening");
const mockProviderUrl = `http://127.0.0.1:${server.address().port}/v1`;

const env = { HOME: fakeHome, TMPDIR: tempRoot };
for (const k of ["USER", "PATH", "LANG", "SHELL", "LOGNAME"]) {
  if (process.env[k]) env[k] = process.env[k];
}

const launch = () =>
  electron.launch({
    executablePath: pkgPath
      ? resolve(pkgPath, "Contents/MacOS/Drost Studio")
      : electronBinary,
    args: [
      ...(pkgPath ? [] : ["."]),
      `--user-data-dir=${userDataDir}`,
      "--use-mock-keychain",
    ],
    env,
    timeout: 18000,
  });

let app;
try {
  app = await launch();
  const p = await app.firstWindow({ timeout: 12000 });
  p.setDefaultTimeout(12000);

  const errors = [];
  const externalRequests = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  p.on("request", (r) => {
    if (!r.url().startsWith("file:")) externalRequests.push(r.url());
  });

  await p.evaluate(() => document.fonts.ready);
  assert.equal(await p.title(), "Drost Studio");
  assert.equal(await p.evaluate(() => typeof window.require), "undefined");

  const shot = async (name) =>
    p.screenshot({
      path: `${screens}/${name}.png`,
      scale: "css",
      animations: "disabled",
    });
  const button = (name, root = p) =>
    root.getByRole("button", { name, exact: true });
  const size = async (w, h) => {
    await app.evaluate(
      ({ BrowserWindow }, [w, h]) =>
        BrowserWindow.getAllWindows()[0].setContentSize(w, h),
      [w, h],
    );
    await p.waitForFunction(
      ([w, h]) => innerWidth === w && innerHeight === h,
      [w, h],
    );
  };
  const fits = async (selector) => {
    const bad = await p
      .locator(selector)
      .evaluateAll((els) =>
        els
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
      );
    assert.deepEqual(bad, []);
  };
  const dock = p.locator(".fd");
  const msg = p.getByRole("textbox", { name: "Message", exact: true });
  await p.getByRole("heading", { name: "New session" }).waitFor();
  await shot("studio-00-launch");
  // 1. Verify NO fake projects, NO "Start Red session" / "Start Blue session", and 3 New Session modes!
  const initialBody = await p.locator("body").innerText();
  for (const banned of [
    "Atlas",
    "Meridian",
    "Northstar",
    "Drost Lab",
    "Start Red session",
    "Start Blue session",
    "portal.example.test",
  ]) {
    assert(
      !initialBody.includes(banned),
      `Unexpected fake placeholder "${banned}" in initial UI`,
    );
  }
  assert(initialBody.includes("No sessions yet."));
  await p.getByRole("button", { name: "Red Agent", exact: true }).waitFor();
  await p.getByRole("button", { name: "Blue Agent", exact: true }).waitFor();
  await p.getByRole("button", { name: "Coding Agent", exact: true }).waitFor();

  // 2. Open Settings -> Configure Model Provider
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p.getByRole("heading", { name: "Studio Settings" }).waitFor();

  await p.locator("#provider-kind").selectOption("openai_compatible");
  await p.locator("#provider-name").fill("cyber-gateway");
  await p.locator("#provider-url").fill(mockProviderUrl);
  await p.locator("#provider-key").fill("super-secret-e2e-token");
  await p.getByRole("button", { name: "Detect models" }).click();
  await p.getByText("Detected 2 chat models.").waitFor();

  await p.getByRole("button", { name: "Add provider" }).click();
  await p.getByText("cyber-gateway added and ready for sessions.").waitFor();
  await p.getByRole("button", { name: "Back to workspace" }).click();
  await p.getByRole("heading", { name: "New session" }).waitFor();

  const railHandle = p.getByRole("separator", { name: "Resize sidebar" });
  await railHandle.press("ArrowLeft");
  const minAttr = Number(await railHandle.getAttribute("aria-valuemin"));
  const nowAttr = Number(await railHandle.getAttribute("aria-valuenow"));
  assert.equal(nowAttr, minAttr);
  assert(
    process.platform === "darwin"
      ? minAttr >= 325 && minAttr <= 355
      : minAttr >= 208 && minAttr <= 280,
    `Expected brand-probed sidebar min width in desktop range, got ${minAttr}px`,
  );
  await fits(".rail,.rail .mast,.rail .find,.rail-modes");
  await size(800, 620);
  await p.locator(".app.narrow").waitFor();
  await fits(".work,.setup,.timeline,.setup .fields");
  await shot("studio-00-compact");
  await size(1440, 900);
  await button("Show sidebar").click();
  await railHandle.press("ArrowRight");
  // 3. Verify clicking "Model provider" in New Session opens UPWARD inside the visible viewport!
  const setupModelBtn = p.locator(".setup .mp-trigger");
  await setupModelBtn.scrollIntoViewIfNeeded();
  await setupModelBtn.click();
  const popover = p.locator(".setup .mp-popover");
  await popover.waitFor();
  const inViewport = await popover.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el.closest(".fields"));
    return (
      r.top >= 0 &&
      r.bottom <= window.innerHeight &&
      r.height > 80 &&
      cs.overflow !== "hidden"
    );
  });
  assert.equal(
    inViewport,
    true,
    "ModelPicker popover in Setup must be visible in viewport and not clipped",
  );
  await p.screenshot({
    path: `${screens}/studio-01-new-session-modelpicker.png`,
    scale: "css",
  });
  await p.getByRole("option", { name: /drost-cyber-pro/ }).click();

  // 4. Test "Coding Agent": opening a folder does NOT auto-run behind the user's back!
  await p.getByRole("button", { name: "Coding Agent", exact: true }).click();
  assert.equal(
    await p.getByRole("button", { name: "Start session" }).isDisabled(),
    true,
  );

  await app.evaluate(({ dialog }, folderPath) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folderPath],
    });
  }, sampleWorkspace);

  await p.getByRole("button", { name: "Choose folder…" }).click();
  await p.locator('button:has-text("Start session"):enabled').waitFor();
  assert.equal(
    await p.getByLabel("Local folder").inputValue(),
    sampleWorkspace,
  );
  await p.screenshot({
    path: `${screens}/studio-02-coding-agent-setup.png`,
    scale: "css",
  });

  await p.getByRole("button", { name: "Start session" }).click();
  await p.getByText("Workspace ready").waitFor();
  assert.equal(
    providerRequests.length,
    0,
    "Coding session startup must NEVER fire an unprompted LLM request",
  );
  const emptyCodingText = await p.locator("body").innerText();
  assert(!emptyCodingText.includes("Accept finding"));
  assert(!emptyCodingText.includes("Findings (0)"));

  // Verify PermissionPicker in Composer opens upward and defaults to Supervised
  const permBtn = p.locator(".composer .perm-trigger");
  await permBtn.click();
  await p.locator(".composer .perm-popover").waitFor();
  await p.getByRole("option", { name: /Supervised/ }).click();

  // Verify composer minimum height matches roomy 2-line prompt card
  const composerMetrics = await p.locator(".drost-compose .composer").evaluate((el) => {
    const ta = el.querySelector("textarea");
    return {
      cardHeight: Math.round(el.getBoundingClientRect().height),
      taHeight: ta ? Math.round(ta.getBoundingClientRect().height) : 0,
    };
  });
  assert(
    composerMetrics.cardHeight >= 110 && composerMetrics.taHeight >= 74,
    `Expected roomy composer card >=110px / textarea >=74px, got ${JSON.stringify(composerMetrics)}`,
  );

  // Send explicit user prompt -> Read runs freely -> Bash prompts via ACP session/request_permission -> Approve -> >256 thinking chunks + full final synthesis response!
  await p
    .getByRole("textbox", { name: "Message" })
    .fill("Read README.md and run verification command.");
  await p.getByRole("button", { name: "Send message" }).click();

  const permCard = p.getByRole("region", { name: "Tool permission request" });
  await permCard.waitFor();
  assert((await permCard.innerText()).includes("Permission required · Bash"));
  await button("Agent activity").click();
  await dock.getByText(/awaiting approval/).waitFor();
  await permCard.getByRole("button", { name: "Allow once" }).click();

  // Verify live working indicators mid-run (after interim prose + completed tool calls + subsequent reasoning!)
  await round3Thinking;
  const liveTurn = p.locator('[data-testid="live-turn-work"]');
  await liveTurn.waitFor();
  assert.match(
    await liveTurn.locator(".live-work-header").innerText(),
    /^Working for /,
  );
  await liveTurn
    .locator(".live-thought-item")
    .filter({ hasText: "Synthesizing workspace findings." })
    .waitFor();
  const tailRow = liveTurn.locator(".live-tail-row");
  await tailRow.waitFor();
  assert.equal((await tailRow.innerText()).trim(), "Thinking");

  // Verify chronological vertical layout: interim prose appears ABOVE subsequent tool/thought rows, and Thinking shimmer sits at the very bottom; Copy/Branch footer is hidden while running
  const midRunOrder = await liveTurn.evaluate((el) => {
    const prose = el.querySelector(".live-prose-segment");
    const thought = el.querySelector(".live-thought-item");
    const tail = el.querySelector(".live-tail-row");
    const draft = el.closest(".draft");
    return {
      proseCount: el.querySelectorAll(".live-prose-segment").length,
      toolCount: el.querySelectorAll(".live-tool-item").length,
      hasProse: Boolean(prose),
      hasThought: Boolean(thought),
      hasTail: Boolean(tail),
      proseTop: prose ? Math.round(prose.getBoundingClientRect().top) : 0,
      thoughtTop: thought ? Math.round(thought.getBoundingClientRect().top) : 0,
      tailTop: tail ? Math.round(tail.getBoundingClientRect().top) : 0,
      footCount: draft ? draft.querySelectorAll(".dc-turn-foot").length : -1,
    };
  });
  assert(
    midRunOrder.proseCount === 1 &&
      midRunOrder.toolCount === 2 &&
      midRunOrder.hasProse &&
      midRunOrder.hasThought &&
      midRunOrder.hasTail &&
      midRunOrder.proseTop < midRunOrder.thoughtTop &&
      midRunOrder.thoughtTop < midRunOrder.tailTop &&
      midRunOrder.footCount === 0,
    `Expected chronological 1 prose -> 2 tools -> thought -> Thinking shimmer tail with 0 footers, got ${JSON.stringify(midRunOrder)}`,
  );

  // Verify top header Working pill and vibrant red circular Stop button (without redundant disabled gray Send button)
  await p.locator(".fw-working-pill").waitFor();
  await p.locator('button.send.dc-stop[aria-label="Stop active run"]').waitFor();
  assert.equal(
    await p.locator(".drost-compose button.send:not(.dc-stop)").count(),
    0,
  );

  // Verify pinned bottom sidebar Working shelf stays visible with spinning cyan timer even when Red mode filter is selected!
  await p
    .getByRole("group", { name: "Filter by mode" })
    .getByRole("button", { name: "Red" })
    .click();
  const workingShelf = p.locator(".rail-working-shelf");
  await workingShelf.waitFor();
  assert.match(
    await workingShelf.locator(".nav-working-badge").innerText(),
    /^Working \d+/,
  );
  assert(
    (await workingShelf.innerText()).includes(
      "Read README.md and run verification command.",
    ),
  );
  await p.screenshot({
    path: `${screens}/studio-03z-live-working-midrun.png`,
    scale: "css",
  });
  await p
    .getByRole("group", { name: "Filter by mode" })
    .getByRole("button", { name: "All" })
    .click();
  releaseRound3Final();

  await p
    .locator(".draft")
    .filter({
      hasText:
        "Read README.md and ran approved Bash check via Agent Core Rust: Workspace tools work end-to-end!",
    })
    .waitFor();

  assert.equal(
    await readFile(join(sampleWorkspace, "verified.txt"), "utf8"),
    "approved-by-user",
  );

  // Verify CommonMark/GFM structural parity: single loose <ol>, nested <ul>, bold-wrapping-code, inert file chips, GFM [!IMPORTANT] alert, borderless table + Copy table, and syntax highlighting
  const mdCheck = await p.locator(".draft .answer.drost-md").first().evaluate((el) => ({
    olCount: el.querySelectorAll(":scope > ol").length,
    nestedUlCount: el.querySelectorAll("ol > li > ul").length,
    rawDoubleStars: (el.textContent || "").includes("**"),
    agentChipCount: el.querySelectorAll('.md-file-chip[data-file-kind="agent"]').length,
    mdChipCount: el.querySelectorAll('.md-file-chip[data-file-kind="md"]').length,
    jsonChipCount: el.querySelectorAll('.md-file-chip[data-file-kind="data"]').length,
    anchorCount: el.querySelectorAll("a[href]").length,
    importantAlertCount: el.querySelectorAll('blockquote.md-alert[data-alert="important"]').length,
    tableCopyCount: el.querySelectorAll(".md-table-container .md-table-actions .copy-text").length,
    iconOnlyCodeHeaders: el.querySelectorAll(".snippet .snippet-lang-icon-only").length,
    highlightedSpans: el.querySelectorAll('.snippet:not([data-language="text"]) .drost-syntax span').length,
    plainTextSpans: el.querySelectorAll('.snippet[data-language="text"] .drost-syntax span').length,
  }));
  assert.equal(mdCheck.olCount, 1);
  assert.equal(mdCheck.nestedUlCount, 1);
  assert.equal(mdCheck.rawDoubleStars, false);
  assert.equal(mdCheck.agentChipCount, 1);
  assert.equal(mdCheck.mdChipCount, 1);
  assert.equal(mdCheck.jsonChipCount, 1);
  assert.equal(mdCheck.anchorCount, 0);
  assert.equal(mdCheck.importantAlertCount, 1);
  assert.equal(mdCheck.tableCopyCount, 1);
  assert.equal(mdCheck.iconOnlyCodeHeaders, 4);
  assert(mdCheck.highlightedSpans >= 25, `Expected syntax spans >= 25, got ${mdCheck.highlightedSpans}`);
  assert.equal(mdCheck.plainTextSpans, 0);

  await p.screenshot({
    path: `${screens}/studio-03f-t3-codeblocks-parity.png`,
    scale: "css",
  });

  // Scroll up to top of turn -> verify floating "Scroll to end" pill renders visibly above the composer!
  await p.locator(".timeline").evaluate((el) => {
    el.scrollTop = 0;
  });
  const scrollToEndBtn = p.locator(".dc-latest > button");
  await scrollToEndBtn.waitFor();
  const pillBounds = await p.evaluate(() => {
    const pill = document.querySelector(".dc-latest > button");
    const comp = document.querySelector(".composer-wrap .composer");
    return {
      pillBottom: pill ? Math.round(pill.getBoundingClientRect().bottom) : 0,
      compTop: comp ? Math.round(comp.getBoundingClientRect().top) : 0,
    };
  });
  assert(
    pillBounds.pillBottom > 0 &&
      pillBounds.pillBottom <= pillBounds.compTop &&
      pillBounds.compTop - pillBounds.pillBottom <= 24,
    `Expected Scroll to end pill 0-24px above composer, got ${JSON.stringify(pillBounds)}`,
  );

  await p.screenshot({
    path: `${screens}/studio-03a-coding-markdown-parity.png`,
    scale: "css",
  });

  // Click bare-basename file chip `architecture.md` -> resolves to `docs/architecture.md` in File Preview Modal!
  await p
    .locator('.draft .md-file-chip[data-file-kind="md"]')
    .filter({ hasText: "architecture.md" })
    .click();
  const fpDialog = p.locator("dialog.fp-dialog");
  await fpDialog.waitFor();
  await fpDialog
    .getByRole("heading", { name: "DeepSeek Harness Architecture" })
    .waitFor();
  assert(
    (await fpDialog.locator(".fp-breadcrumbs").innerText()).includes(
      "architecture.md",
    ),
  );
  await p.screenshot({
    path: `${screens}/studio-03d-file-preview-modal.png`,
    scale: "css",
  });

  // Click nested relative link `[primer](./primer.md)` inside rendered Markdown -> resolves `docs/primer.md`!
  await fpDialog.getByRole("button", { name: "primer", exact: true }).click();
  await fpDialog.getByRole("heading", { name: "Cordis Primer" }).waitFor();
  await fpDialog.getByRole("button", { name: "Previous file" }).click();
  await fpDialog
    .getByRole("heading", { name: "DeepSeek Harness Architecture" })
    .waitFor();

  // Toggle `</>` raw source view and back to rendered Markdown
  await fpDialog.getByRole("button", { name: "View raw source" }).click();
  await fpDialog.locator('.fp-code-row[data-code-line="1"]').waitFor();
  await fpDialog.getByRole("button", { name: "Render Markdown" }).click();
  await fpDialog
    .getByRole("heading", { name: "DeepSeek Harness Architecture" })
    .waitFor();

  // Click "Open in panel" -> modal closes and docked side-by-side File Panel opens!
  await fpDialog.getByRole("button", { name: "Open in panel" }).click();
  await fpDialog.waitFor({ state: "hidden" });
  const fpDock = p.locator("aside.fp-dock");
  await fpDock.waitFor();
  await fpDock
    .getByRole("heading", { name: "DeepSeek Harness Architecture" })
    .waitFor();
  await p.screenshot({
    path: `${screens}/studio-03e-file-preview-panel.png`,
    scale: "css",
  });

  // Click `src/Controls.tsx:42` chip -> opens modal directly at highlighted line 42!
  await p
    .locator('.draft .md-file-chip[data-file-kind="ts"]')
    .filter({ hasText: "src/Controls.tsx:42" })
    .click();
  await fpDialog.waitFor();
  const revealedLine = fpDialog.locator(
    '.fp-code-row[data-code-line="42"][data-reveal="true"]',
  );
  await revealedLine.waitFor();
  assert((await revealedLine.innerText()).includes("line-42-verified"));
  await fpDialog.getByRole("button", { name: "Close file preview" }).click();
  await fpDialog.waitFor({ state: "hidden" });
  await fpDock.getByRole("button", { name: "Close file panel" }).click();
  await fpDock.waitFor({ state: "hidden" });

  // Structured tool rows, reasoning, and interim pre-tool commentary auto-collapse into "Worked for Xs" summary
  const workFoldBtn = p.locator(".work-fold-toggle").first();
  await workFoldBtn.waitFor();
  assert.equal(await workFoldBtn.getAttribute("aria-expanded"), "false");
  assert.match(await workFoldBtn.innerText(), /^Worked for /);
  const collapsedDraftText = await p.locator(".draft").first().innerText();
  assert(
    !collapsedDraftText.includes("Inspecting workspace README…"),
    "Interim pre-tool narration should fold inside collapsed Worked for Xs",
  );
  assert(
    collapsedDraftText.includes(
      "Read README.md and ran approved Bash check via Agent Core Rust",
    ),
  );

  // Verify left-gutter vertical prompt navigation scrubber & hover preview card
  const scrubberTick = p.locator(".turn-scrub-tick").first();
  await scrubberTick.waitFor();
  await scrubberTick.hover();
  const scrubberCard = p.locator(".turn-scrub-card");
  await scrubberCard.waitFor();
  assert(
    (await scrubberCard.innerText()).includes(
      "Read README.md and run verification command.",
    ),
  );
  await p.screenshot({
    path: `${screens}/studio-03b-scrubber-hover.png`,
    scale: "css",
  });
  await p.mouse.move(700, 120);

  // Expand WorkTraceFold to verify exact chronological ordering: interim prose -> Read tool -> Bash tool -> Thought -> final answer
  await workFoldBtn.click();
  assert.equal(await workFoldBtn.getAttribute("aria-expanded"), "true");
  const draftText = await p.locator(".draft").first().innerText();
  assert(draftText.includes("Inspecting workspace README…"));
  assert(!draftText.includes("• Read"));
  assert.equal(await p.locator(".tool-row").count(), 2);
  assert.equal(await p.locator(".thought-row").count(), 1);
  assert.equal(await p.locator(".accept-btn").count(), 0);
  const expandedOrder = await p.locator(".draft").first().evaluate((draftEl) => {
    const foldProse = draftEl.querySelector(".work-fold-body .work-fold-prose");
    const tools = draftEl.querySelectorAll(".work-fold-body .tool-row");
    const thought = draftEl.querySelector(".work-fold-body .thought-row");
    const finalAns = draftEl.querySelector(":scope > .answer.drost-md");
    const top = (el) => (el ? Math.round(el.getBoundingClientRect().top) : -1);
    return {
      proseTop: top(foldProse),
      tool1Top: top(tools[0]),
      tool2Top: top(tools[1]),
      thoughtTop: top(thought),
      finalTop: top(finalAns),
    };
  });
  assert(
    expandedOrder.proseTop > 0 &&
      expandedOrder.proseTop < expandedOrder.tool1Top &&
      expandedOrder.tool1Top < expandedOrder.tool2Top &&
      expandedOrder.tool2Top < expandedOrder.thoughtTop &&
      expandedOrder.thoughtTop < expandedOrder.finalTop,
    `Expected chronological fold order prose -> tool1 -> tool2 -> thought -> final, got ${JSON.stringify(expandedOrder)}`,
  );
  await p.screenshot({
    path: `${screens}/studio-03g-work-fold-expanded.png`,
    scale: "css",
  });
  await workFoldBtn.click();
  assert.equal(await workFoldBtn.getAttribute("aria-expanded"), "false");

  await dock.getByText(/Tool calls · 2/).waitFor();
  assert.equal(await dock.locator(".fd-tool").count(), 2);
  await fits(".work,.composer,.fd-body,.fd-tabs,.timeline");
  await p.screenshot({
    path: `${screens}/studio-03-coding-agent-live.png`,
    scale: "css",
  });

  // 5. Start a 1-click Red Web App Engagement (no bottom composer, Alpha badges on Network/Appliance, isolated ~/.drost-studio/engagements sandbox)
  await p.getByRole("button", { name: "New session", exact: true }).click();
  await p.getByRole("button", { name: "Red Agent", exact: true }).click();
  assert.equal(
    await p.locator('textarea[aria-label="Initial investigation question"]').count(),
    0,
    "Red Agent launch screen must not render a bottom chat prompt box",
  );
  assert.equal(await p.getByLabel("Include subdomains").count(), 0);
  assert.equal(await p.getByLabel("Probe HTTP security headers").count(), 0);

  // Verify Network & Appliance Alpha banners inside Red Agent
  await p.getByRole("button", { name: "Network", exact: true }).click();
  await p.getByText("Autonomous Network & CIDR Engagements").waitFor();
  await p.getByRole("button", { name: "Appliance", exact: true }).click();
  await p.getByText("Autonomous Appliance & Edge Engagements").waitFor();
  await p.getByRole("button", { name: "Switch to Web App Engagement" }).click();

  await p.getByLabel("Target URL").fill("https://app.internal");
  await p.getByLabel("Login profile").selectOption("credentials");
  await p.getByLabel("Auth username").fill("pentester@app.internal");
  await p.getByLabel("Auth password").fill("s3cret-red-pass!");
  await p.getByLabel("Login URL").fill("https://app.internal/login");
  await p.locator('input[aria-label="Authentication files"]').setInputFiles({
    name: "session-auth.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"jwt":"eyJhbGciOiJIUzI1NiJ9.e2e"}'),
  });
  await p.getByRole("button", { name: "Remove session-auth.json" }).waitFor();
  await p
    .getByLabel("Scope notes")
    .fill("Observed /admin login endpoint exposed.");
  await p.getByLabel("Tool autonomy").selectOption("bypassPermissions");
  await p.screenshot({
    path: `${screens}/studio-03b-red-webapp-setup.png`,
    scale: "css",
  });
  await p.getByRole("button", { name: "Start Engagement" }).click();
  await p
    .locator(".draft")
    .filter({ hasText: "Red Web App engagement complete" })
    .waitFor();

  // Verify Target URL auto-title, zero E1/Findings chrome, and isolated ~/.drost-studio/engagements sandbox!
  await p.locator(".top .heading").filter({ hasText: "app.internal" }).waitFor();
  await p.locator(".fw-mode").filter({ hasText: "Red · Web App" }).waitFor();
  assert.equal(await p.locator(".snapshot.dc-source").count(), 0);
  assert.equal(await p.locator(".accept-btn").count(), 0);
  assert.equal(await dock.locator(".fd-foot").count(), 0);
  const engagementsRoot = join(fakeHome, ".drost-studio", "engagements");
  const engagementDirs = await readdir(engagementsRoot);
  assert.equal(engagementDirs.length, 1);
  assert.match(engagementDirs[0], /^app-internal-[a-f0-9]+$/);
  assert.equal(
    await readFile(
      join(engagementsRoot, engagementDirs[0], "recon-notes.md"),
      "utf8",
    ),
    "# Recon Notes\n\n- Target: https://app.internal\n- Exposed `/admin` proxy route verified.\n",
  );
  await p.screenshot({
    path: `${screens}/studio-03d-red-engagement-live.png`,
    scale: "css",
  });

  // 6. Verify Blue Agent Alpha Preview on New Session UI, then exercise full Blue E1->E2 provenance engine
  await p.getByRole("button", { name: "New session", exact: true }).click();
  await p.getByRole("button", { name: "Blue Agent", exact: true }).click();
  await p
    .getByText("Blue Agent · Defensive Telemetry & Detection")
    .waitFor();
  assert.equal(
    await p.locator('textarea[aria-label="Initial investigation question"]').count(),
    0,
    "Blue Agent Alpha preview must not expose mock Auth Stream composer",
  );
  await p.screenshot({
    path: `${screens}/studio-03c-blue-setup.png`,
    scale: "css",
  });
  const createdBlueId = await p.evaluate(async () => {
    const bootRes = await window.studio.bootstrap();
    const choice =
      bootRes.data.providers.choices.find(
        (c) => c.model === "drost-cyber-pro",
      ) || bootRes.data.providers.choices[0];
    const res = await window.studio.createCase({
      mode: "Blue",
      subject: "Events",
      title: "Portal sign-in review",
      sourceType: "sample_stream",
      streamIndex: 0,
      rangeIndex: 0,
      providerId: choice.providerId,
      routeVersion: choice.routeVersion,
      model: choice.model,
      question:
        "What explains the rejected sign-ins? Which events should I review first?",
    });
    if (!res.ok) throw new Error(res.error.message);
    return res.data.id;
  });
  await p.reload();
  await p
    .locator(".sessions button.session")
    .filter({ hasText: "Portal sign-in review" })
    .first()
    .click();
  assert.ok(createdBlueId);
  await p
    .locator(".draft")
    .filter({ hasText: "Primary Blue event review on E1" })
    .waitFor();

  const cite = (ref) =>
    p.locator(".draft .cite-pill").filter({ hasText: ref }).first();
  const matched = dock.getByText("Citation matched");
  await p.locator(".accept-btn:enabled").first().waitFor();
  await cite("E1#015").click();
  await matched.waitFor();
  await dock.getByText(/mfa_challenge_expired/).waitFor();
  await button("Timeline & notes", dock).click();
  await p
    .locator(".rv-detail")
    .getByText("[E1#015]", { exact: true })
    .waitFor();
  await button("Close review").click();
  await p.locator(".accept-btn").first().click();
  const finding = "Expired MFA challenge";
  await p.getByLabel("Finding title").fill(finding);
  await p
    .getByLabel("Reviewed conclusion")
    .fill(
      "The portal rejected the sign-in when the challenge expired. The sample does not establish a compromise.",
    );
  await button("Accept finding", p.locator("dialog[open]")).click();
  await dock.locator(".fd-action").filter({ hasText: finding }).waitFor();
  await p.getByRole("button", { name: "Ask another agent" }).click();
  await p.locator("dialog .mp-trigger").click();
  await p.getByRole("option", { name: /drost-independent-v2/ }).click();
  await p.getByRole("button", { name: "Compare drafts" }).click();
  await p
    .locator(".draft")
    .filter({ hasText: "Second opinion on frozen E1" })
    .waitFor();

  await dock.getByText(/1 second opinion on E1/).waitFor();
  await cite("E1#015").click();
  await matched.waitFor();
  await p.mouse.move(8, 100);
  await shot("studio-04-investigation");
  await dock
    .locator(".fd-action")
    .filter({ hasText: "Second opinion" })
    .first()
    .click();
  await p
    .locator(".dc-selected")
    .filter({ hasText: "Second opinion on frozen E1" })
    .waitFor();
  await p.getByRole("button", { name: "Refresh evidence" }).click();
  await p.getByRole("button", { name: "Capture E2" }).click();
  await p
    .locator(".draft")
    .filter({ hasText: "Refreshed Blue analysis on E2" })
    .waitFor();
  await p.screenshot({
    path: `${screens}/studio-04-blue-workspace.png`,
    scale: "css",
  });

  await p.locator(".fw-mode").filter({ hasText: "E2" }).waitFor();
  await cite("E1#015").click();
  await matched.waitFor();
  assert.equal(await dock.getByLabel("Evidence revision").inputValue(), "1");
  assert.ok(await button("Insert reference", dock).isDisabled());
  await dock.getByText(/1 second opinion on E1/).click();
  for (const side of ["Left", "Right"])
    assert.match(
      await p
        .getByLabel(side + " run")
        .locator("option:checked")
        .innerText(),
      /· E1 ·/,
    );
  await button("Close review").click();
  await dock.locator(".fd-action").filter({ hasText: finding }).click();
  await p
    .locator(".rv-dialog")
    .getByRole("button", { name: "Findings", pressed: true })
    .waitFor();
  await button("Close review").click();
  await cite("E2#129").click();
  await matched.waitFor();
  await dock.getByText(/Late arrival from edge/).waitFor();
  const requestsBefore = providerRequests.length;
  await button("Insert reference", dock).click();
  assert.equal((await msg.inputValue()).trim(), "[E2#129]");
  await msg.fill("Review @E2#129");
  await p.getByRole("listbox", { name: "Evidence references · E2" }).waitFor();
  await msg.press("Tab");
  assert.equal((await msg.inputValue()).trim(), "Review [E2#129]");
  await msg.fill("$");
  await p.getByRole("option", { name: /Browse skills/ }).click();
  await p.locator(".cat-shell").waitFor();
  await p.keyboard.press("Escape");
  await msg.fill("");
  await button("All records", dock).click();
  await button("Flagged", dock).click();
  await dock.getByLabel("Filter evidence").fill("E2#129");
  await dock.locator(".fd-list button").filter({ hasText: "E2#129" }).click();
  await button("Reports", dock).click();
  await button("Generate draft").click();
  await p.waitForFunction(
    (t) => document.querySelector(".rv-editor")?.value.includes(t),
    finding,
  );
  await button("Save version").click();
  await p.getByText("Saved a local version.").waitFor();
  await button("Close review").click();
  await p.keyboard.press("Meta+Shift+F");
  await button("Exit focus mode").waitFor();
  assert.equal(await dock.count(), 0);
  await p.keyboard.press("Meta+Shift+F");
  await dock.waitFor();
  const handle = p.getByRole("separator", { name: "Resize inspector" });
  await handle.press("ArrowLeft");
  assert.equal(await handle.getAttribute("aria-valuenow"), "292");
  await size(800, 620);
  await p.locator(".app.narrow").waitFor();
  await cite("E2#129").click();
  await matched.waitFor();
  await fits(".fd-tabs,.fd-body,.top,.work,.composer");
  await shot("studio-05-compact-record");
  await p.keyboard.press("Escape");
  await dock.waitFor({ state: "hidden" });
  await size(1440, 900);
  await button("Show sidebar").click();
  await p.keyboard.press("Meta+Shift+E");
  await dock.waitFor();
  await p.locator(".rail-modes [data-mode=Blue]").click();
  await button("Saved views").click();
  await p.getByRole("menuitem", { name: /Save current view/ }).click();
  await p.getByLabel("View name").fill("Blue only");
  await p.getByLabel("View name").press("Enter");
  await p.locator(".rail-modes button").first().click();
  assert.equal(
    providerRequests.length,
    requestsBefore,
    "Review, mentions and shortcuts must never submit a turn",
  );
  // 7. Reload and confirm all 3 real sessions (Coding, Red, Blue) persist with zero fake projects
  await p.reload();
  await p
    .locator(".draft")
    .filter({ hasText: "Refreshed Blue analysis on E2" })
    .waitFor();
  assert.equal(await p.locator(".sessions button.session").count(), 3);
  assert.equal(await p.locator(".proj-chip").count(), 0);

  await button("Saved views").click();
  await p.getByRole("menuitem", { name: /Blue only/ }).click();
  assert.equal(await p.locator(".sessions button.session").count(), 1);
  assert.equal(
    await p
      .getByRole("separator", { name: "Resize inspector" })
      .getAttribute("aria-valuenow"),
    "292",
  );
  await button("Reports", dock).click();
  assert.ok(
    (await p.locator(".rv-reports option").allTextContents()).some((v) =>
      v.includes("1"),
    ),
  );
  await button("Close review").click();
  await cite("E1#015").click();
  await matched.waitFor();
  await dock.locator(".fd-action").filter({ hasText: finding }).waitFor();
  await p.locator('.ws-tab.active button[aria-label^="Close tab"]').click();
  await p.locator(".fw-mode").filter({ hasText: "Red" }).waitFor();
  await p.keyboard.press("Meta+Shift+T");
  await p.locator(".fw-mode").filter({ hasText: "Blue" }).waitFor();
  await p.locator(".rail-modes button").first().click();
  await p.evaluate(() => {
    const k = "drost.studio.preferences.v1";
    localStorage.setItem(
      k,
      JSON.stringify({
        ...JSON.parse(localStorage.getItem(k) || "{}"),
        appearance: "light",
      }),
    );
  });
  // Close the entire test app; this is not just a renderer reload. No provider prompt or permission replay.
  await app.close();
  app = await launch();
  const restored = await app.firstWindow({ timeout: 12000 });
  restored.setDefaultTimeout(12000);
  restored.on("pageerror", (e) => errors.push(String(e)));
  restored.on("request", (r) => {
    if (!r.url().startsWith("file:")) externalRequests.push(r.url());
  });
  const reopened = restored.locator(".fd");
  await restored
    .locator('html[data-studio-color="light"] .draft .cite-pill')
    .filter({ hasText: "E1#015" })
    .first()
    .click();
  await reopened.getByText("Citation matched").waitFor();
  assert.equal(
    await reopened.getByLabel("Evidence revision").inputValue(),
    "1",
  );
  await reopened.locator(".fd-action").filter({ hasText: finding }).waitFor();
  await restored.screenshot({
    path: `${screens}/studio-06-return-light.png`,
    scale: "css",
    animations: "disabled",
  });
  await button("Reports", reopened).click();
  assert.equal(await restored.getByLabel("Report versions").inputValue(), "1");
  assert.ok(
    (await restored.getByLabel("Markdown report").inputValue()).includes(
      finding,
    ),
  );
  assert.equal(providerRequests.length, requestsBefore);
  assert.deepEqual(externalRequests, []);
  assert.deepEqual(errors, []);
  console.log(
    `All E2E checks passed (${pkgPath ? "Packaged distribution" : "Source workspace"}, ${providerRequests.length} live ACP->Rust->SSE model turns including interactive tool permissions and >256-chunk thinking synthesis; matched historical citation, second opinion, finding and saved report across a cold restart).`,
  );
} finally {
  server.close();
  server.closeAllConnections();
  if (app) {
    const child = app.process();
    await Promise.race([
      app.close().catch(() => {}),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        /* already exited */
      }
    }
  }
  await rm(tempRoot, { recursive: true, force: true });
}
