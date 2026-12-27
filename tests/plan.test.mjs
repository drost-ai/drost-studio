import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CaseService } from "../desktop/cases.cjs";
import { HostStore } from "../desktop/store.cjs";
import { history } from "../desktop/threads.cjs";

const checking = {
  content: "Check scope",
  status: "in_progress",
  priority: "high",
};
const checked = {
  content: "Check scope",
  status: "completed",
  priority: "low",
};
const turn = (question) => ({ kind: "followup", question });

// Real run lifecycle and SQLite checkpoints, no host bootstrap, runtime lookup,
// credentials or provider. Only the synthetic stdio peer can be launched.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "studio-plan-test-"));
  const store = new HostStore(root);
  const peer = {
    id: "fixture",
    name: "Fixture",
    available: true,
    executablePath: process.execPath,
    args: [
      fileURLToPath(new URL("./fixtures/continuity-acp.mjs", import.meta.url)),
      "plans",
    ],
  };
  const events = [];
  const open = () =>
    new CaseService({
      store,
      profiles: {
        getRuntime: (id) => (id === peer.id ? peer : null),
        defaultProfileFor: () => ({
          id: "fixture",
          version: "1",
          digest: "fixture",
          display: { group: "Coding", label: "Synthetic" },
        }),
      },
      evidence: {
        captureSnapshot: () => ({ revision: 1, digest: "fixture", total: 0 }),
      },
      emit: (event) => events.push(event),
    });
  let cases = open();
  t.after(() => cases.shutdown());
  return {
    cases,
    plans: () => events.filter((e) => e.type === "run_plan"),
    create: () =>
      cases.createCase({
        mode: "Coding",
        workspacePath: root,
        runtimeId: peer.id,
        autoRun: false,
      }),
    async restart() {
      await cases.shutdown();
      cases = open();
      return cases;
    },
  };
}

test("run_plan follows the live run, persists replacements and never enters reconstructed context", async (t) => {
  const { cases, create, plans, restart } = fixture(t);
  const { id } = await create();
  const first = await cases.startRun(id, turn("replace"));
  const run = first.runs[0];
  assert.equal(run.status, "completed");
  assert.deepEqual(run.plan, [checked]);
  assert.deepEqual(first.pendingPermissions, []);
  assert.equal(first.permissionMode, "default");
  assert.doesNotMatch(history(first, 1, 4096).context, /Check scope/);
  const event = { type: "run_plan", caseId: id, runId: run.id };
  assert.deepEqual(plans(), [
    {
      ...event,
      plan: [
        checking,
        { content: "Report", status: "pending", priority: "medium" },
      ],
    },
    { ...event, plan: [checked] },
  ]);
  const second = (await cases.startRun(id, turn("clear"))).runs.at(-1);
  assert.equal(second.continuity, "Live");
  assert.deepEqual(second.plan, []);
  assert.deepEqual(plans().at(-1), { ...event, runId: second.id, plan: [] });
  const next = await restart();
  const resumed = await next.startRun(id, turn("none"));
  assert.equal(resumed.runs[2].continuity, "Resumed");
  assert.deepEqual(resumed.runs[0].plan, [checked]);
  assert.deepEqual(resumed.runs[1].plan, []);
  assert.ok(!Object.hasOwn(resumed.runs[2], "plan"));
  assert.equal(plans().length, 4);
  const failed = (await next.startRun(id, turn("error"))).runs.at(-1);
  assert.equal(failed.status, "failed");
  assert.deepEqual(next.doc(id).runs.at(-1).plan, [checking]);
});

test("a plan alone triggers partial saving and survives stop and interruption without cross-case events", async (t) => {
  const { cases, create, plans, restart } = fixture(t);
  const { id } = await create();
  const other = await create();
  const waiting = cases.startRun(id, turn("wait"));
  await t.waitFor(() => assert.equal(plans().length, 1));
  const live = cases.getCase(id).runs[0];
  assert.equal(live.status, "running");
  assert.deepEqual(live.plan, [checking]);
  assert.deepEqual(plans()[0], {
    type: "run_plan",
    caseId: id,
    runId: live.id,
    plan: [checking],
  });
  // Both peers report the same session ID; neither may affect the other run.
  await cases.startRun(other.id, turn("replace"));
  await t.waitFor(() =>
    assert.deepEqual(cases.doc(id).runs[0].plan, [checking]),
  );
  assert.equal(cases.doc(id).runs[0].status, "running");
  await cases.stopRun(id, live.id);
  assert.equal((await waiting).runs[0].status, "cancelled");
  assert.equal(plans().length, 3);
  const closing = cases.startRun(other.id, turn("wait"));
  await t.waitFor(() => assert.equal(plans().length, 4));
  const next = await restart();
  await closing;
  const interrupted = next.getCase(other.id).runs;
  assert.equal(interrupted[1].status, "interrupted");
  assert.deepEqual(interrupted[0].plan, [checked]);
  assert.deepEqual(interrupted[1].plan, [checking]);
  assert.deepEqual(next.getCase(id).runs[0].plan, [checking]);
  assert.equal(next.jobs.size, 0);

  // Old or restored data must pass the same admission rules on read.
  const restored = next.doc(other.id);
  restored.runs[0].plan[0]._meta = { ignored: true };
  restored.runs[1].plan = [{ ...checking, status: "invented" }];
  next.repo.put(restored);
  const visible = next.getCase(other.id).runs;
  assert.deepEqual(visible[0].plan, [checked]);
  assert.ok(!Object.hasOwn(visible[1], "plan"));
});
