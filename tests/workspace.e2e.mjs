import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdtemp,
  realpath,
  rename,
  rm,
  writeFile,
  readFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright-core";
import electronBinary from "electron";

const pkgPath = process.argv[2];
const root = await mkdtemp(join(tmpdir(), "drost-ws-"));
const home = await mkdtemp(join(root, "home-"));
const userData = await mkdtemp(join(root, "userdata-"));
const workspacePath = await realpath(await mkdtemp(join(root, "repo-")));
await writeFile(join(workspacePath, "notes.txt"), "Aster notebook fixture");
const database = join(userData, "studio-state", "workspace", "threads.sqlite");
const liveSnapshot = join(root, "in-flight.sqlite");
const env = { HOME: home, TMPDIR: root };
for (const key of ["USER", "PATH", "LANG", "SHELL", "LOGNAME"]) {
  if (process.env[key]) env[key] = process.env[key];
}

const model = "studio-workspace-test";
const answer = "The amberquartz marker belongs to A.";
const attachment = { name: "note-b.txt", text: "Only for the B draft." };
const draft = { text: "Unsent message in B", files: [attachment] };
const queuedText = "Wait for explicit resume.";
let requests = 0;
const server = createServer((_req, res) => {
  requests++;
  // Only the two explicitly submitted turns should ever reach this server.
  if (requests > 2) res.writeHead(409).end();
});

function finish(res) {
  const frame = (delta, finish_reason = null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-workspace",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta, finish_reason }],
    })}\n\n`;
  res.writeHead(200, {
    "content-type": "text/event-stream",
    connection: "close",
  });
  res.end(
    frame({ role: "assistant", content: answer }) +
      frame({}, "stop") +
      "data: [DONE]\n\n",
  );
}

async function ipc(page, method, ...args) {
  const result = await page.evaluate(
    ([method, ...args]) => window.studio[method](...args),
    [method, ...args],
  );
  if (!result.ok)
    throw new Error(`${method}: ${result.error.code}: ${result.error.message}`);
  return result.data;
}

function submit(page, thread, question) {
  return ipc(page, "workspace", "submit", thread.id, {
    question,
    providerId: thread.defaultProviderId,
    model,
    revision: thread.currentRevision,
  });
}

// Arm the request listener before submission. No response bytes are released
// until the test has observed the intended state in the real renderer.
async function holdTurn(page, thread, question) {
  const [[req, res], accepted] = await Promise.all([
    once(server, "request", { signal: AbortSignal.timeout(15000) }),
    submit(page, thread, question),
  ]);
  assert.equal(req.method, "POST");
  assert.equal(req.url, "/v1/chat/completions");
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  assert.equal(body.model, model);
  const messages = JSON.stringify(body.messages);
  assert(messages.includes(question));
  assert(!messages.includes(draft.text) && !messages.includes(attachment.text));
  const run = accepted.runs.at(-1);
  assert.equal(run.status, "running");
  assert.equal(run.question, question);
  return { res, run };
}

async function withStudio(test) {
  const app = await electron.launch({
    executablePath: pkgPath
      ? resolve(pkgPath, "Contents/MacOS/Drost Studio")
      : electronBinary,
    args: [
      ...(pkgPath ? [] : ["."]),
      `--user-data-dir=${userData}`,
      "--use-mock-keychain",
    ],
    env,
    timeout: 18000,
  });
  const errors = [];
  let result;
  try {
    const page = await app.firstWindow({ timeout: 12000 });
    page.setDefaultTimeout(12000);
    page.on("pageerror", (err) => errors.push(err));
    page.on("request", (req) => {
      if (!req.url().startsWith("file:"))
        errors.push(`Unexpected renderer request: ${req.url()}`);
    });
    const dir = await app.evaluate(({ app }) => app.getPath("userData"));
    assert.equal(await realpath(dir), await realpath(userData));
    await page.getByRole("navigation", { name: "Sessions" }).waitFor();
    assert.deepEqual(await page.pageErrors(), []);
    assert.equal(await page.evaluate(() => typeof window.require), "undefined");
    const identity = await app.evaluate(({ app }) => ({
      version: app.getVersion(),
      name: app.getName(),
      packaged: app.isPackaged,
      data: app.getPath("sessionData"),
      home: process.env.HOME,
    }));
    assert.equal(identity.name, "Drost Studio");
    assert.equal(identity.version, "0.1.0-alpha");
    assert.equal(identity.packaged, !!pkgPath);
    assert.equal(await realpath(identity.data), await realpath(userData));
    assert.equal(identity.home, home);
    const snapshot = await ipc(page, "bootstrap");
    assert.equal(
      snapshot.runtime.source,
      pkgPath ? "app-bundle" : "staged-runtime",
    );
    if (pkgPath)
      assert.equal(
        await realpath(snapshot.runtime.path),
        await realpath(resolve(pkgPath, "Contents/Resources/agent-core-acp")),
      );
    result = await test(page, app);
  } finally {
    await app.close();
    assert.deepEqual(errors, []);
  }
  assert.equal(requests, 2, "Unexpected model request or automatic replay");
  return result;
}

const row = (page, thread) =>
  page
    .locator("button.session")
    .and(page.getByTitle(thread.title, { exact: true }));
const current = (page, thread) =>
  row(page, thread).and(page.locator('[aria-current="page"]'));
const message = (page) =>
  page.getByRole("textbox", { name: "Message", exact: true });
const chip = (page) =>
  page.getByRole("button", { name: `Remove ${attachment.name}`, exact: true });

async function checkDraft(page, b) {
  await current(page, b).waitFor();
  await chip(page).waitFor();
  assert.equal(await message(page).inputValue(), draft.text);
  const detail = await ipc(page, "getCase", b.id);
  assert.deepEqual(detail.draft, draft);
  assert.deepEqual(detail.runs, []);
}

async function command(page, title) {
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+k" : "Control+k",
  );
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("> " + title);
  await palette.getByRole("option").filter({ hasText: title }).first().click();
}
async function extraChecks(page, app, a) {
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await command(page, "Project settings");
  const panel = page.locator(".project-settings");
  await panel.getByRole("button", { name: "Coding", exact: true }).click();
  const select = panel
    .getByRole("region", { name: "Coding session defaults" })
    .locator("select")
    .last();
  await select.selectOption("offline::offline-check");
  await click("Save defaults");
  await panel.waitFor({ state: "hidden" });
  await command(page, "Project settings");
  await panel.getByRole("button", { name: "Coding", exact: true }).click();
  assert.equal(await select.inputValue(), "offline::offline-check");
  await panel.getByRole("button", { name: "Cancel" }).click();
  assert.equal(
    (await ipc(page, "getCase", a.id)).defaultProviderId,
    a.defaultProviderId,
  );
  await command(page, "Skills, tools");
  await click("Add skill");
  await page.locator(".cat-editor input").fill("Summarize");
  await page
    .locator(".cat-editor textarea")
    .fill("Only insert this into my draft.");
  await click("Save skill");
  await click("Insert into draft");
  await page.waitForFunction(() =>
    document
      .querySelector('textarea[aria-label="Message"]')
      ?.value.includes("Only insert this into my draft."),
  );
  assert.equal((await ipc(page, "getCase", a.id)).runs.length, 0);
  await message(page).fill("");
  await command(page, "Review workspace files");
  await page.getByText("notes.txt", { exact: true }).first().click();
  await page
    .locator(".fr-preview")
    .getByText("Aster notebook fixture", { exact: false })
    .first()
    .waitFor();
  await click("Close workspace review");
  assert.equal(requests, 0, "A non-send operation prompted a model");
}
async function exercise(page, app) {
  // These redirects exist only in the isolated Playwright main process. Refuse any other path or dialog.
  await app.evaluate(
    ({ dialog, app }, { folder, file }) => {
      if (!app.commandLine.hasSwitch("use-mock-keychain"))
        throw Error("Mock keychain required");
      dialog.showMessageBox = async (...args) => {
        const opts = args.at(-1);
        if (
          opts.message === "Allow read-only review of this Coding folder?" &&
          opts.detail.startsWith(folder + "\n")
        )
          return { response: 1 };
        if (/^Restore [0-9]+ conversations to Archive\?$/.test(opts.message))
          return { response: 1 };
        throw Error("Unexpected dialog");
      };
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    },
    { folder: workspacePath, file: join(root, "fixture.drostbackup") },
  );
  assert.deepEqual(await ipc(page, "listCases"), []);
  const { providerId } = await ipc(page, "addProvider", {
    profile: "workspace-loopback",
    kind: "local",
    no_auth: true,
    model,
    base_url: `http://127.0.0.1:${server.address().port}/v1`,
  });
  const a = await ipc(page, "createCase", {
    title: "Session A",
    projectName: "Fixture lab",
    mode: "Coding",
    workspacePath,
    providerId,
    model,
    autoRun: false,
  });
  const b = await ipc(page, "workspace", "branch", a.id, "thread");
  assert.notEqual(b.id, a.id);
  assert.equal(b.parentId, a.id);
  // Hydrate the renderer with the IPC-created provider and sessions.
  await page.reload();
  await current(page, a).waitFor();
  await extraChecks(page, app, a);
  const first = await holdTurn(page, a, "Find the marker for A.");
  await row(page, a).getByText("Running", { exact: true }).waitFor();
  await row(page, b).click();
  await current(page, b).waitFor();
  await page.getByLabel("Attach context files").setInputFiles({
    name: attachment.name,
    mimeType: "text/plain",
    buffer: Buffer.from(attachment.text),
  });
  await chip(page).waitFor();
  await message(page).pressSequentially(draft.text);
  await checkDraft(page, b);
  assert.equal(
    (await ipc(page, "getCase", a.id)).runs.at(-1).status,
    "running",
  );

  finish(first.res);
  await row(page, a).getByRole("img", { name: "Unread" }).waitFor();
  assert(
    await message(page).evaluate((el) => el === document.activeElement),
    "A stole composer focus",
  );
  await checkDraft(page, b);
  const parent = await ipc(page, "getCase", a.id);
  assert.equal(parent.runs[0].status, "completed");
  assert.equal(parent.runs[0].answer, answer);
  assert.deepEqual(parent.draft, { text: "", files: [] });

  // Only the reply contains this term. Check the targeted run, not just the session title.
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+k" : "Control+k",
  );
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const search = palette.getByRole("combobox");
  await search.fill("amberquartz");
  await palette
    .getByRole("option")
    .filter({ hasText: "amberquartz" })
    .waitFor();
  await search.press("Enter");
  await page
    .locator(`[data-run-id="${first.run.id}"].dc-selected`)
    .filter({ hasText: answer })
    .waitFor();
  await current(page, a).waitFor();
  assert.equal(await message(page).inputValue(), "");
  assert.equal(await chip(page).count(), 0);

  await command(page, "Compare replies");
  await page
    .getByRole("button", { name: "Compare runs", pressed: true })
    .waitFor();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  const report = page.getByLabel("Markdown report");
  await report.fill("Report for sample@example.net on 192.0.2.11");
  await page.getByRole("button", { name: "Redact draft" }).click();
  await page.waitForFunction(
    () => !document.querySelector(".rv-editor").value.includes("@"),
  );
  const saved = await report.inputValue();
  assert(!saved.includes("192.0.2.11"));
  assert(saved.includes("Report for"));
  await page.getByRole("button", { name: "Save version" }).click();
  await page.getByText("Saved a local version.").waitFor();
  await page.getByRole("button", { name: "Close review" }).click();
  assert.equal(
    (await ipc(page, "getCase", a.id)).review.versions[0].markdown,
    saved,
  );
  await ipc(page, "workspace", "transfer", "backup");
  const backupBytes = await readFile(join(root, "fixture.drostbackup"));
  assert(!backupBytes.includes(answer));
  assert(!backupBytes.includes(draft.text));
  await ipc(page, "workspace", "transfer", "restore");
  const restored = (await ipc(page, "listCases")).filter((c) => c.archived);
  assert.equal(restored.length, 2);
  assert(restored.every((c) => !c.running && !c.needsApproval));
  const copy = await ipc(page, "getCase", restored.find((c) => c.parentId).id);
  assert.deepEqual(copy.draft, draft);
  assert.equal(copy.permissionMode, "default");
  assert.equal(copy.queuePaused, true);
  assert.equal(requests, 1);
  const fork = await ipc(
    page,
    "workspace",
    "branch",
    a.id,
    "branch",
    first.run.id,
  );
  assert.notEqual(fork.id, a.id);
  assert.equal(fork.parentId, a.id);
  assert.equal(fork.familyId, a.familyId);
  assert.equal(fork.runs.length, 1);
  assert.equal(fork.runs[0].inherited, true);
  assert.equal(fork.runs[0].answer, answer);
  const branch = await ipc(page, "updateCase", fork.id, {
    title: "Independent branch",
  });
  await row(page, branch).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await page.getByText("Archived 1 session", { exact: true }).waitFor();
  assert.equal((await ipc(page, "getCase", branch.id)).archived, true);
  await page
    .getByRole("button", { name: /^Archived/, expanded: false })
    .click();
  await row(page, branch).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Restore", exact: true }).click();
  await page.getByText("Restored 1 session", { exact: true }).waitFor();
  assert.equal((await ipc(page, "getCase", branch.id)).archived, false);
  await row(page, branch).click();
  await current(page, branch).waitFor();

  const { run } = await holdTurn(
    page,
    branch,
    "Keep this branch turn in flight.",
  );
  const pending = await submit(page, branch, queuedText);
  await page
    .getByRole("button", { name: "Pause queue", exact: true })
    .waitFor();
  assert.equal(pending.runs.at(-1).status, "running");
  assert.equal(pending.queuePaused, false);
  assert.equal(pending.queue.length, 1);
  assert.equal(pending.queue[0].text, queuedText);
  assert.deepEqual((await ipc(page, "getCase", a.id)).runs, parent.runs);

  // Normal quit deliberately marks running turns interrupted. Keep a consistent
  // pre-quit image as well, to test genuine orphan recovery without killing ACP.
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    await backup(db, liveSnapshot);
  } finally {
    db.close();
  }
  return { a, b, branch, run, queue: pending.queue };
}

async function checkRecovery(page, { a, b, branch, run, queue }) {
  await current(page, branch).waitFor();
  await page
    .locator(`[data-run-id="${run.id}"]`)
    .getByText(/Run interrupted/)
    .waitFor();
  await page
    .getByRole("button", { name: "Resume queue", exact: true })
    .waitFor();
  await row(page, b).click();
  await checkDraft(page, b);
  await row(page, branch).click();
  await current(page, branch).waitFor();
  const recovered = await ipc(page, "getCase", branch.id);
  assert.equal(recovered.archived, false);
  assert.equal(recovered.parentId, a.id);
  assert.equal(recovered.runs.length, 2);
  assert.equal(recovered.runs[0].answer, answer);
  assert.equal(recovered.runs[1].id, run.id);
  assert.equal(recovered.runs[1].status, "interrupted");
  assert.equal(recovered.queuePaused, true);
  assert.deepEqual(recovered.queue, queue);
  const original = await ipc(page, "getCase", a.id);
  assert.equal(original.runs.length, 1);
  assert.equal(original.title, a.title);
  assert.deepEqual(original.queue, []);
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const fixture = await withStudio(exercise);
  await withStudio((page) => checkRecovery(page, fixture));
  // Replace only this fixture's database, with both Electron processes exited.
  await rename(liveSnapshot, database);
  await withStudio((page) => checkRecovery(page, fixture));
  console.log(
    `Workspace E2E passed (${pkgPath ? "packaged" : "source"}): identity, defaults, catalog, file preview, focus, search, comparison, report redaction, encrypted backup/restore, branches, archive, restart and orphan recovery.`,
  );
} finally {
  server.close();
  server.closeAllConnections();
  await rm(root, { recursive: true, force: true });
}
