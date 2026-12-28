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

test("generalized file link resolution: relative, baseDir, basename lookup, positions, anchors, folders and boundaries", async (t) => {
  const { run, put, root, base } = await fixture(t);
  await mkdir(join(root, "docs/guides"), { recursive: true });
  await mkdir(join(root, "packages/core/src"), { recursive: true });
  await put(
    "docs/architecture.md",
    "# DeepSeek Harness Architecture\n\n## Cordis\nPlugin runtime.\n",
  );
  await put("docs/primer.md", "# Primer\nWelcome to Cordis.\n");
  await put("docs/guides/tutorial.md", "# Tutorial\nStep 1.\n");
  await put("packages/core/src/engine.ts", "export const v = 1;\nexport const run = () => v;\n");
  await put("AGENTS.md", "# Agent Rules\nFollow strict types.\n");
  await writeFile(join(base, "secret-outside.md"), "outside");

  // 1. Bare basename lookup: architecture.md -> docs/architecture.md
  const byBasename = await run("resolve", { target: "architecture.md" });
  assert.equal(byBasename.kind, "file");
  assert.equal(byBasename.relPath, "docs/architecture.md");
  assert.equal(byBasename.isMarkdown, true);
  assert.equal(byBasename.lines[0], "# DeepSeek Harness Architecture");

  // 2. Directory-relative link from inside docs/architecture.md: ./primer.md & ../AGENTS.md
  const relSibling = await run("resolve", {
    target: "./primer.md",
    baseDir: "docs",
  });
  assert.equal(relSibling.relPath, "docs/primer.md");
  assert.equal(relSibling.lines[0], "# Primer");

  const relParent = await run("resolve", {
    target: "../AGENTS.md#agent-rules",
    baseDir: "docs",
  });
  assert.equal(relParent.relPath, "AGENTS.md");
  assert.equal(relParent.anchor, "agent-rules");

  // 3. Repeated root prefix + deep suffix lookup + :line:col / #L1-L2 positions
  const repeatedPrefix = await run("resolve", {
    target: "project/docs/architecture.md#L3-L4",
  });
  assert.equal(repeatedPrefix.relPath, "docs/architecture.md");
  assert.equal(repeatedPrefix.line, 3);
  assert.equal(repeatedPrefix.endLine, 4);

  const bySuffix = await run("resolve", {
    target: "core/src/engine.ts:2:8",
  });
  assert.equal(bySuffix.relPath, "packages/core/src/engine.ts");
  assert.equal(bySuffix.line, 2);
  assert.equal(bySuffix.column, 8);

  // 4. Absolute path & file:// URL inside workspace work; outside workspace rejected
  const absInside = await run("resolve", {
    target: `file://${encodeURI(join(root, "src/item.js"))}#L2`,
  });
  assert.equal(absInside.relPath, "src/item.js");
  assert.equal(absInside.line, 2);

  await assert.rejects(
    run("resolve", { target: join(base, "secret-outside.md") }),
    /outside this session/,
  );
  await assert.rejects(
    run("resolve", { target: "../../secret-outside.md", baseDir: "docs" }),
    /outside this workspace/,
  );
  await assert.rejects(
    run("resolve", { target: "https://example.com/docs/architecture.md" }),
    /External links/,
  );

  // 5. Folder target resolution (e.g. packages/ or docs/)
  const folderResolved = await run("resolve", { target: "docs/" });
  assert.equal(folderResolved.kind, "directory");
  assert.equal(folderResolved.relPath, "docs");
});

test("remote SSH workspace file link resolution and frozen Red/Blue artifact fallback", async () => {
  const remoteDoc = {
    id: "case-remote-1",
    mode: "Coding",
    projectName: "remote-lab",
    sourceLabel: "kali-vm:/home/operator/harness",
    config: {
      mode: "Coding",
      machineId: "ssh-kali",
      machineLabel: "Kali VM",
      sourceType: "remote_workspace",
      workspacePath: "/home/operator/harness",
    },
    runs: [],
  };
  const remoteTree = new Map([
    ["docs/architecture.md", "# Remote Harness\nRuns over OpenSSH.\n"],
    ["src/main.rs", "fn main() {\n    println!(\"ok\");\n}\n"],
  ]);
  const machines = {
    getMachine: () => ({
      id: "ssh-kali",
      label: "Kali VM",
      remoteHome: "/home/operator",
    }),
    statRemoteWorkspaceEntry: async (_id, _root, rel) => {
      if (rel === "docs" || rel === "src") return "directory";
      return remoteTree.has(rel) ? "file" : null;
    },
    findRemoteWorkspaceFiles: async () => [
      { path: "docs", name: "docs", folder: true },
      { path: "docs/architecture.md", name: "architecture.md", folder: false },
      { path: "src", name: "src", folder: true },
      { path: "src/main.rs", name: "main.rs", folder: false },
    ],
    readRemoteFileBytes: async (_id, _root, rel) => {
      if (!remoteTree.has(rel)) {
        const e = new Error("ENOENT");
        e.code = "ENOENT";
        throw e;
      }
      return Buffer.from(remoteTree.get(rel), "utf8");
    },
  };
  const remoteCases = { machines, getCase: () => remoteDoc };
  const resolvedRemote = await review.files(
    remoteCases,
    remoteDoc.id,
    "resolve",
    { target: "architecture.md" },
  );
  assert.equal(resolvedRemote.kind, "file");
  assert.equal(resolvedRemote.isRemote, true);
  assert.equal(resolvedRemote.machineLabel, "Kali VM");
  assert.equal(resolvedRemote.relPath, "docs/architecture.md");
  assert.equal(resolvedRemote.lines[0], "# Remote Harness");

  const resolvedHomePath = await review.files(
    remoteCases,
    remoteDoc.id,
    "resolve",
    { target: "~/harness/src/main.rs:2" },
  );
  assert.equal(resolvedHomePath.relPath, "src/main.rs");
  assert.equal(resolvedHomePath.line, 2);

  await assert.rejects(
    review.files(remoteCases, remoteDoc.id, "resolve", {
      target: "/etc/passwd",
    }),
    /outside this session/,
  );

  // Frozen Red investigation artifact fallback when no workspace folder exists
  const redDoc = {
    id: "case-red-1",
    mode: "Red",
    title: "Gateway review",
    currentRevision: 1,
    config: { mode: "Red", workspacePath: "" },
    revisions: [
      {
        revision: 1,
        sourceLabel: "app.internal",
        artifacts: [
          {
            ref: "E1#file-1",
            name: "nginx.conf",
            bytes: 48,
            sha256: "abc",
            preview: "server {\n  listen 443 ssl;\n}",
          },
        ],
      },
    ],
    runs: [],
  };
  const redCases = { getCase: () => redDoc };
  const artResolved = await review.files(redCases, redDoc.id, "resolve", {
    target: "nginx.conf:2",
  });
  assert.equal(artResolved.isArtifact, true);
  assert.equal(artResolved.relPath, "nginx.conf");
  assert.equal(artResolved.line, 2);
  assert.equal(artResolved.lines[1], "  listen 443 ssl;");
});
