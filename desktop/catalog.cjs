"use strict";

const { randomUUID } = require("node:crypto");
const FILE = "workspace/catalog.json";
const stale =
  "The skill or its scope changed. Refresh the library before trying again.";
const invalid = "Invalid skill request.";
const damaged =
  "The local skills library could not be read. No changes were saved.";

function check(condition, message = invalid) {
  if (!condition) throw new Error(message);
}
function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}
function plain(value, limit) {
  return (
    typeof value === "string" &&
    value.length <= limit &&
    value.isWellFormed() &&
    value.trim() &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}
function validText(name, text) {
  return plain(name, 72) && !/[\r\n\t]/.test(name) && plain(text, 6000);
}
function load(store) {
  try {
    const data = store.readJson(FILE, { version: 1, skills: [] });
    check(
      data.version === 1 &&
        Array.isArray(data.skills) &&
        data.skills.length <= 500,
    );
    const ids = new Set();
    for (const row of data.skills) {
      check(
        validId(row.id) &&
          !ids.has(row.id) &&
          validId(row.owner) &&
          (row.scope === "thread" || row.scope === "project") &&
          typeof row.enabled === "boolean" &&
          validText(row.name, row.text) &&
          Number.isSafeInteger(row.revision) &&
          row.revision > 0,
      );
      ids.add(row.id);
    }
    return data;
  } catch {
    throw new Error(damaged);
  }
}

// The thread stores one ACP snapshot, not a per-runtime capability registry.
// Only attribute it to a matching turn which actually reached initialization.
function inspect(doc) {
  const runs = doc.runs || [];
  const last = runs.at(-1);
  const matched =
    last &&
    !last.inherited &&
    runs.length > (doc.contextStart || 0) &&
    last.runtimeId === doc.defaultRuntimeId &&
    (last.continuity || last.runtimeBuild);
  const negotiated = {};
  if (matched) {
    for (const key of [
      "loadSession",
      "closeSession",
      "listSessions",
      "resumeSession",
      "forkSession",
      "deleteSession",
      "promptImage",
      "promptAudio",
      "embeddedContext",
    ]) {
      if (typeof doc.capabilities?.[key] === "boolean")
        negotiated[key] = doc.capabilities[key];
    }
  }
  const activity = [];
  const label = (value) =>
    typeof value === "string" && /^[\w.:/-]{1,80}$/.test(value)
      ? value
      : "Other";
  const start = Math.max(0, runs.length - 100);
  for (let i = runs.length - 1; i >= start && activity.length < 300; i--) {
    const run = runs[i];
    if (!Array.isArray(run.toolCalls)) continue;
    for (
      let j = run.toolCalls.length - 1;
      j >= 0 && activity.length < 300;
      j--
    ) {
      const call = run.toolCalls[j];
      // Exclude tool arguments, paths, command titles, results and permission data.
      activity.push({
        turn: i + 1,
        runtime: label(run.runtimeId),
        inherited: !!run.inherited,
        name: label(call?.name),
        kind: label(call?.kind),
        status: label(call?.status),
      });
    }
  }
  return {
    runtime: doc.defaultRuntimeId,
    negotiated,
    turn: matched ? runs.length : null,
    activity,
  };
}

// Synchronous read/validate/write against HostStore. Only explicit operations
// can change the catalog. No executable fields or agent-facing registration.
function catalog(cases, id, op, payload = {}) {
  check(validId(id));
  const doc = cases.getCase(id);
  check(doc?.id === id, "Thread unavailable.");
  if (op === "tools") return inspect(doc);
  check(["list", "add", "edit", "toggle", "remove", "insert"].includes(op));
  check(payload && typeof payload === "object" && !Array.isArray(payload));
  const data = load(cases.store);
  const owner = (scope) =>
    scope === "thread" ? id : scope === "project" ? doc.projectId : null;
  const accessible = (row) => row.owner === owner(row.scope);
  const list = () =>
    data.skills
      .filter(accessible)
      .map(({ id, scope, name, text, enabled, revision }) => ({
        id,
        scope,
        name,
        text,
        enabled,
        revision,
      }));
  if (op === "list") return list();
  check(!doc.archived && !doc.readOnly, "This thread is read-only.");
  const fields =
    op === "add"
      ? ["name", "text", "scope", "projectId"]
      : op === "edit"
        ? ["id", "revision", "name", "text"]
        : ["id", "revision"];
  check(Object.keys(payload).every((key) => fields.includes(key)));
  const { scope, name, text } = payload;
  if (op === "add" || op === "edit") {
    check(
      validText(name, text),
      "Enter a name (up to 72 characters) and plain text (up to 6,000 characters).",
    );
    check(
      !/-----BEGIN [^\r\n]*PRIVATE KEY|\b(?:sk-|ghp_|github_pat_)[\w-]{10,}|\bbearer\s+\S{8,}/i.test(
        `${name}\n${text}`,
      ),
      "Leave keys and credentials out of saved skills.",
    );
  }
  if (op === "add") {
    const target = owner(scope);
    check(
      validId(target) && (scope !== "project" || payload.projectId === target),
      "Choose the current project or this thread.",
    );
    check(
      data.skills.length < 500 &&
        data.skills.filter((row) => row.scope === scope && row.owner === target)
          .length < 100,
      "Skill limit reached. Remove an unused skill first.",
    );
    data.skills.unshift({
      id: randomUUID(),
      scope,
      owner: target,
      name: name.trim(),
      text,
      enabled: true,
      revision: 1,
    });
  } else {
    const row = data.skills.find(
      (item) => item.id === payload.id && accessible(item),
    );
    check(row && row.revision === payload.revision, stale);
    if (op === "insert") {
      check(row.enabled, "Enable this skill before inserting it.");
      return row.text;
    }
    if (op === "remove") data.skills.splice(data.skills.indexOf(row), 1);
    if (op === "toggle") row.enabled = !row.enabled;
    if (op === "edit") {
      row.name = name.trim();
      row.text = text;
    }
    row.revision++;
  }
  try {
    cases.store.writeJson(FILE, data, false);
  } catch {
    throw new Error("Could not save the local skills library.");
  }
  return list();
}
module.exports = { catalog };
