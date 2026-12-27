import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, link, symlink, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import review from "../desktop/files.cjs";

async function fixture(t) {
  const base = await mkdtemp(fileURLToPath(new URL("review-fixture-", import.meta.url)));
  t.after(async () => {
    await rm(base, { recursive: true, force: true });
  });
  const root = join(base, "project");
  await mkdir(join(root, "src"), { recursive: true });
  const doc = {
    id: "case-fixture",
    mode: "Coding",
    sourceLabel: root,
    config: { mode: "Coding", sourceType: "local_workspace", workspacePath: root },
    runs: [],
  };
  const cases = { getCase: () => doc };
  const run = (op, payload) => review.files(cases, doc.id, op, payload);
  const put = (name, data) => writeFile(join(root, name), data);
  await put("src/item.js", "first\r\nSecond []\n");
  await put("note.md", "Second");
  return { run, base, root, doc, put };
}

test("case authority is required on each call and payload cannot choose a root", async (t) => {
  const { run, doc, root, base } = await fixture(t);
  await writeFile(join(base, "note.md"), "not in scope");
  assert.deepEqual((await run("read", { path: "note.md", root: base })).lines, ["Second"]);
  for (const path of [
    "/",
    "..",
    "src/../note.md",
    "src//item.js",
    "src\\item.js",
    "C:note.md",
    "note.md\0",
    "./note.md",
    null,
    {},
    ["note.md"],
  ]) {
    await assert.rejects(run("read", { path }));
  }
  await assert.rejects(run("execute"));
  await assert.rejects(run("search", { path: base, query: "Second" }));
  doc.mode = "Blue";
  await assert.rejects(run("list"), /Coding session/);
  doc.mode = "Coding";
  for (const path of ["", "/", "project", root + "/..", root + "/.git"]) {
    doc.config.workspacePath = doc.sourceLabel = path;
    await assert.rejects(run("list"));
  }
});

test("folder tree, UTF-8 preview, literal scoped hits, limits and missing files", async (t) => {
  const { run, put } = await fixture(t);
  assert.deepEqual(
    (await run("list")).entries.map((e) => e.path),
    ["src", "note.md"],
  );
  assert.deepEqual((await run("read", { path: "src/item.js" })).lines, ["first", "Second []", ""]);
  assert.deepEqual((await run("search", { path: "src", query: "SECOND []" })).hits, [
    { path: "src/item.js", line: 2, excerpt: "Second []" },
  ]);
  assert.equal((await run("search", { query: "second" })).hits.length, 2);
  await assert.rejects(run("search", { query: " " }));
  await assert.rejects(run("search", { query: "x".repeat(121) }));
  await put("many.txt", "match\n".repeat(90));
  const results = await run("search", { query: "match" });
  assert.equal(results.limited, true);
  assert.equal(results.hits.length, 80);
  await assert.rejects(run("read", { path: "gone.md" }), /no longer here/);
  await assert.rejects(run("git"), /No supported/);
});

test("links, private files, binary and oversized data are not searchable or readable", async (t) => {
  const { run, put, base, root } = await fixture(t);
  await writeFile(join(base, "outside"), "hidden");
  await symlink(base, join(root, "escape"));
  await symlink(join(root, "note.md"), join(root, "alias"));
  await link(join(base, "outside"), join(root, "hard"));
  const blocked = [
    "credentials.json",
    ".env.local",
    "secrets.yml",
    "id_ed25519",
    "a.key",
    "client.pem",
    ".gitconfig",
  ];
  for (const file of blocked) await put(file, "hidden");
  const names = (await run("list")).entries.map((e) => e.name);
  assert.deepEqual(names, ["src", "note.md"]);
  await put("binary", Buffer.from([0xff, 0]));
  await put("plain.txt", "-----BEGIN RSA PRIVATE KEY-----\nhidden");
  await put("config.yml", "api_key: hidden");
  await put("big", "hidden".repeat(25000));
  await put("tall", "hidden\n".repeat(4001));
  for (const path of [
    ...blocked,
    "escape/outside",
    "hard",
    "alias",
    "binary",
    "plain.txt",
    "config.yml",
    "big",
    "tall",
  ])
    await assert.rejects(run("read", { path }));
  await assert.rejects(run("list", { path: "escape" }));
  assert.deepEqual((await run("search", { query: "hidden" })).hits, []);
  await rename(root, join(base, "old"));
  await symlink(join(base, "old"), root);
  await assert.rejects(run("list"));
});

test("turn references are restricted to reported safe paths, including removed files", async (t) => {
  const { run, doc, root } = await fixture(t);
  doc.runs.push({
    id: "turn-1",
    toolCalls: [
      {
        name: "Read",
        locations: [join(root, "src/item.js"), ".env", "../outside", root + "-other/file"],
      },
      { kind: "edit", input: { file_path: "./src/item.js" } },
      { name: "Tool", input: { path: "gone.md" } },
      { name: "Shell", input: { command: "note.md" } },
    ],
  });
  assert.deepEqual((await run("turn", { runId: "turn-1" })).entries, [
    { path: "src/item.js", action: "Read · Edit", missing: false },
    { path: "gone.md", action: "Tool", missing: true },
  ]);
  await assert.rejects(run("turn", { runId: "other" }));
});

test("local HEAD history, tracked changes and diffs without a Git executable or config", async (t) => {
  const { run, put, root, base } = await fixture(t);
  async function object(type, data) {
    const body = Buffer.from(data);
    const raw = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]);
    const hash = createHash("sha1").update(raw).digest("hex");
    const dir = `.git/objects/${hash.slice(0, 2)}`;
    await mkdir(join(root, dir), { recursive: true });
    await put(`${dir}/${hash.slice(2)}`, deflateSync(raw));
    return hash;
  }
  const blob = await object("blob", "first");
  const tree = await object(
    "tree",
    Buffer.concat(
      ["gone.js", "note.md", ".env"].map((name) =>
        Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(blob, "hex")]),
      ),
    ),
  );
  const old = await object("commit", `tree ${tree}\n\nFirst draft\n`);
  const head = await object("commit", `tree ${tree}\nparent ${old}\n\nUpdate draft\n`);
  await mkdir(join(root, ".git/refs/heads"), { recursive: true });
  await put(".git/HEAD", "ref: refs/heads/main\n");
  await put(".git/refs/heads/main", head);
  await symlink(base, join(root, ".git/config"));
  const git = await run("git");
  assert.equal(git.branch, "main");
  assert.deepEqual(
    git.history.map((h) => h.subject),
    ["Update draft", "First draft"],
  );
  assert.deepEqual(git.changes, [
    { path: "gone.js", status: "Deleted" },
    { path: "note.md", status: "Modified" },
  ]);
  assert.deepEqual(await run("diff", { path: "note.md" }), {
    hash: head.slice(0, 8),
    before: ["first"],
    after: ["Second"],
  });
  assert.deepEqual((await run("diff", { path: "gone.js" })).after, []);
  await assert.rejects(run("diff", { path: ".env" }));
  await assert.rejects(run("read", { path: ".git/HEAD" }));
  await put(".git/HEAD", "ref: refs/heads/../../outside\n");
  await assert.rejects(run("git"));
});
