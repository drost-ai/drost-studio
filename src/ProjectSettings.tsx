import { useState } from "react";
import {
  CodeXml,
  Cpu,
  Crosshair,
  Database,
  Folder,
  Layers,
  RotateCcw,
  Shield,
} from "lucide-react";
import { matchRuntimeCompatibility, type BootstrapPayload, type Mode } from "./api";
import { Modal } from "./Controls";
import { resolveSelectedChoice } from "./ModelPicker";
import "./project-settings.css";

const modes = ["Red", "Blue", "Coding"] as const;
const icons = { Red: Crosshair, Blue: Shield, Coding: CodeXml };
export const STUDIO_RUNTIME = "drost-core";
export const PROJECT_DEFAULTS_CHANGED = "studio:project-defaults-changed";

// ModelChoice.id identifies an exact provider/model pair. Never serialize a
// ModelChoice, a SetupDraft, credentials, permissions, or a consent decision.
export type SessionDefaults = { profileId?: string; runtimeId?: string; choiceId?: string };
type Defaults = Record<Mode, SessionDefaults>;
const storageKey = (id: string) => `drost.studio.project-defaults.v1:${id}`;

function onlyIds(value?: SessionDefaults): SessionDefaults {
  const result: SessionDefaults = {};
  for (const key of ["profileId", "runtimeId", "choiceId"] as const) {
    const id = value?.[key];
    if (typeof id === "string" && id) {
      result[key] =
        key === "runtimeId" && id === "agent-core-rust" ? "drost-core" : id;
    }
  }
  return result;
}

export function readProjectDefaults(id: string): Defaults {
  const result: Defaults = { Red: {}, Blue: {}, Coding: {} };
  if (!id) return result;
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(id)) || "{}");
    for (const mode of modes) result[mode] = onlyIds(stored?.[mode]);
  } catch {
    // Unavailable or corrupt local preferences must not block session setup.
  }
  return result;
}

function resolveDefaults(boot: BootstrapPayload, mode: Mode, ids: SessionDefaults) {
  const { profiles, runtimes, providers } = boot;
  const availableProfiles = profiles.filter((p) => p.display.group === mode);
  const profile = ids.profileId
    ? availableProfiles.find((p) => p.id === ids.profileId)
    : (availableProfiles.find((p) => mode !== "Red" || p.display.subject === "Web App") ??
      availableProfiles[0]);
  const runtime = runtimes.find((rt) => rt.id === (ids.runtimeId || STUDIO_RUNTIME));
  const external = runtime && !runtime.bundled && !runtime.useStudioProviders;
  const role =
    mode === "Red"
      ? providers.roles.red
      : mode === "Blue"
        ? providers.roles.blue
        : providers.roles.coding;
  const choice = ids.choiceId
    ? providers.choices.find((c) => c.id === ids.choiceId)
    : resolveSelectedChoice(providers.choices, null, role || providers.roles.default);
  const compatibility = runtime && profile && matchRuntimeCompatibility(profile, runtime);
  const invalid = !!(
    (ids.profileId && !profile) ||
    (ids.runtimeId && !runtime) ||
    (ids.choiceId && (!choice || external))
  );
  return { availableProfiles, profile, runtime, external, choice, compatibility, invalid };
}

export function ProjectSettings({
  boot,
  onClose,
  initialId,
}: {
  boot: BootstrapPayload;
  initialId?: string | null;
  onClose: () => void;
}) {
  const { projects, runtimes, providers } = boot;
  const [projectId, setProjectId] = useState(
    () => projects.find((p) => p.id === initialId)?.id ?? projects[0]?.id ?? "",
  );
  const [saved, setSaved] = useState(() => readProjectDefaults(projectId));
  const [draft, setDraft] = useState(saved);
  const [mode, setMode] = useState<Mode>("Red");
  const [error, setError] = useState("");
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const value = draft[mode];
  const { availableProfiles, profile, runtime, external, choice, compatibility, invalid } =
    resolveDefaults(boot, mode, value);

  function change(next: SessionDefaults) {
    setError("");
    setDraft({ ...draft, [mode]: onlyIds(next) });
  }

  function save() {
    if (!projects.some((p) => p.id === projectId)) return;
    for (const key of modes) {
      const ids = draft[key];
      if (JSON.stringify(ids) === JSON.stringify(saved[key])) continue;
      const resolved = resolveDefaults(boot, key, ids);
      if (resolved.invalid || (ids.runtimeId && !resolved.compatibility?.compatible)) {
        setMode(key);
        setError(`Review the unavailable or incompatible ${key} selection before saving.`);
        return;
      }
    }
    try {
      localStorage.setItem(storageKey(projectId), JSON.stringify(draft));
    } catch {
      setError("Studio couldn’t save these defaults. Check local storage and try again.");
      return;
    }
    window.dispatchEvent(new CustomEvent(PROJECT_DEFAULTS_CHANGED, { detail: projectId }));
    onClose();
  }

  return (
    <Modal wide title="Project settings" close={onClose}>
      {!projects.length ? (
        <div className="project-empty">
          <Folder size={26} className="muted" />
          <strong>No projects yet</strong>
          <p>Create a project in the sidebar or New session to set defaults for it.</p>
          <button type="button" className="s-btn" onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
        <div className="project-settings">
          <label className="project-field">
            <span>
              <Folder size={15} />
              Project
            </span>
            <select
              className="s-input"
              value={projectId}
              disabled={dirty}
              onChange={(e) => {
                const next = readProjectDefaults(e.target.value);
                setProjectId(e.target.value);
                setSaved(next);
                setDraft(next);
                setError("");
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="project-defaults">
            <div className="project-modes" role="group" aria-label="Discipline">
              {modes.map((key) => {
                const Icon = icons[key];
                const count = Object.keys(draft[key]).length;
                return (
                  <button
                    type="button"
                    key={key}
                    aria-label={key}
                    aria-pressed={mode === key}
                    onClick={() => {
                      setMode(key);
                      setError("");
                    }}
                  >
                    <Icon size={16} className={key === "Coding" ? "teal" : key} />
                    <span>
                      {key}
                      <small>{count ? `${count} custom` : "Studio defaults"}</small>
                    </span>
                  </button>
                );
              })}
            </div>
            <section aria-label={`${mode} session defaults`}>
              <div className="split">
                <strong>{mode} session defaults</strong>
                <button
                  type="button"
                  className="project-reset"
                  disabled={!Object.keys(value).length}
                  onClick={() => change({})}
                >
                  <RotateCcw size={12} /> Reset {mode}
                </button>
              </div>
              <label className="project-field">
                <span>
                  <Layers size={14} />
                  Agent profile
                </span>
                <select
                  className="s-input"
                  value={value.profileId || ""}
                  onChange={(e) => change({ ...value, profileId: e.target.value })}
                >
                  <option value="">
                    Studio default{mode === "Red" ? " · match asset type" : ""}
                  </option>
                  {value.profileId && !profile && (
                    <option disabled value={value.profileId}>
                      Unavailable profile
                    </option>
                  )}
                  {availableProfiles.map((p) => (
                    <option key={`${p.id}@${p.version}`} value={p.id}>
                      {p.display.label} · v{p.version}
                    </option>
                  ))}
                </select>
              </label>
              <label className="project-field">
                <span>
                  <Cpu size={14} />
                  Runtime
                </span>
                <select
                  className="s-input"
                  value={value.runtimeId || ""}
                  onChange={(e) => {
                    const rt = runtimes.find((item) => item.id === e.target.value);
                    change({
                      ...value,
                      runtimeId: e.target.value,
                      choiceId:
                        rt && !rt.bundled && !rt.useStudioProviders
                          ? undefined
                          : value.choiceId,
                    });
                  }}
                >
                  <option value="">Studio default · Drost Core</option>
                  {value.runtimeId && !runtime && (
                    <option disabled value={value.runtimeId}>
                      Unavailable runtime
                    </option>
                  )}
                  {runtimes.map((rt) => {
                    const check = profile && matchRuntimeCompatibility(profile, rt);
                    return (
                      <option key={rt.id} value={rt.id} disabled={!check?.compatible}>
                        {rt.name}
                        {rt.referenceOnly
                          ? " · reference only"
                          : rt.bundled
                            ? " · bundled"
                            : " · external"}
                        {check?.reason ? ` — ${check.reason}` : ""}
                      </option>
                    );
                  })}
                </select>
              </label>
              <label className="project-field">
                <span>
                  <Database size={14} />
                  Model provider
                </span>
                <select
                  className="s-input"
                  disabled={!!external}
                  value={value.choiceId || ""}
                  onChange={(e) => change({ ...value, choiceId: e.target.value })}
                >
                  <option value="">
                    {external
                      ? "Managed by this runtime"
                      : "Studio default · follow provider roles"}
                  </option>
                  {value.choiceId && !choice && (
                    <option disabled value={value.choiceId}>
                      Unavailable model
                    </option>
                  )}
                  {!external &&
                    providers.choices.map((c) => (
                      <option value={c.id} key={c.id}>
                        {c.source === "offline"
                          ? "Offline diagnostic (no model)"
                          : `${c.profile} · ${c.model}`}
                        {c.requiresConsent ? " · consent required" : ""}
                      </option>
                    ))}
                </select>
              </label>
              <div className="project-status" role="status">
                {invalid
                  ? "A saved selection is unavailable. Replace it or reset this discipline."
                  : compatibility && !compatibility.compatible
                    ? compatibility.reason
                    : external
                      ? "This external runtime uses its own provider and model."
                      : choice?.requiresConsent
                        ? "Confirm access in New session. Saving a default does not grant consent."
                        : choice
                          ? `Model: ${choice.profile} · ${choice.model}`
                          : "No model choices available."}
              </div>
            </section>
          </div>
          <p>
            New sessions start with these choices. You can change them before starting.
            Existing threads and tool permissions are unchanged.
          </p>
          {error && (
            <div role="alert" className="code-error">
              {error}
            </div>
          )}
          <footer>
            {dirty && (
              <button
                type="button"
                className="project-reset"
                onClick={() => {
                  setDraft(saved);
                  setError("");
                }}
              >
                Discard changes
              </button>
            )}
            <div className="grow" />
            <button type="button" className="s-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="primary" disabled={!dirty} onClick={save}>
              Save defaults
            </button>
          </footer>
        </div>
      )}
    </Modal>
  );
}
