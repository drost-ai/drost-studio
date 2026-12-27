import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  BookOpen,
  Check,
  Cpu,
  Folder,
  MessageSquare,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { studio, type BootstrapPayload, type CaseDetail } from "./api";
import "./catalog.css";

type Props = { c: CaseDetail; boot: BootstrapPayload; onClose: () => void };
type Skill = {
  id: string;
  revision: number;
  name: string;
  text: string;
  enabled: boolean;
  scope: "thread" | "project";
};
type Tools = {
  runtime: string;
  turn: number | null;
  negotiated: Record<string, boolean>;
  activity: {
    name: string;
    kind: string;
    status: string;
    turn: number;
    runtime: string;
    inherited: boolean;
  }[];
};
const capabilities: Record<string, string> = {
  loadSession: "Load session",
  closeSession: "Close session",
  listSessions: "List sessions",
  resumeSession: "Resume session",
  forkSession: "Fork session",
  deleteSession: "Delete session",
  promptImage: "Image prompts",
  promptAudio: "Audio prompts",
  embeddedContext: "Embedded context",
};
const reference = ({ id, revision }: Skill) => ({ id, revision });
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Catalog unavailable.";

function SkillForm({
  c,
  initial,
  busy,
  save,
  cancel,
}: {
  c: CaseDetail;
  initial?: Skill;
  busy: boolean;
  save: (op: string, payload: unknown) => void;
  cancel: () => void;
}) {
  const [name, setName] = useState(initial?.name || "");
  const [text, setText] = useState(initial?.text || "");
  const [scope, setScope] = useState<string>(initial?.scope || "thread");
  return (
    <form
      className="cat-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (initial) save("edit", { ...reference(initial), name, text });
        else
          save("add", {
            name,
            text,
            scope,
            projectId: scope === "project" ? c.projectId : null,
          });
      }}
    >
      <h3>{initial ? "Edit skill" : "New skill"}</h3>
      <div className="cat-fields">
        <label>
          Name
          <input
            autoFocus
            placeholder="e.g. Review a draft"
            maxLength={72}
            value={name}
            required
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Available in
          <select
            disabled={!!initial || !c.projectId}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="thread">This thread only</option>
            {c.projectId && (
              <option value="project">Project · {c.projectName}</option>
            )}
          </select>
        </label>
      </div>
      <label>
        Skill text
        <textarea
          placeholder="Describe the task, context and preferred format…"
          rows={8}
          maxLength={6000}
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="cat-row">
        <small className="grow">
          {scope === "project"
            ? "Changes apply to all threads in this project."
            : "Saved locally for this thread."}{" "}
          Don’t include credentials.
        </small>
        <small>{text.length.toLocaleString()} / 6,000</small>
      </div>
      <div className="cat-actions">
        <button type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          className="cat-primary"
          disabled={busy || !name.trim() || !text.trim()}
        >
          <Check size={15} />
          {initial ? "Save changes" : "Save skill"}
        </button>
      </div>
    </form>
  );
}

function Library({
  c,
  onClose,
  editing,
  setEditing,
}: {
  c: CaseDetail;
  onClose: () => void;
  editing: Skill | "new" | null;
  setEditing: (next: Skill | "new" | null) => void;
}) {
  const [skills, setSkills] = useState<Skill[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, search] = useState("");
  const [scope, filter] = useState("");
  const [choice, choose] = useState("");
  const [confirm, ask] = useState(false);
  const active = useRef(false);
  const request = useRef(0);
  const locked = !!(c.readOnly || c.archived);
  async function update(op: string, payload?: unknown) {
    const seq = ++request.current;
    setBusy(true);
    setError("");
    try {
      const response = await studio.catalog(c.id, op, payload);
      if (!active.current || request.current !== seq) return;
      if (op === "insert") {
        if (typeof response !== "string") throw Error("Invalid skill text.");
        window.dispatchEvent(
          new CustomEvent("studio:insert", { detail: response }),
        );
        onClose();
        return;
      }
      const rows = response as Skill[];
      setSkills(rows);
      if (op === "add" || op === "edit") {
        search("");
        filter("");
        choose(op === "add" ? rows[0].id : (payload as Skill).id);
      }
      setEditing(null);
      ask(false);
    } catch (e) {
      if (active.current && request.current === seq) setError(message(e));
    } finally {
      if (active.current && request.current === seq) setBusy(false);
    }
  }
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    void update("list");
  }, []);
  const matches =
    skills?.filter(
      (row) =>
        (!scope || row.scope === scope) &&
        `${row.name} ${row.text}`
          .toLowerCase()
          .includes(query.toLowerCase().trim()),
    ) || [];
  const selected = matches.find((r) => r.id === choice) || matches[0];
  function reset() {
    setError("");
    ask(false);
  }
  return (
    <div className="cat-library">
      <div className="cat-rail">
        <div className="cat-row">
          <button
            className="cat-add grow"
            disabled={locked || busy || !!editing || !skills}
            onClick={() => {
              reset();
              setEditing("new");
            }}
          >
            <Plus size={15} />
            Add skill
          </button>
          <button
            className="icon"
            disabled={busy || !!editing}
            aria-label="Refresh library"
            title="Refresh library"
            onClick={() => update("list")}
          >
            <RefreshCw size={15} />
          </button>
        </div>
        <div className="cat-search">
          <Search size={14} />
          <input
            placeholder="Find skills…"
            aria-label="Find skills"
            value={query}
            disabled={!!editing}
            onChange={(e) => {
              search(e.target.value);
              reset();
            }}
          />
        </div>
        {c.projectId && (
          <select
            aria-label="Filter skills by scope"
            value={scope}
            disabled={!!editing}
            onChange={(e) => {
              filter(e.target.value);
              reset();
            }}
          >
            <option value="">All scopes</option>
            <option value="thread">This thread</option>
            <option value="project">Project · {c.projectName}</option>
          </select>
        )}
        <div className="cat-options">
          {matches.map((item) => {
            const Icon = item.scope === "thread" ? MessageSquare : Folder;
            return (
              <button
                key={item.id}
                disabled={!!editing || busy}
                aria-pressed={selected?.id === item.id && !editing}
                onClick={() => {
                  reset();
                  choose(item.id);
                }}
              >
                <Icon size={15} />
                <span className="grow">
                  <b className="truncate">{item.name}</b>
                  <small>
                    {item.scope === "thread" ? "Thread" : "Project"}
                    {!item.enabled && " · Disabled"}
                  </small>
                </span>
              </button>
            );
          })}
          {skills && !matches.length && (
            <small>
              {skills.length ? "No matching skills" : "No saved skills"}
            </small>
          )}
        </div>
      </div>
      <div className="cat-content">
        {error && (
          <p role="alert" className="cat-alert">
            {error}
          </p>
        )}
        {locked && <p className="cat-note">This thread is read-only.</p>}
        {editing ? (
          <SkillForm
            c={c}
            busy={busy || locked}
            initial={editing === "new" ? undefined : editing}
            save={update}
            cancel={() => {
              setEditing(null);
              reset();
            }}
          />
        ) : selected ? (
          <>
            <div className="cat-row">
              <div className="grow">
                <small>
                  {selected.scope === "project"
                    ? `Project · ${c.projectName}`
                    : "This thread"}
                </small>
                <h3>{selected.name}</h3>
              </div>
              <button
                className="cat-switch"
                role="switch"
                aria-checked={selected.enabled}
                aria-label={`Enable ${selected.name}`}
                disabled={busy || locked || confirm}
                onClick={() => update("toggle", reference(selected))}
              >
                {selected.enabled ? "Enabled" : "Disabled"}
                <i />
              </button>
            </div>
            <div className="cat-copy" tabIndex={0}>
              {selected.text}
            </div>
            <p className="cat-note">
              {selected.enabled
                ? "Insert this text into your draft to review it before sending."
                : "Enable this skill to use it in a draft."}
              {selected.scope === "project" &&
                " Edits and availability apply across this project."}
            </p>
            {confirm ? (
              <div className="cat-actions">
                <span className="grow">
                  Remove this skill from{" "}
                  {selected.scope === "project"
                    ? "all project threads"
                    : "this thread"}
                  ?
                </span>
                <button disabled={busy} onClick={() => ask(false)}>
                  Cancel
                </button>
                <button
                  className="cat-danger"
                  disabled={busy || locked}
                  onClick={() => update("remove", reference(selected))}
                >
                  Confirm removal
                </button>
              </div>
            ) : (
              <div className="cat-actions">
                <button
                  disabled={busy || locked}
                  onClick={() => {
                    reset();
                    setEditing(selected);
                  }}
                >
                  <Pencil size={14} />
                  Edit
                </button>
                <button disabled={busy || locked} onClick={() => ask(true)}>
                  <Trash2 size={14} />
                  Remove
                </button>
                <span className="grow" />
                <button
                  className="cat-primary"
                  disabled={busy || locked || !selected.enabled}
                  onClick={() => update("insert", reference(selected))}
                >
                  <Quote size={14} />
                  Insert into draft
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="cat-empty">
            <BookOpen size={28} />
            <h3>
              {!skills
                ? busy
                  ? "Loading skills…"
                  : "Library unavailable"
                : skills.length
                  ? "No matching skills"
                  : "Save reusable instructions"}
            </h3>
            {skills && (
              <p>
                {skills.length
                  ? "Try another search or scope."
                  : "Add a plain-text skill to this thread or its project. Nothing runs or sends automatically."}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Runtime({
  c,
  boot,
  data,
}: {
  c: CaseDetail;
  boot: BootstrapPayload;
  data: Tools;
}) {
  const [choice, choose] = useState(data.runtime);
  const rt = boot.runtimes.find((item) => item.id === choice);
  const current = choice === data.runtime;
  const negotiated = current ? data.negotiated : {};
  const declared = new Set(rt?.capabilities || []);
  const required = new Set(c.profile.requires || []);
  const claims = [
    ...new Set([...required, ...(c.profile.optional || []), ...declared]),
  ];
  return (
    <div className="cat-content">
      <div className="cat-row">
        <Cpu size={19} />
        <label className="grow">
          <small>Inspect runtime</small>
          <select value={choice} onChange={(e) => choose(e.target.value)}>
            {!boot.runtimes.some((r) => r.id === data.runtime) && (
              <option value={data.runtime}>
                {data.runtime} · Current thread
              </option>
            )}
            {boot.runtimes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {r.id === data.runtime ? " · Current thread" : ""}
              </option>
            ))}
          </select>
        </label>
        <small>
          {rt?.referenceOnly
            ? "Reference only"
            : rt?.available
              ? "Available"
              : "Unavailable"}
        </small>
      </div>
      <p className="cat-note">
        {rt?.protocol || "Unknown protocol"} ·{" "}
        {rt?.bundled ? "Bundled" : "External or unregistered"}. Inspection
        doesn’t switch runtimes or grant permission.
      </p>
      <h3>Protocol capabilities</h3>
      <p className="cat-note">
        {current && data.turn && Object.keys(negotiated).length
          ? `Recorded ACP handshake · Turn ${data.turn}. Support is not a permission grant.`
          : "Not verified · No matching handshake for this runtime in the current context."}
      </p>
      <div className="cat-grid">
        {Object.entries(capabilities).map(([key, label]) => (
          <div className="cat-fact" key={key}>
            <span>{label}</span>
            <small data-state={negotiated[key] === true ? "ok" : ""}>
              {negotiated[key] === true
                ? "Negotiated"
                : negotiated[key] === false
                  ? "Not advertised"
                  : "Not verified"}
            </small>
          </div>
        ))}
      </div>
      <h3>Runtime declarations</h3>
      <p className="cat-note">
        Compared with {c.profile.display.label}. Declarations aren’t tested tool
        access.
      </p>
      <div className="cat-grid">
        {claims.map((key) => (
          <div className="cat-fact" key={key}>
            <span>
              {key}
              {required.has(key)
                ? " · required"
                : c.profile.optional?.includes(key)
                  ? " · optional"
                  : ""}
            </span>
            <small data-state={declared.has(key) ? "declared" : ""}>
              {declared.has(key) ? "Declared" : "Not verified"}
            </small>
          </div>
        ))}
      </div>
      {!claims.length && <small>No profile capabilities declared.</small>}
    </div>
  );
}
function ActivityLog({ data }: { data: Tools }) {
  const [query, search] = useState("");
  const [status, setStatus] = useState("");
  const [runtime, setRuntime] = useState("");
  const rows = data.activity.filter(
    (a) =>
      (!status || a.status === status) &&
      (!runtime || a.runtime === runtime) &&
      `${a.name} ${a.kind} Turn ${a.turn}`
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  return (
    <div className="cat-content">
      <h3>Tool activity</h3>
      <p className="cat-note">
        Up to 300 calls from the latest 100 turns. Past calls don’t guarantee
        current access. Inputs and outputs are omitted.
      </p>
      <div className="cat-filters">
        <div className="cat-search">
          <Search size={15} />
          <input
            placeholder="Tool, kind or turn…"
            aria-label="Filter tool activity"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <select
          value={status}
          aria-label="Filter by status"
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {[...new Set(data.activity.map((a) => a.status))].map((s) => (
            <option key={s} value={s}>
              {s.replaceAll("_", " ")}
            </option>
          ))}
        </select>
        <select
          value={runtime}
          aria-label="Filter by runtime"
          onChange={(e) => setRuntime(e.target.value)}
        >
          <option value="">All runtimes</option>
          {[...new Set(data.activity.map((a) => a.runtime))].map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </div>
      <small role="status">
        {rows.length} of {data.activity.length} calls
      </small>
      {rows.map((row, i) => (
        <div className="cat-call" key={i}>
          <small>
            Turn {row.turn}
            {row.inherited && " · inherited"}
          </small>
          <b>{row.name}</b>
          <small>{row.kind}</small>
          <small>{row.runtime}</small>
          <small data-state={row.status === "completed" ? "ok" : row.status}>
            {row.status.replaceAll("_", " ")}
          </small>
        </div>
      ))}
      {!rows.length && (
        <div className="cat-empty">
          <Activity size={24} />
          {data.activity.length
            ? "No calls match the filters."
            : "No tool activity reported for this thread."}
        </div>
      )}
    </div>
  );
}

const tabs = { Skills: BookOpen, Tools: Wrench, Activity };
function Panel({ c, boot, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, show] = useState<keyof typeof tabs>("Skills");
  const [editing, setEditing] = useState<Skill | "new" | null>(null);
  const [discard, confirm] = useState(false);
  const [data, setData] = useState<Tools>();
  const [error, setError] = useState("");
  const [refresh, reload] = useState(0);
  function close() {
    if (editing) confirm(true);
    else onClose();
  }
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (tab === "Skills") return;
    let live = true;
    setError("");
    setData(undefined);
    studio.catalog(c.id, "tools").then(
      (raw) => {
        if (live) setData(raw as Tools);
      },
      (e) => {
        if (live) setError(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, [tab, refresh, c.id]);
  return (
    <dialog
      ref={ref}
      className="cat-dialog"
      aria-labelledby="cat-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="cat-shell">
        <div className="cat-head">
          <BookOpen className="teal" size={19} />
          <h2 id="cat-title">Skills & tools</h2>
          <small className="grow truncate">{c.title}</small>
          <button
            className="icon"
            title="Close"
            aria-label="Close catalog"
            onClick={close}
          >
            <X size={18} />
          </button>
        </div>
        {discard && editing && (
          <div className="cat-actions cat-discard" role="alert">
            <span className="grow">Discard unsaved skill?</span>
            <button onClick={() => confirm(false)}>Keep editing</button>
            <button className="cat-danger" onClick={onClose}>
              Discard
            </button>
          </div>
        )}
        <div className="cat-tabs" role="group" aria-label="Catalog views">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => {
            const Icon = tabs[key];
            return (
              <button
                key={key}
                aria-pressed={tab === key}
                disabled={!!editing && tab !== key}
                onClick={() => show(key)}
              >
                <Icon size={15} />
                {key}
              </button>
            );
          })}
          <span className="grow" />
          {tab !== "Skills" && (
            <button
              className="icon"
              aria-label="Refresh tools"
              title="Refresh tools"
              onClick={() => reload(refresh + 1)}
            >
              <RefreshCw size={15} />
            </button>
          )}
        </div>
        {tab === "Skills" ? (
          <Library
            c={c}
            onClose={onClose}
            editing={editing}
            setEditing={(v) => {
              confirm(false);
              setEditing(v);
            }}
          />
        ) : error ? (
          <p role="alert" className="cat-alert">
            {error}
          </p>
        ) : !data ? (
          <div className="cat-empty">Loading thread details…</div>
        ) : tab === "Tools" ? (
          <Runtime c={c} boot={boot} data={data} />
        ) : (
          <ActivityLog data={data} />
        )}
      </div>
    </dialog>
  );
}
export function Catalog(props: Props) {
  const { c } = props;
  return (
    <Panel key={`${c.id}:${c.projectId}:${c.defaultRuntimeId}`} {...props} />
  );
}
