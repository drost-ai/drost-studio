import { useEffect, useRef, useState } from "react";
import {
  Activity,
  BookmarkCheck,
  Check,
  ChevronRight,
  CodeXml,
  Copy,
  Cpu,
  Crosshair,
  Database,
  FileDown,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Laptop,
  Layers,
  Network,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Radio,
  Search,
  Server,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import {
  describeError,
  matchRuntimeCompatibility,
  readSafeTextAttachments,
  studio,
  type AcpRuntime,
  type CaseDetail,
  type Project,
  type ProvidersSnapshot,
  type Severity,
  type SourceFile,
} from "./api";
import { CopyText, Graph, Modal, Row } from "./Controls";
import {
  ModelPicker,
  resolveSelectedChoice,
  type SelectedModel,
} from "./ModelPicker";
import { ALL_FILTER, type Filter } from "./Sidebar";
import { AuditSummary, permissionModeLabel, type DialogTopic } from "./Thread";

export function Inspector({
  c,
  runtimes,
  openDialog,
  onTogglePin,
  onToggleSettled,
  onReuseSetup,
  onRemoveFinding,
}: {
  c: CaseDetail;
  runtimes: AcpRuntime[];
  openDialog: (t: DialogTopic) => void;
  onTogglePin: () => Promise<void>;
  onToggleSettled: () => Promise<void>;
  onReuseSetup: () => void;
  onRemoveFinding: (findingId: string) => Promise<void>;
}) {
  const blue = c.mode === "Blue";
  const coding = c.mode === "Coding";
  const red = c.mode === "Red";
  const latestSnap =
    c.revisions.find((r) => r.revision === c.currentRevision) ||
    c.revisions[c.revisions.length - 1];
  const runtime =
    runtimes.find((r) => r.id === c.defaultRuntimeId) || runtimes[0];
  const chevron = <ChevronRight size={14} />;

  return (
    <div className="inspector" role="region" aria-label="Session details">
      <div className="card">
        <div>
          <Row
            icon={Folder}
            label={c.projectName || "No project (assign…)"}
            extra={chevron}
            action={() => openDialog({ kind: "project" })}
          />
          <Row
            icon={coding ? CodeXml : blue ? Shield : Crosshair}
            label={`${c.mode} / ${c.subject}`}
            extra={chevron}
            action={() => openDialog({ kind: "profile" })}
          />
          <Row
            icon={c.pinned ? PinOff : Pin}
            label={c.pinned ? "Unpin session" : "Pin to top"}
            action={() => void onTogglePin()}
          />
          {!coding && (
            <Row
              icon={Check}
              label={
                c.status === "Settled" ? "Reopen investigation" : "Mark settled"
              }
              action={() => void onToggleSettled()}
            />
          )}
        </div>

        <div>
          <Row
            icon={
              c.config.machineId && c.config.machineId !== "local"
                ? Server
                : Laptop
            }
            label={
              c.config.machineId && c.config.machineId !== "local"
                ? `SSH · ${c.config.machineLabel || c.config.machineId}`
                : "Local Machine"
            }
            extra={
              <small className="code teal">
                {c.config.machineId && c.config.machineId !== "local"
                  ? "Zero-Secret Relay"
                  : "Direct"}
              </small>
            }
          />
          <Row
            icon={
              coding
                ? FolderOpen
                : blue
                  ? Database
                  : c.subject === "Network"
                    ? Network
                    : c.subject === "Appliance"
                      ? Cpu
                      : Globe
            }
            label={
              coding ? c.config.workspacePath || c.sourceLabel : c.sourceLabel
            }
            extra={blue ? chevron : undefined}
            action={
              blue
                ? () =>
                    openDialog({ kind: "evidence", revision: c.currentRevision })
                : undefined
            }
          />
          {!coding && c.config.workspacePath && (
            <Row
              icon={FolderOpen}
              label={c.config.workspacePath}
              extra={
                <small className="code muted">
                  {red ? "Sandbox" : "Tools cwd"}
                </small>
              }
            />
          )}
          <Row
            icon={Shield}
            label="Tool autonomy"
            extra={
              <small className="teal">
                {permissionModeLabel(c.permissionMode, true)}
              </small>
            }
          />
          {blue && latestSnap && (
            <Row
              icon={Activity}
              label={`Evidence · E${c.currentRevision}`}
              extra={<span className="teal code">{latestSnap.total}</span>}
              action={() =>
                openDialog({ kind: "evidence", revision: c.currentRevision })
              }
            />
          )}
          <Row
            icon={Copy}
            label="Reuse setup in new session"
            action={onReuseSetup}
          />
        </div>

        <div>
          <Row
            icon={Layers}
            label={c.profile.display.label}
            extra={<small>v{c.profile.version}</small>}
            action={() => openDialog({ kind: "profile" })}
          />
          <Row
            icon={Cpu}
            label={runtime?.name || c.defaultRuntimeId}
            extra={<small className="code">ACP v1</small>}
          />
        </div>

        {blue && (
          <div>
            <div className="inspector-sec-head split">
              <strong>
                <BookmarkCheck size={14} className="teal" /> Findings (
                {c.findings.length})
              </strong>
              <button
                type="button"
                className="teal small"
                onClick={() => openDialog({ kind: "report" })}
              >
                <FileDown size={13} />
                Report
              </button>
            </div>
            {c.findings.length === 0 ? (
              <p className="caption inspector-empty">
                Review an agent draft and click “Accept finding” to record
                your conclusions.
              </p>
            ) : (
              <div className="finding-list">
                {c.findings.map((f) => (
                  <div key={f.id} className="finding-card">
                    <div className="split">
                      <span
                        className={`sev-badge sev-${f.severity.toLowerCase()}`}
                      >
                        {f.severity}
                      </span>
                      <span className="code caption">E{f.revision}</span>
                      <button
                        type="button"
                        className="icon tiny-icon"
                        aria-label={`Remove finding ${f.title}`}
                        onClick={() => void onRemoveFinding(f.id)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <strong className="finding-title">{f.title}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div>
          <Row
            icon={Pencil}
            label="Rename session"
            action={() => openDialog({ kind: "rename" })}
          />
          <Row
            icon={FileText}
            label="Audit log"
            action={() => openDialog({ kind: "log" })}
          />
          <Row
            icon={Trash2}
            label="Delete session"
            action={() => openDialog({ kind: "delete" })}
          />
        </div>
      </div>
    </div>
  );
}

export function Dialogs({
  topic,
  close,
  activeCase,
  projects,
  runtimes,
  providers,
  filter,
  setFilter,
  onUpdatedCase,
  onDeletedCase,
  onOpenSettings,
}: {
  topic: DialogTopic;
  close: () => void;
  activeCase: CaseDetail | null;
  projects: Project[];
  runtimes: AcpRuntime[];
  providers: ProvidersSnapshot;
  filter: Filter;
  setFilter: (v: Filter) => void;
  onUpdatedCase: (next: CaseDetail) => void;
  onDeletedCase: (caseId: string) => Promise<void>;
  onOpenSettings: (tab?: "models" | "runtimes" | "connectors") => void;
}) {
  if (topic.kind === "filters") {
    return (
      <Modal title="Filter sessions" close={close}>
        <div className="segment">
          {(["All", "Red", "Blue", "Coding"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={filter.mode === mode}
              onClick={() => setFilter({ ...filter, mode })}
            >
              {mode}
            </button>
          ))}
        </div>
        <Row
          icon={Folder}
          label="All sessions"
          selected={filter.projectId === ALL_FILTER.projectId}
          action={() => {
            setFilter({ ...filter, projectId: ALL_FILTER.projectId });
            close();
          }}
        />
        <Row
          icon={Folder}
          label="Unassigned (no project)"
          selected={filter.projectId === "UNASSIGNED"}
          action={() => {
            setFilter({ ...filter, projectId: "UNASSIGNED" });
            close();
          }}
        />
        {projects.map((p) => (
          <Row
            key={p.id}
            icon={Folder}
            label={p.name}
            selected={filter.projectId === p.id}
            action={() => {
              setFilter({ ...filter, projectId: p.id });
              close();
            }}
          />
        ))}
        <footer>
          <button type="button" className="primary" onClick={close}>
            Done
          </button>
        </footer>
      </Modal>
    );
  }

  if (!activeCase) return null;

  if (topic.kind === "rename") {
    return (
      <RenameModal c={activeCase} close={close} onUpdated={onUpdatedCase} />
    );
  }

  if (topic.kind === "project") {
    return (
      <Modal title="Project assignment" close={close}>
        <Row
          icon={Folder}
          label="None (unassigned)"
          selected={!activeCase.projectId}
          action={async () => {
            const updated = await studio.updateCase(activeCase.id, {
              projectId: null,
            });
            onUpdatedCase(updated);
            close();
          }}
        />
        {projects.length === 0 && (
          <p className="caption">
            No projects created yet. Use the + icon under Projects in the
            sidebar to add one.
          </p>
        )}
        {projects.map((p) => (
          <Row
            key={p.id}
            icon={Folder}
            label={p.name}
            selected={activeCase.projectId === p.id}
            action={async () => {
              const updated = await studio.updateCase(activeCase.id, {
                projectId: p.id,
              });
              onUpdatedCase(updated);
              close();
            }}
          />
        ))}
      </Modal>
    );
  }

  if (topic.kind === "profile") {
    const p = activeCase.profile;
    return (
      <Modal title={`${p.display.label} · v${p.version}`} close={close}>
        <p>{p.instructions}</p>
        <div className="profile-meta-box">
          <div>
            <small className="muted">Profile ID:</small> <code>{p.id}</code>
          </div>
          <div>
            <small className="muted">Digest:</small>{" "}
            <code className="break-all">{p.digest}</code>
          </div>
          <div>
            <small className="muted">Requires:</small>{" "}
            {p.requires.map((cap) => (
              <code key={cap} className="cap-chip">
                {cap}
              </code>
            ))}
          </div>
        </div>
        <p className="caption">
          Pinned at session creation. Subsequent profile edits cannot
          reinterpret historical runs.
        </p>
      </Modal>
    );
  }

  if (topic.kind === "log") {
    return (
      <Modal title="Case audit trail" close={close} wide>
        <AuditSummary c={activeCase} />
        <div className="audit-entries">
          {activeCase.audit.map((entry, idx) => (
            <div key={idx} className="audit-row">
              <span className="code muted">
                {new Date(entry.at).toLocaleTimeString()}
              </span>
              <code className="teal">{entry.action}</code>
              <span>{entry.detail}</span>
            </div>
          ))}
        </div>
      </Modal>
    );
  }

  if (topic.kind === "evidence") {
    return (
      <EvidenceModal
        c={activeCase}
        initialRev={topic.revision ?? activeCase.currentRevision}
        highlightRef={topic.highlightRef}
        close={close}
      />
    );
  }

  if (topic.kind === "compare") {
    return (
      <CompareModal
        c={activeCase}
        revision={topic.revision ?? activeCase.currentRevision}
        runtimes={runtimes}
        providers={providers}
        close={close}
        onUpdated={onUpdatedCase}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  if (topic.kind === "refresh") {
    return (
      <RefreshModal c={activeCase} close={close} onUpdated={onUpdatedCase} />
    );
  }

  if (topic.kind === "finding") {
    return (
      <AcceptFindingModal
        c={activeCase}
        runId={topic.runId}
        close={close}
        onUpdated={onUpdatedCase}
      />
    );
  }

  if (topic.kind === "report") {
    return <ReportModal c={activeCase} close={close} />;
  }

  if (topic.kind === "delete") {
    return (
      <Modal title="Delete investigation?" close={close}>
        <p>
          Permanently remove <strong>{activeCase.title}</strong>, its evidence
          snapshots (E1–E
          {activeCase.currentRevision}), drafts, and accepted findings from your
          local Studio store?
        </p>
        <footer>
          <button type="button" className="s-btn" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="s-btn danger"
            onClick={async () => {
              const id = activeCase.id;
              close();
              await onDeletedCase(id);
            }}
          >
            Delete session
          </button>
        </footer>
      </Modal>
    );
  }

  return null;
}

function RenameModal({
  c,
  close,
  onUpdated,
}: {
  c: CaseDetail;
  close: () => void;
  onUpdated: (next: CaseDetail) => void;
}) {
  const [name, setName] = useState(c.title);
  return (
    <Modal title="Rename investigation" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const updated = await studio.updateCase(c.id, { title: name.trim() });
          onUpdated(updated);
          close();
        }}
      >
        <input
          aria-label="Session name"
          maxLength={120}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <footer>
          <button type="submit" className="primary" disabled={!name.trim()}>
            Save
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function EvidenceModal({
  c,
  initialRev,
  highlightRef,
  close,
}: {
  c: CaseDetail;
  initialRev: number;
  highlightRef?: string;
  close: () => void;
}) {
  const [rev, setRev] = useState(initialRev);
  const [query, setQuery] = useState(highlightRef || "");
  const [onlyExceptions, setOnlyExceptions] = useState(false);

  const snap =
    c.revisions.find((r) => r.revision === rev) ||
    c.revisions[c.revisions.length - 1];

  const q = query.trim().toLowerCase();
  const filteredRows = (snap?.rows || []).filter(
    (r) =>
      (!onlyExceptions || r.exception) &&
      (!q ||
        r.ref.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.actor.toLowerCase().includes(q) ||
        r.outcome.toLowerCase().includes(q)),
  );

  return (
    <Modal title={`Evidence Snapshots · ${c.title}`} close={close} wide>
      {c.revisions.length > 1 && (
        <div className="segment">
          {c.revisions.map((r) => (
            <button
              key={r.revision}
              type="button"
              aria-pressed={r.revision === rev}
              onClick={() => {
                setRev(r.revision);
                setQuery("");
              }}
            >
              E{r.revision} ({r.total})
            </button>
          ))}
        </div>
      )}

      {snap && (
        <>
          <Graph snapshot={snap} />
          <div className="ev-meta caption">
            <div>
              <strong>Source:</strong> {snap.sourceLabel} ({snap.windowLabel})
            </div>
            <div>
              <strong>Digest:</strong> <code>{snap.digest}</code>
            </div>
            <div>
              <strong>Coverage:</strong> {snap.coverageNote}
            </div>
          </div>

          <div className="ev-filter split">
            <div className="ev-search">
              <Search size={13} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search E${snap.revision} rows or refs (e.g. E${snap.revision}#001)…`}
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear row filter"
                  onClick={() => setQuery("")}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={onlyExceptions}
                onChange={(e) => setOnlyExceptions(e.target.checked)}
              />
              <span>{snap.labels[1]} only</span>
            </label>
          </div>

          <div className="ev-table-wrap">
            <table className="ev-table">
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Outcome</th>
                  <th>Actor / Subject</th>
                  <th>Summary</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.slice(0, 200).map((row) => (
                  <tr
                    key={row.ref}
                    className={
                      highlightRef === row.ref
                        ? "ev-highlight"
                        : row.exception
                          ? "ev-exc"
                          : undefined
                    }
                  >
                    <td className="code">{row.ref}</td>
                    <td>
                      <span
                        className={`pill-badge ${row.exception ? "Red" : "teal"}`}
                      >
                        {row.outcome}
                      </span>
                    </td>
                    <td className="code truncate">{row.actor || "—"}</td>
                    <td>{row.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredRows.length === 0 && (
              <p className="caption empty">
                No records match the current filter.
              </p>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

function CompareModal({
  c,
  revision,
  runtimes,
  providers,
  close,
  onUpdated,
  onOpenSettings,
}: {
  c: CaseDetail;
  revision: number;
  runtimes: AcpRuntime[];
  providers: ProvidersSnapshot;
  close: () => void;
  onUpdated: (next: CaseDetail) => void;
  onOpenSettings: (tab?: "models" | "runtimes") => void;
}) {
  const [mode, setMode] = useState<"second_opinion" | "handoff">(
    "second_opinion",
  );
  const [runtimeId, setRuntimeId] = useState(c.defaultRuntimeId);
  const completedRuns = c.runs.filter((r) => r.status === "completed");
  const [handoffRunId, setHandoffRunId] = useState(
    completedRuns[completedRuns.length - 1]?.id || "",
  );
  // Pick a different model choice by default if multiple choices exist
  const alternateChoice =
    providers.choices.find(
      (ch) =>
        !(ch.providerId === c.defaultProviderId && ch.model === c.defaultModel),
    ) || providers.choices[0];
  const [selection, setSelection] = useState<SelectedModel | null>(
    alternateChoice
      ? {
          providerId: alternateChoice.providerId,
          model: alternateChoice.model,
          routeVersion: alternateChoice.routeVersion,
        }
      : null,
  );
  const [question, setQuestion] = useState(c.question);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const chosen = resolveSelectedChoice(providers.choices, selection, null);
  const runtime = runtimes.find((r) => r.id === runtimeId);
  const external = runtime && !runtime.bundled && !runtime.useStudioProviders;

  return (
    <Modal title={`Run another analyst on E${revision}`} close={close}>
      <div className="segment">
        <button
          type="button"
          aria-pressed={mode === "second_opinion"}
          onClick={() => setMode("second_opinion")}
        >
          Independent second opinion
        </button>
        <button
          type="button"
          aria-pressed={mode === "handoff"}
          disabled={completedRuns.length === 0}
          onClick={() => setMode("handoff")}
        >
          Explicit handoff
        </button>
      </div>

      <p>
        {mode === "second_opinion"
          ? `Runs ${c.profile.id} v${c.profile.version} against frozen snapshot E${revision} in a fresh ACP process. Prior drafts, conclusions, and data connections are excluded.`
          : `Starts a fresh ACP session on E${revision} and explicitly passes the selected prior draft for verification or continuation.`}
      </p>

      <div className="modal-fields">
        <label>
          <span>Runtime</span>
          <select
            className="s-input"
            value={runtimeId}
            onChange={(e) => setRuntimeId(e.target.value)}
          >
            {runtimes.map((rt) => {
              const compat = matchRuntimeCompatibility(c.profile, rt);
              return (
                <option key={rt.id} value={rt.id} disabled={!compat.compatible}>
                  {rt.name}
                  {!compat.compatible ? ` (${compat.reason})` : ""}
                </option>
              );
            })}
          </select>
        </label>

        <div>
          <span className="field-label">Model provider</span>
          {external ? (
            <p>Managed by {runtime.name}</p>
          ) : (
            <ModelPicker
              choices={providers.choices}
              current={selection}
              onPick={setSelection}
              onOpenProvidersSettings={() => {
                close();
                onOpenSettings("models");
              }}
            />
          )}
        </div>

        {mode === "handoff" && completedRuns.length > 0 && (
          <label>
            <span>Include prior draft</span>
            <select
              className="s-input"
              value={handoffRunId}
              onChange={(e) => setHandoffRunId(e.target.value)}
            >
              {completedRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} · {r.runtimeName} / {r.model} (E{r.revision})
                </option>
              ))}
            </select>
          </label>
        )}

        <label>
          <span>Question</span>
          <textarea
            rows={2}
            className="s-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
        </label>
      </div>

      {error && <div className="code-error">{error}</div>}

      <footer>
        <button type="button" className="s-btn" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !question.trim()}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              if (
                !external &&
                (!chosen ||
                  chosen.providerId !== selection?.providerId ||
                  chosen.model !== selection.model ||
                  chosen.routeVersion !== selection.routeVersion ||
                  (chosen.requiresConsent && !selection.consent))
              )
                throw Error(
                  "Choose and confirm the destination in Model provider.",
                );
              const updated = await studio.startRun(c.id, {
                kind: mode,
                revision,
                runtimeId,
                providerId: external
                  ? `external:${runtimeId}`
                  : chosen?.providerId || "offline",
                routeVersion: external ? undefined : chosen?.routeVersion,
                model: external ? runtime?.name : chosen?.model || null,
                consent: selection?.consent ?? false,
                handoffRunId: mode === "handoff" ? handoffRunId : null,
                question: question.trim(),
              });
              onUpdated(updated);
              close();
            } catch (err) {
              setError(describeError(err));
              setBusy(false);
            }
          }}
        >
          <Check size={15} />
          {mode === "second_opinion" ? "Compare drafts" : "Start handoff"}
        </button>
      </footer>
    </Modal>
  );
}

function RefreshModal({
  c,
  close,
  onUpdated,
}: {
  c: CaseDetail;
  close: () => void;
  onUpdated: (next: CaseDetail) => void;
}) {
  const nextRev = c.currentRevision + 1;
  const isSampleBlue =
    c.mode === "Blue" && c.config.sourceType === "sample_stream";
  const isSplunk = c.mode === "Blue" && c.config.sourceType === "splunk";
  const isCoding = c.mode === "Coding";
  const [rawText, setRawText] = useState("");
  const [files, setFiles] = useState<SourceFile[]>([]);
  const [probeHttp, setProbeHttp] = useState(false);
  const [runAnalysis, setRunAnalysis] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <Modal title={`Capture new evidence revision E${nextRev}`} close={close}>
      <p>
        {isCoding
          ? `Rescans ${c.config.workspacePath} into snapshot E${nextRev}.`
          : isSampleBlue
            ? `Captures E${nextRev} from ${c.sourceLabel} (including late-arriving edge forwarder records). All existing drafts remain permanently cited to E1–E${c.currentRevision}.`
            : isSplunk
              ? `Executes a fresh authorized Splunk query to capture E${nextRev} without altering E${c.currentRevision}.`
              : `Capture updated observations, log files, or HTTP surface checks into immutable snapshot E${nextRev}.`}
      </p>

      {!isSampleBlue && !isSplunk && !isCoding && (
        <div className="modal-fields">
          <div className="split">
            <span className="small muted">Updated logs / notes</span>
            <button
              type="button"
              className="teal small"
              onClick={() => fileRef.current?.click()}
            >
              <Paperclip size={13} /> Attach files
            </button>
          </div>
          <textarea
            rows={4}
            className="s-input code-input"
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Paste newly collected events, scan output, or posture updates…"
          />
          <input
            ref={fileRef}
            hidden
            multiple
            type="file"
            onChange={async (e) => {
              const incoming = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              try {
                setFiles(await readSafeTextAttachments(files, incoming));
              } catch (err) {
                setError(describeError(err));
              }
            }}
          />
          {files.length > 0 && (
            <div className="setup-files">
              {files.map((f, i) => (
                <span key={i} className="file-chip">
                  {f.name}
                  <button
                    type="button"
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {c.mode === "Red" && c.subject === "Web App" && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={probeHttp}
                onChange={(e) => setProbeHttp(e.target.checked)}
              />
              <Radio size={14} />
              <span>Re-probe live HTTP security headers (HEAD)</span>
            </label>
          )}
        </div>
      )}

      <label className="checkbox-row mt-small">
        <input
          type="checkbox"
          checked={runAnalysis}
          onChange={(e) => setRunAnalysis(e.target.checked)}
        />
        <span>Automatically analyze E{nextRev} after capture</span>
      </label>

      {error && <div className="code-error">{error}</div>}

      <footer>
        <button type="button" className="s-btn" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              const updated = await studio.refreshEvidence(c.id, {
                rawText,
                files,
                probeHttp,
                runAnalysis,
              });
              onUpdated(updated);
              close();
            } catch (err) {
              setError(describeError(err));
              setBusy(false);
            }
          }}
        >
          <Check size={15} />
          Capture E{nextRev}
        </button>
      </footer>
    </Modal>
  );
}

function AcceptFindingModal({
  c,
  runId,
  close,
  onUpdated,
}: {
  c: CaseDetail;
  runId: string;
  close: () => void;
  onUpdated: (next: CaseDetail) => void;
}) {
  const run = c.runs.find((r) => r.id === runId);
  const [title, setTitle] = useState(
    `${c.mode} finding on ${c.sourceLabel} (E${run?.revision ?? c.currentRevision})`,
  );
  const [severity, setSeverity] = useState<Severity>(
    c.mode === "Red" ? "High" : "Medium",
  );
  const [summary, setSummary] = useState(run?.answer || "");
  const [error, setError] = useState("");

  return (
    <Modal title="Accept human-reviewed finding" close={close} wide>
      <p className="caption">
        Provenance: Run <code>{runId}</code> ({run?.runtimeName} ·{" "}
        <code>{run?.model}</code>) cited to <strong>E{run?.revision}</strong> (
        {run?.verifiedRefs.length ?? 0} matched citations).
      </p>
      <form
        className="modal-fields"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const updated = await studio.acceptFinding(c.id, {
              runId,
              title,
              severity,
              summary,
            });
            onUpdated(updated);
            close();
          } catch (err) {
            setError(describeError(err));
          }
        }}
      >
        <label>
          <span>Finding title</span>
          <input
            className="s-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </label>
        <label>
          <span>Severity</span>
          <select
            className="s-input"
            value={severity}
            onChange={(e) => setSeverity(e.target.value as Severity)}
          >
            {(["Critical", "High", "Medium", "Low", "Info"] as const).map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ),
            )}
          </select>
        </label>
        <label>
          <span>Reviewed conclusion</span>
          <textarea
            rows={6}
            className="s-input"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            required
          />
        </label>
        {error && <div className="code-error">{error}</div>}
        <footer>
          <button type="button" className="s-btn" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary">
            <BookmarkCheck size={15} />
            Accept finding
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function ReportModal({ c, close }: { c: CaseDetail; close: () => void }) {
  const [markdown, setMarkdown] = useState("Generating report…");
  useEffect(() => {
    void studio
      .exportReport(c.id)
      .then(setMarkdown)
      .catch((e) => setMarkdown(describeError(e)));
  }, [c.id]);

  return (
    <Modal title="Investigation Report (Markdown)" close={close} wide>
      <pre className="report-preview">{markdown}</pre>
      <footer>
        <CopyText label="Copy Markdown report" text={markdown} />
        <button type="button" className="primary" onClick={close}>
          Done
        </button>
      </footer>
    </Modal>
  );
}
