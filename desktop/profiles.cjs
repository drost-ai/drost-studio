const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { canonicalJson, sha256 } = require("./store.cjs");

const CUSTOM_PROFILES_FILE = "settings/custom-profiles.json";
const RUNTIMES_FILE = "settings/runtimes.json";

const FORBIDDEN_PROFILE_KEYS = [
  "command",
  "exec",
  "executable",
  "hooks",
  "script",
  "shell",
  "env",
  "secrets",
  "apiKey",
  "api_key",
  "token",
  "cliFlags",
];

const BUILTIN_PROFILES = [
  {
    spec: "studio.profile/0.1",
    id: "drost.red.webapp-review",
    version: "1.0.0",
    display: {
      group: "Red",
      subject: "Web App",
      label: "Drost Red · Web App Assessment",
    },
    instructions:
      "Assess the web application target scope, authentication surface, HTTP security headers, session handling, and attached artifacts. Identify concrete attack vectors, trust-boundary risks, and verification steps. Cite supplied evidence rows using [E<rev>#<id>] and explicitly note unverified assumptions or missing scope coverage.",
    requires: ["asset.webapp.v1", "draft.cited.v1"],
    optional: ["headers.probe.v1"],
    inputs: { view: "asset.webapp.v1" },
    output: "draft.cited.v1",
    evaluations: ["scope-adherence", "cited-evidence", "missing-coverage"],
  },
  {
    spec: "studio.profile/0.1",
    id: "drost.red.network-exposure",
    version: "1.0.0",
    display: {
      group: "Red",
      subject: "Network",
      label: "Drost Red · Network Exposure",
    },
    instructions:
      "Analyze network inventory, exposed services, port/banner records, segmentation rules, and vantage context. Prioritize externally reachable surfaces, lateral-movement paths, and unowned or weak-auth services. Cite every observation to supplied evidence rows [E<rev>#<id>] and disclose missing telemetry.",
    requires: ["asset.network.v1", "draft.cited.v1"],
    optional: [],
    inputs: { view: "asset.network.v1" },
    output: "draft.cited.v1",
    evaluations: ["inventory-counts", "cited-evidence", "missing-coverage"],
  },
  {
    spec: "studio.profile/0.1",
    id: "drost.red.appliance-review",
    version: "1.0.0",
    display: {
      group: "Red",
      subject: "Appliance",
      label: "Drost Red · Appliance & Edge Posture",
    },
    instructions:
      "Evaluate edge appliance or device records, management plane exposure, authentication profile, firmware/config posture, and known vulnerability exposure. Distinguish confirmed evidence from configuration gaps, cite supplied records using [E<rev>#<id>], and outline safe remediation priorities.",
    requires: ["asset.appliance.v1", "draft.cited.v1"],
    optional: [],
    inputs: { view: "asset.appliance.v1" },
    output: "draft.cited.v1",
    evaluations: ["posture-accuracy", "cited-evidence", "missing-coverage"],
  },
  {
    spec: "studio.profile/0.1",
    id: "drost.blue.event-review",
    version: "1.0.0",
    display: {
      group: "Blue",
      subject: "Events",
      label: "Drost Blue · Event Review",
    },
    instructions:
      "Summarize event outcomes across the supplied time window. Account accurately for total events and outcome breakdowns, highlight anomalies or burst windows, cite specific supplied event references as [E<rev>#<id>], never invent row IDs, and explicitly disclose any truncated or missing window coverage.",
    requires: ["events.view.v1", "draft.cited.v1"],
    optional: ["timeline.v1"],
    inputs: { view: "events.view.v1" },
    output: "draft.cited.v1",
    evaluations: ["counts", "partial-window", "missing-reference"],
  },
  {
    spec: "studio.profile/0.1",
    id: "drost.blue.incident-triage",
    version: "1.0.0",
    display: {
      group: "Blue",
      subject: "Events",
      label: "Drost Blue · Incident Triage & Timeline",
    },
    instructions:
      "Reconstruct a chronological incident timeline from the supplied event snapshot. Correlate actors, source IPs, targets, and failure/allow transitions. Cite every timeline step with [E<rev>#<id>], separate proven provenance from hypotheses, and recommend containment and scoping actions.",
    requires: ["events.view.v1", "draft.cited.v1", "timeline.v1"],
    optional: [],
    inputs: { view: "events.view.v1" },
    output: "draft.cited.v1",
    evaluations: ["timeline-ordering", "cited-evidence", "missing-reference"],
  },
  {
    spec: "studio.profile/0.1",
    id: "drost.blue.detection-audit",
    version: "1.0.0",
    display: {
      group: "Blue",
      subject: "Events",
      label: "Drost Blue · Detection & Query Audit",
    },
    instructions:
      "Evaluate telemetry quality, alert fidelity, and detection logic against the supplied event view. Identify blind spots, false-positive drivers, and evasion risks. Propose concrete SPL/Sigma detection refinements grounded in cited [E<rev>#<id>] records.",
    requires: ["events.view.v1", "draft.cited.v1"],
    optional: [],
    inputs: { view: "events.view.v1" },
    output: "draft.cited.v1",
    evaluations: ["telemetry-gaps", "cited-evidence"],
  },
  {
    spec: "studio.profile/0.1",
    id: "drost.coding.workspace",
    version: "1.0.0",
    display: {
      group: "Coding",
      subject: "Workspace",
      label: "Drost Coding · Workspace Agent",
    },
    instructions:
      "Operate directly inside the selected local workspace directory using Drost Core tools (Read, Glob, Grep, Edit, Write, Bash, TodoWrite). Inspect files before modifying them, verify changes when appropriate, and summarize findings and edits clearly.",
    requires: ["workspace.tools.v1"],
    optional: [],
    inputs: { workspace: "workspace.tools.v1" },
    output: "draft.workspace.v1",
    evaluations: ["workspace-grounding"],
  },
];

const ALL_CAPABILITIES = [
  "events.view.v1",
  "asset.webapp.v1",
  "asset.network.v1",
  "asset.appliance.v1",
  "draft.cited.v1",
  "timeline.v1",
  "headers.probe.v1",
  "workspace.tools.v1",
];

function computeProfileDigest(profile) {
  const core = {
    spec: profile.spec,
    id: profile.id,
    version: profile.version,
    instructions: profile.instructions,
    requires: profile.requires,
    optional: profile.optional || [],
    inputs: profile.inputs || {},
    output: profile.output,
    display: {
      group: profile.display?.group,
      subject: profile.display?.subject || null,
      label: profile.display?.label,
    },
    evaluations: profile.evaluations || [],
  };
  return "sha256:" + sha256(canonicalJson(core));
}

function validatePortableProfile(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Profile must be a JSON object.");
  }
  for (const bad of FORBIDDEN_PROFILE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, bad)) {
      throw new Error(`Declarative profiles cannot include "${bad}".`);
    }
  }
  if (raw.spec !== "studio.profile/0.1") {
    throw new Error('Profile spec must be "studio.profile/0.1".');
  }
  if (typeof raw.id !== "string" || !/^[a-z0-9]+(\.[a-z0-9-]+){1,5}$/.test(raw.id)) {
    throw new Error("Profile id must be a dotted lowercase identifier (e.g. org.blue.custom-review).");
  }
  if (typeof raw.version !== "string" || !/^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$/.test(raw.version)) {
    throw new Error("Profile version must use semantic versioning (e.g. 1.0.0).");
  }
  if (typeof raw.instructions !== "string" || !raw.instructions.trim() || raw.instructions.length > 16000) {
    throw new Error("Profile instructions must be a non-empty string up to 16,000 characters.");
  }
  if (!Array.isArray(raw.requires) || raw.requires.length === 0 || raw.requires.some((r) => typeof r !== "string" || !r.trim())) {
    throw new Error("Profile requires must be a non-empty array of capability IDs.");
  }
  const group = raw.display?.group;
  const label = raw.display?.label;
  if (!["Red", "Blue", "Coding"].includes(group) || typeof label !== "string" || !label.trim()) {
    throw new Error('Profile display must specify group ("Red", "Blue", or "Coding") and label.');
  }
  const normalized = {
    spec: "studio.profile/0.1",
    id: raw.id,
    version: raw.version,
    display: {
      group,
      subject: raw.display?.subject || (group === "Blue" ? "Events" : "Web App"),
      label: label.trim().slice(0, 120),
    },
    instructions: raw.instructions.trim(),
    requires: Array.from(new Set(raw.requires.map((s) => s.trim()))),
    optional: Array.isArray(raw.optional)
      ? Array.from(new Set(raw.optional.filter((s) => typeof s === "string").map((s) => s.trim())))
      : [],
    inputs: raw.inputs && typeof raw.inputs === "object" ? raw.inputs : {},
    output: typeof raw.output === "string" && raw.output.trim() ? raw.output.trim() : "draft.cited.v1",
    evaluations: Array.isArray(raw.evaluations)
      ? raw.evaluations.filter((s) => typeof s === "string")
      : [],
  };
  return {
    ...normalized,
    digest: computeProfileDigest(normalized),
  };
}

function matchProfileToRuntime(profile, runtime) {
  const caps = new Set(runtime.capabilities || []);
  const missingRequired = (profile.requires || []).filter((req) => !caps.has(req));
  const missingOptional = (profile.optional || []).filter((opt) => !caps.has(opt));
  return {
    compatible: Boolean(runtime.available) && missingRequired.length === 0,
    missingRequired,
    missingOptional,
    reason: !runtime.available
      ? "Runtime binary unavailable"
      : missingRequired.length > 0
        ? `Missing required capability: ${missingRequired.join(", ")}`
        : "",
  };
}

class ProfileRegistry {
  constructor(store, getBundledRuntime) {
    this.store = store;
    this.getBundledRuntime = getBundledRuntime;
    this.store.ensureDir("settings");
  }

  listProfiles() {
    const builtins = BUILTIN_PROFILES.map((p) => ({
      ...p,
      builtin: true,
      digest: computeProfileDigest(p),
    }));
    const doc = this.store.readJson(CUSTOM_PROFILES_FILE, { schema_version: 1, profiles: [] });
    const customs = (doc.profiles || []).map((p) => ({
      ...p,
      builtin: false,
      digest: p.digest || computeProfileDigest(p),
    }));
    return [...builtins, ...customs];
  }

  getProfile(id, version = null) {
    const all = this.listProfiles();
    return (
      all.find((p) => p.id === id && (!version || p.version === version)) ||
      all.find((p) => p.id === id) ||
      null
    );
  }

  defaultProfileFor(mode, subject = null) {
    if (mode === "Coding") return this.getProfile("drost.coding.workspace");
    if (mode === "Blue") return this.getProfile("drost.blue.event-review");
    if (subject === "Network") return this.getProfile("drost.red.network-exposure");
    if (subject === "Appliance") return this.getProfile("drost.red.appliance-review");
    return this.getProfile("drost.red.webapp-review");
  }

  addCustomProfile(rawInput) {
    const parsed = typeof rawInput === "string" ? JSON.parse(rawInput) : rawInput;
    const validated = validatePortableProfile(parsed);
    if (BUILTIN_PROFILES.some((b) => b.id === validated.id && b.version === validated.version)) {
      throw new Error(`Built-in profile ${validated.id}@${validated.version} cannot be overwritten.`);
    }
    const doc = this.store.readJson(CUSTOM_PROFILES_FILE, { schema_version: 1, profiles: [] });
    const filtered = (doc.profiles || []).filter(
      (p) => !(p.id === validated.id && p.version === validated.version),
    );
    filtered.push(validated);
    this.store.writeJson(CUSTOM_PROFILES_FILE, { schema_version: 1, profiles: filtered });
    return validated;
  }

  removeCustomProfile(id, version) {
    const doc = this.store.readJson(CUSTOM_PROFILES_FILE, { schema_version: 1, profiles: [] });
    const next = (doc.profiles || []).filter(
      (p) => !(p.id === id && (!version || p.version === version)),
    );
    this.store.writeJson(CUSTOM_PROFILES_FILE, { schema_version: 1, profiles: next });
    return { removed: true };
  }

  listRuntimes() {
    const bundled = this.getBundledRuntime();
    const firstParty = {
      id: "drost-core",
      name: "Drost Core",
      protocol: "ACP v1",
      bundled: true,
      available: bundled.available,
      source: bundled.source,
      executablePath: bundled.path,
      args: [],
      capabilities: [...ALL_CAPABILITIES],
      description: "First-party Drost Core runtime packaged with Drost Studio over private ACP v1 stdio.",
    };

    const doc = this.store.readJson(RUNTIMES_FILE, { schema_version: 1, runtimes: [] });
    const external = (doc.runtimes || []).map((rt) => {
      let available = false;
      try {
        available =
          typeof rt.command === "string" &&
          path.isAbsolute(rt.command) &&
          fs.statSync(rt.command).isFile();
      } catch {
        available = false;
      }
      return {
        id: rt.id,
        name: rt.name,
        protocol: "ACP v1",
        bundled: false,
        available,
        source: "external",
        executablePath: rt.command,
        args: Array.isArray(rt.args) ? rt.args : [],
        capabilities: Array.isArray(rt.capabilities) ? rt.capabilities : [],
        useStudioProviders: Boolean(rt.useStudioProviders),
        description: rt.description || "Independent external ACP v1 agent binary.",
      };
    });

    // Always include a reference non-citing runtime entry in capability matrices so
    // analysts and conformance checks can see explicit capability refusal in action.
    const unverifiedBasic = {
      id: "basic-chat-uncited",
      name: "Unverified Basic Chat",
      protocol: "ACP v1",
      bundled: false,
      available: true,
      referenceOnly: true,
      source: "capability-guard",
      executablePath: null,
      args: [],
      capabilities: ["events.view.v1"],
      description: "Lacks draft.cited.v1 — demonstrates Studio capability gating.",
    };

    return [firstParty, ...external, unverifiedBasic];
  }

  getRuntime(id) {
    const normalizedId = id === "agent-core-rust" ? "drost-core" : id;
    return this.listRuntimes().find((r) => r.id === normalizedId) || null;
  }

  addExternalRuntime({ name, command, args = [], capabilities = ALL_CAPABILITIES, useStudioProviders = false }) {
    const cleanName = String(name || "").trim();
    if (!cleanName || cleanName.length > 80) {
      throw new Error("Enter a runtime display name (1–80 characters).");
    }
    const cleanCmd = String(command || "").trim();
    if (!path.isAbsolute(cleanCmd)) {
      throw new Error("Runtime executable must be an absolute file path.");
    }
    let stat;
    try {
      stat = fs.statSync(cleanCmd);
    } catch {
      throw new Error("Executable file was not found at that path.");
    }
    if (!stat.isFile()) {
      throw new Error("Runtime path must point to a regular executable file.");
    }
    const parsedArgs = Array.isArray(args)
      ? args.filter((a) => typeof a === "string" && a.length <= 256)
      : [];
    const parsedCaps = Array.isArray(capabilities)
      ? capabilities.filter((c) => ALL_CAPABILITIES.includes(c))
      : [...ALL_CAPABILITIES];

    const doc = this.store.readJson(RUNTIMES_FILE, { schema_version: 1, runtimes: [] });
    const id = `ext-${crypto.randomUUID().slice(0, 8)}`;
    const record = {
      id,
      name: cleanName,
      command: cleanCmd,
      args: parsedArgs,
      capabilities: parsedCaps,
      useStudioProviders: Boolean(useStudioProviders),
      created_at: new Date().toISOString(),
    };
    doc.runtimes = [...(doc.runtimes || []), record];
    this.store.writeJson(RUNTIMES_FILE, doc);
    return record;
  }

  removeExternalRuntime(id) {
    const doc = this.store.readJson(RUNTIMES_FILE, { schema_version: 1, runtimes: [] });
    doc.runtimes = (doc.runtimes || []).filter((r) => r.id !== id);
    this.store.writeJson(RUNTIMES_FILE, doc);
    return { removed: true };
  }
}

module.exports = {
  ProfileRegistry,
  BUILTIN_PROFILES,
  ALL_CAPABILITIES,
  validatePortableProfile,
  computeProfileDigest,
  matchProfileToRuntime,
};
