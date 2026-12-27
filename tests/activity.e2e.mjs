// A synthetic stdio agent, not an assertion that the bundled agent publishes plans.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import electronBinary from "electron";

const pkg = process.argv[2];
const root = await realpath(await mkdtemp(join(tmpdir(), "studio-activity-")));
const home = await mkdtemp(join(root, "home-"));
const userData = await mkdtemp(join(root, "profile-"));
const workspacePath = await mkdtemp(join(root, "workspace-"));
const env = { HOME: home, TMPDIR: root, PATH: process.env.PATH };
const errors = [];
let app, page;
async function launch() {
  app = await electron.launch({
    executablePath: pkg
      ? resolve(pkg, "Contents/MacOS/Drost Studio")
      : electronBinary,
    args: [
      ...(pkg ? [] : ["."]),
      `--user-data-dir=${userData}`,
      "--use-mock-keychain",
    ],
    env,
    timeout: 18000,
  });
  const info = await app.evaluate(({ app }) => [
    app.getName(),
    app.getPath("userData"),
    app.getPath("sessionData"),
    process.env.HOME,
    app.commandLine.hasSwitch("use-mock-keychain"),
    app.isPackaged,
  ]);
  assert.deepEqual(info, [
    "Drost Studio 0.7",
    userData,
    userData,
    home,
    true,
    !!pkg,
  ]);
  page = await app.firstWindow({ timeout: 12000 });
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => {
    if (!r.url().startsWith("file:")) errors.push(r.url());
  });
  await page.getByRole("navigation", { name: "Sessions" }).waitFor();
}
async function ipc(method, ...args) {
  const result = await page.evaluate(
    ([method, ...args]) => window.studio[method](...args),
    [method, ...args],
  );
  assert.ok(result.ok, `${method}: ${result.error?.message}`);
  return result.data;
}
const dock = () => page.locator(".fd");
const selector = () => dock().getByLabel("Select agent turn");
async function show(thread) {
  const row = page
    .locator("button.session")
    .and(page.getByTitle(thread.title, { exact: true }));
  await row.click();
  await row.and(page.locator('[aria-current="page"]')).waitFor();
  await page
    .getByRole("button", { name: "Agent activity", exact: true })
    .click();
}
async function checkPlan(status) {
  const list = dock().locator(".fd-plan");
  await list.getByLabel(status, { exact: true }).waitFor();
  assert.deepEqual(await list.locator("li").allTextContents(), ["Check scope"]);
  await dock()
    .getByText(
      status === "completed" ? /Agent plan · 1\/1/ : /Agent plan · 0\/1/,
    )
    .waitFor();
}
async function start(thread, question) {
  const state = await ipc("startRun", thread.id, {
    kind: "followup",
    question,
  });
  const run = state.runs.at(-1);
  assert.equal(run?.question, question, state.queueError);
  return run.id;
}
async function settled(thread, id, status = "completed") {
  // The preload emits run_finished after the final write. Observe it even for
  // fast turns that finish before startRun's IPC response reaches the test.
  await page.waitForFunction(
    ([caseId, id]) =>
      window.finished.some(([c, r]) => c === caseId && r === id),
    [thread.id, id],
  );
  const state = await ipc("getCase", thread.id);
  const run = state.runs.find((r) => r.id === id);
  assert.equal(run.status, status, run.error || state.queueError);
  assert.deepEqual(state.pendingPermissions, []);
  return run;
}
try {
  await launch();
  assert.deepEqual(await ipc("listCases"), []);
  const peer = await ipc("addRuntime", {
    name: "Fixture plan agent",
    command: process.execPath,
    args: [
      fileURLToPath(new URL("./fixtures/continuity-acp.mjs", import.meta.url)),
      "plans",
    ],
    useStudioProviders: false,
  });
  const create = (title) =>
    ipc("createCase", {
      title,
      workspacePath,
      mode: "Coding",
      runtimeId: peer.id,
      autoRun: false,
    });
  const a = await create("Activity A"),
    b = await create("Activity B");
  await page.reload();
  await show(a);
  await dock().getByText("No turns yet").waitFor();
  await page.evaluate(() => {
    window.planLog = [];
    window.finished = [];
    window.studio.watch((e) => {
      if (e.type === "run_plan") window.planLog.push(e);
      if (e.type === "run_finished") window.finished.push([e.caseId, e.runId]);
    });
  });
  const live = await start(a, "wait");
  await checkPlan("in progress");
  assert.equal((await ipc("getCase", a.id)).runs[0].status, "running");
  // Both fixture processes use the same native session ID. B must not replace A's plan or steal focus.
  const done = await start(b, "replace");
  await settled(b, done);
  await checkPlan("in progress");
  await show(b);
  await checkPlan("completed");
  assert.equal((await ipc("stopRun", a.id, live)).stopped, true);
  await settled(a, live, "cancelled");
  await checkPlan("completed");
  const cleared = await start(b, "clear");
  await settled(b, cleared);
  await dock().getByText("Agent cleared its plan.").waitFor();
  const absent = await start(b, "none");
  await settled(b, absent);
  await dock().getByText("No plan reported for this turn.").waitFor();
  assert.equal(await dock().locator(".fd-plan").count(), 0);
  const log = await page.evaluate(() => window.planLog);
  assert.deepEqual(
    log.map((e) => [e.caseId, e.runId, e.plan.map((s) => s.content)]),
    [
      [a.id, live, ["Check scope"]],
      [b.id, done, ["Check scope", "Report"]],
      [b.id, done, ["Check scope"]],
      [b.id, cleared, ["Check scope"]],
      [b.id, cleared, []],
    ],
  );
  await app.close();
  app = undefined;
  await launch();
  await show(b);
  await dock().getByText("No plan reported for this turn.").waitFor();
  await selector().selectOption(cleared);
  await dock().getByText("Agent cleared its plan.").waitFor();
  await selector().selectOption(done);
  await checkPlan("completed");
  await show(a);
  await dock()
    .getByText(/ACP v1 · cancelled/)
    .waitFor();
  await checkPlan("in progress");
  assert.equal((await ipc("getCase", a.id)).runs.length, 1);
  assert.equal((await ipc("getCase", b.id)).runs.length, 3);
  assert.deepEqual(errors, []);
  console.log(
    `Activity E2E passed (${pkg ? "packaged" : "source"}): synthetic ACP live plans, cross-session isolation, replacement, cancellation, cleared vs missing, historical selection and cold restart.`,
  );
} finally {
  if (app) await app.close();
  await rm(root, { recursive: true, force: true });
}
