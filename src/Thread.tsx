import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  CornerDownLeft,
  GitBranch,
  ListPlus,
  Pencil,
  Quote,
  BookmarkPlus,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Clock3,
  CodeXml,
  FileCheck2,
  FileCode2,
  FileEdit,
  FolderOpen,
  LoaderCircle,
  Lock,
  MessagesSquare,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  Sparkles,
  Square,
  Table,
  Terminal,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import {
  studio,
  describeError,
  readSafeTextAttachments,
  type CaseDetail,
  type CaseRun,
  type Draft,
  type LiveRunActivity,
  type PendingPermissionRequest,
  type PermissionModeId,
  type ProvidersSnapshot,
  type SourceFile,
  type ToolCallRecord,
  type TurnSegment,
} from "./api";
import { CopyText, FormattedDraft, IconButton } from "./Controls";
import { FileLinkContext, type FileLinkOpenOptions } from "./FileLinkContext";
import { ModelPicker, type SelectedModel } from "./ModelPicker";

import { ThreadFind, TurnScrubber, useThreadScroll } from "./ThreadNavigation";
import { partitionSettledTurn } from "./turnFold";
import {
  Attachment,
  CompletionList,
  getCompletions,
  PromptLibrary,
  QueueList,
  type QueueAction,
  type LibraryTab,
} from "./ComposerTools";
import "./conversation.css";

export type DialogTopic =
  | { kind: "filters" }
  | { kind: "rename" }
  | { kind: "project" }
  | { kind: "profile" }
  | { kind: "log" }
  | {
      kind: "evidence";
      revision?: number;
      highlightRef?: string;
      runId?: string;
    }
  | { kind: "compare"; revision?: number }
  | { kind: "refresh" }
  | { kind: "finding"; runId: string }
  | { kind: "report" }
  | { kind: "delete" };

export const PERMISSION_MODE_OPTIONS: {
  mode: PermissionModeId;
  label: string;
  shortLabel: string;
  detail: string;
}[] = [
  {
    mode: "default",
    label: "Supervised",
    shortLabel: "Supervised",
    detail:
      "Reads and searches run freely; file edits and shell commands prompt in chat.",
  },
  {
    mode: "acceptEdits",
    label: "Auto-accept edits",
    shortLabel: "Auto-edits",
    detail:
      "File edits inside the workspace run automatically; shell commands prompt.",
  },
  {
    mode: "bypassPermissions",
    label: "Full autonomy",
    shortLabel: "Full autonomy",
    detail:
      "Workspace file tools and shell commands run automatically without prompts.",
  },
];

export function permissionModeLabel(
  mode: PermissionModeId | undefined,
  short = false,
): string {
  const found =
    PERMISSION_MODE_OPTIONS.find((opt) => opt.mode === (mode || "default")) ||
    PERMISSION_MODE_OPTIONS[0];
  return short ? found.shortLabel : found.label;
}

function PermissionModeIcon({
  mode,
  size = 13.5,
}: {
  mode: PermissionModeId;
  size?: number;
}) {
  if (mode === "bypassPermissions")
    return <Zap size={size} className="perm-warn" />;
  if (mode === "acceptEdits")
    return <FileCheck2 size={size} className="teal" />;
  return <Lock size={size} />;
}

export function PermissionPicker({
  current,
  onPick,
}: {
  current: PermissionModeId;
  onPick: (mode: PermissionModeId) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = current || "default";
  const isDefault = active === "default";

  return (
    <div ref={boxRef} className="mp-wrap perm-wrap">
      <button
        type="button"
        className={`mp-trigger compact perm-trigger ${isDefault ? "perm-default" : "perm-elevated"} ${open ? "open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Autonomy: ${permissionModeLabel(active)}`}
        title={`Permissions: ${permissionModeLabel(active)}`}
        onClick={() => setOpen((v) => !v)}
      >
        <PermissionModeIcon mode={active} size={isDefault ? 14 : 13} />
        <span className={isDefault ? "sr-only" : "truncate"}>
          {permissionModeLabel(active, true)}
        </span>
        {!isDefault && <ChevronDown size={11.5} />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Tool autonomy"
          className="mp-popover upward perm-popover"
        >
          <div className="mp-group-label">Tool &amp; shell autonomy</div>
          <div role="listbox" aria-label="Autonomy mode" className="perm-list">
            {PERMISSION_MODE_OPTIONS.map((opt) => {
              const selected = opt.mode === active;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={busy}
                  className={`perm-option ${selected ? "selected" : ""}`}
                  onClick={async () => {
                    if (selected) {
                      setOpen(false);
                      return;
                    }
                    setBusy(true);
                    try {
                      await onPick(opt.mode);
                      setOpen(false);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <span className="perm-opt-icon">
                    <PermissionModeIcon mode={opt.mode} size={14} />
                  </span>
                  <span className="perm-opt-text">
                    <strong>
                      {opt.label}
                      {opt.mode === "default" ? (
                        <small className="muted"> · default</small>
                      ) : null}
                    </strong>
                    <small>{opt.detail}</small>
                  </span>
                  {selected ? (
                    <Check size={14} className="teal" />
                  ) : (
                    <span style={{ width: 14 }} />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function summarizeToolTarget(tool: ToolCallRecord): string {
  const input = tool.input;
  if (input && typeof input === "object") {
    const rec = input as Record<string, unknown>;
    for (const key of [
      "command",
      "path",
      "file_path",
      "pattern",
      "task_id",
      "taskId",
      "artifact_id",
      "description",
    ]) {
      if (typeof rec[key] === "string" && rec[key]) {
        return (rec[key] as string).split("\n")[0].trim();
      }
    }
  }
  const prefix = `${tool.name} `;
  if (tool.title?.startsWith(prefix)) {
    return tool.title.slice(prefix.length);
  }
  return tool.locations?.[0] || "";
}

function ToolIcon({ name, kind }: { name: string; kind: string }) {
  if (name === "Bash" || kind === "execute") return <Terminal size={13} />;
  if (name === "Edit" || name === "Write" || kind === "edit")
    return <FileEdit size={13} />;
  if (name === "Glob" || name === "Grep" || kind === "search")
    return <Search size={13} />;
  if (name === "Read" || kind === "read") return <FileCode2 size={13} />;
  return <Wrench size={13} />;
}

function ToolStatusMark({ status }: { status: string }) {
  if (status === "pending" || status === "in_progress") {
    return <LoaderCircle size={13} className="spin muted" />;
  }
  if (status === "failed") {
    return <CircleSlash size={13} className="perm-warn" />;
  }
  return status === "completed" ? (
    <Check size={13} className="tool-ok" />
  ) : (
    <span>{status || "Unknown"}</span>
  );
}

function ToolDetail({
  label,
  text,
  copyLabel,
  failed = false,
}: {
  label: string;
  text: string;
  copyLabel: string;
  failed?: boolean;
}) {
  const [wrap, setWrap] = useState(true);
  return (
    <div className={`tool-detail-block${failed ? " dc-failed" : ""}`}>
      <div className="tool-detail-label split">
        <span className="grow">{label}</span>
        <button
          type="button"
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
        >
          {wrap ? "Unwrap" : "Wrap"}
        </button>
        <CopyText text={text} label={copyLabel} />
      </div>
      <pre
        className="tool-pre"
        data-wrap={wrap}
        tabIndex={0}
        aria-label={label}
      >
        {text}
      </pre>
    </div>
  );
}

function ToolCallRow({
  tool,
  running,
}: {
  tool: ToolCallRecord;
  running: boolean;
}) {
  const [open, setOpen] = useState(false);
  const fileCtx = useContext(FileLinkContext);
  const target = summarizeToolTarget(tool);
  const hasDetails =
    tool.input != null ||
    Boolean(tool.output || tool.locations?.length || tool.title);
  const status =
    !running && ["in_progress", "pending"].includes(tool.status)
      ? "Unfinished"
      : tool.status;
  const input =
    open && tool.input != null
      ? typeof tool.input === "string"
        ? tool.input
        : JSON.stringify(tool.input, null, 2)
      : "";

  return (
    <div className="tool-row">
      <button
        type="button"
        className="tool-row-head"
        aria-expanded={open}
        disabled={!hasDetails}
        title={tool.title || target}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight
          size={13}
          className={`tool-chevron ${open ? "rotated" : ""} ${!hasDetails ? "dim" : ""}`}
        />
        <ToolIcon name={tool.name} kind={tool.kind} />
        <span className="tool-name">{tool.name}</span>
        <span className="tool-target code truncate">{target}</span>
        <span
          className="dc-tool-status"
          role="img"
          aria-label={status}
          title={status}
        >
          <ToolStatusMark status={status} />
        </span>
      </button>

      {open && hasDetails && (
        <div className="tool-row-body">
          {tool.title && <div>{tool.title}</div>}
          {tool.locations?.map((location, i) =>
            fileCtx?.enabled ? (
              <button
                key={i}
                type="button"
                className="code tool-loc-link"
                onClick={() => fileCtx.openFileLink(location)}
              >
                {location}
              </button>
            ) : (
              <div key={i} className="code">
                {location}
              </div>
            ),
          )}
          {input && (
            <ToolDetail label="Input" text={input} copyLabel="Copy input" />
          )}
          {tool.output && (
            <ToolDetail
              label={tool.status === "failed" ? "Status / Error" : "Output"}
              failed={tool.status === "failed"}
              text={tool.output}
              copyLabel="Copy output"
            />
          )}
        </div>
      )}
    </div>
  );
}

function ThinkingRow({ text, running }: { text: string; running: boolean }) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  const firstLine =
    text
      .trim()
      .split("\n")
      .map((l) => l.replace(/^[#>*_`~-\s]+/, "").replace(/\s+/g, " ").trim())
      .find((l) => l.length > 0) || "Model reasoning";

  return (
    <div className="thought-row">
      <button
        type="button"
        className="tool-row-head thought-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight
          size={13}
          className={`tool-chevron ${open ? "rotated" : ""}`}
        />
        <Brain size={13} className="thought-icon" />
        <span className="tool-name">{running ? "Thinking…" : "Thought"}</span>
        <span className="tool-target truncate muted">{firstLine}</span>
      </button>
      {open && (
        <div className="tool-row-body">
          <div className="tool-detail-label split">
            Reported reasoning <CopyText label="Copy reasoning" text={text} />
          </div>
          <pre className="tool-pre thought-pre" tabIndex={0}>
            {text.trim()}
          </pre>
        </div>
      )}
    </div>
  );
}

function PermissionPromptCard({
  request,
  onRespond,
}: {
  request: PendingPermissionRequest;
  onRespond: (requestId: string, optionId: string | null) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = request.toolCall.input as Record<string, unknown> | null;
  const detail =
    (input &&
      (typeof input.command === "string"
        ? input.command
        : typeof input.path === "string"
          ? input.path
          : typeof input.file_path === "string"
            ? input.file_path
            : null)) ||
    request.toolCall.title;

  return (
    <div
      className="perm-card"
      role="region"
      aria-label="Tool permission request"
    >
      <div className="perm-card-head">
        <ShieldAlert size={15} className="perm-warn" />
        <strong>Permission required · {request.toolCall.name}</strong>
      </div>
      {detail && (
        <pre className="perm-card-code" tabIndex={0}>
          {detail}
        </pre>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="perm-card-actions">
        {(() => {
          const hasAllowAlways = request.options.some(
            (o) => o.kind === "allow_always",
          );
          const ordered = [...request.options].sort((a, b) => {
            const rank = (kind: string) =>
              kind === "allow_always"
                ? 0
                : kind === "allow_once"
                  ? 1
                  : 2;
            return rank(a.kind) - rank(b.kind);
          });
          return ordered.map((opt) => {
            const isPrimary = hasAllowAlways
              ? opt.kind === "allow_always"
              : opt.kind === "allow_once";
            const isReject = opt.kind.startsWith("reject");
            return (
              <button
                key={opt.optionId}
                type="button"
                disabled={busy}
                className={
                  isPrimary
                    ? "primary small"
                    : isReject
                      ? "s-btn danger"
                      : "s-btn"
                }
                onClick={async () => {
                  setBusy(true);
                  try {
                    setError("");
                    await onRespond(request.requestId, opt.optionId);
                  } catch (err) {
                    setError(describeError(err));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {opt.name}
              </button>
            );
          });
        })()}
      </div>
    </div>
  );
}

function runBadgeLabel(run: CaseRun, mode: "Red" | "Blue" | "Coding"): string {
  if (mode === "Coding") {
    return "Coding Agent";
  }
  if (run.kind === "second_opinion") return "Second opinion";
  if (run.kind === "handoff") return "Handoff";
  if (run.kind === "refresh") return `Drost ${mode} · Refreshed`;
  if (run.kind === "followup") return `Drost ${mode} · Follow-up`;
  return `Drost ${mode}`;
}

export function AuditSummary({ c }: { c: CaseDetail }) {
  return (
    <div className="log">
      <div>
        <Clock3 size={13} />
        {c.projectName ? `${c.projectName} · ` : ""}
        {c.profile.display.label} v{c.profile.version} ·{" "}
        <span className="code">{c.profile.digest.slice(0, 19)}…</span>
      </div>
      {c.runs.map((r) => (
        <div key={r.id}>
          <span className="code">
            {c.mode === "Coding" || c.mode === "Red" ? "Turn" : `E${r.revision}`}
          </span>
          <span>
            {r.runtimeName} · {r.model} · {r.kind.replace("_", " ")} ({r.status}
            )
          </span>
        </div>
      ))}
    </div>
  );
}

type Branch = (runId: string, edit: boolean) => void;

function QuoteButton({
  text,
  prompt = false,
}: {
  text: string;
  prompt?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={prompt ? "Quote message" : "Quote response"}
      title="Quote selection or whole message"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        const root = e.currentTarget
          .closest(prompt ? ".dc-prompt" : ".draft")
          ?.querySelector(".answer");
        const selection = window.getSelection();
        const excerpt =
          selection &&
          root?.contains(selection.anchorNode) &&
          root.contains(selection.focusNode)
            ? selection.toString()
            : "";
        const detail =
          (excerpt || text)
            .trim()
            .split("\n")
            .map((l) => `> ${l}`)
            .join("\n") + "\n\n";
        window.dispatchEvent(new CustomEvent("studio:insert", { detail }));
      }}
    >
      <Quote size={13} /> Quote
    </button>
  );
}

function Question({
  text,
  run,
  onBranch,
  archived,
}: {
  text: string;
  run?: CaseRun;
  onBranch: Branch;
  archived?: boolean;
}) {
  return (
    <div className="dc-prompt">
      <div className="question followup-q">
        {run?.sourceFiles?.length ? (
          <div className="dc-attached">
            {run.sourceFiles.map((file, i) => (
              <Attachment key={i} file={file} />
            ))}
          </div>
        ) : run?.attachments?.length ? (
          <small>
            Attached: {run.attachments.map((a) => a.name).join(", ")}
          </small>
        ) : null}
        <FormattedDraft text={text} />
      </div>
      <div className="dc-actions">
        <CopyText label="Copy message" text={text} />
        {!archived && <QuoteButton text={text} prompt />}
        {run && (
          <button
            type="button"
            aria-label="Edit in new branch"
            title="Edit this prompt in a new branch"
            onClick={() => onBranch(run.id, true)}
          >
            <Pencil size={12} /> Edit in branch
          </button>
        )}
      </div>
    </div>
  );
}

function formatRunDuration(run: CaseRun, nowMs: number): string {
  const started = Date.parse(run.startedAt);
  const end =
    run.status === "running" ? nowMs : Date.parse(run.completedAt || "");
  if (!Number.isFinite(started) || !Number.isFinite(end)) return "1s";
  const seconds = Math.max(1, Math.floor((end - started) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

function formatLiveToolLabel(tool: ToolCallRecord, active = false): string {
  const rec =
    tool.input && typeof tool.input === "object"
      ? (tool.input as Record<string, unknown>)
      : null;
  const clean = (v: unknown) =>
    typeof v === "string" ? v.split("\n")[0].replace(/\s+/g, " ").trim() : "";
  const failed = !active && tool.status === "failed";

  if (tool.name === "TaskOutput") {
    const tid = clean(rec?.task_id) || clean(rec?.taskId) || summarizeToolTarget(tool);
    const verb = active ? "Reading output" : failed ? "Output check failed" : "Read output";
    return tid ? `${verb} · ${tid}` : verb;
  }
  if (tool.name === "TaskStop") {
    const tid = clean(rec?.task_id) || clean(rec?.taskId) || summarizeToolTarget(tool);
    const verb = active ? "Stopping task" : failed ? "Stop failed" : "Stopped task";
    return tid ? `${verb} · ${tid}` : verb;
  }
  if (tool.name === "Bash" || tool.kind === "execute") {
    const desc = clean(rec?.description) || clean(rec?.command);
    const fallback = tool.title
      ? tool.title.replace(/^Bash\s*:?\s*/i, "").trim()
      : "";
    const detail = desc || fallback;
    const verb = active ? "Running" : failed ? "Failed" : "Ran";
    return detail
      ? `${verb} · ${detail}`
      : active
        ? "Running command"
        : failed
          ? "Command failed"
          : "Ran command";
  }
  const target = summarizeToolTarget(tool);
  if (tool.name === "Read" || tool.kind === "read") {
    const verb = active ? "Reading" : failed ? "Read failed" : "Read";
    return target ? `${verb} · ${target}` : "Read";
  }
  if (tool.name === "Edit" || tool.name === "Write" || tool.kind === "edit") {
    const verb = active ? "Editing" : failed ? "Edit failed" : "Edited";
    return target ? `${verb} · ${target}` : tool.name || "Edit";
  }
  if (tool.name === "Grep" || tool.name === "Glob" || tool.kind === "search") {
    const verb = active ? "Searching" : failed ? "Search failed" : "Searched";
    return target ? `${verb} · ${target}` : tool.name || "Search";
  }
  if (target && target !== tool.name && target !== tool.title) {
    return `${tool.name || tool.title || "Tool"} · ${target}`;
  }
  return tool.title || tool.name || "Working";
}

function ShimmerText({ text }: { text: string }) {
  return <span className="live-shimmer-text truncate">{text}</span>;
}

function LiveThoughtSegmentRow({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const cleaned = text
    .replace(/^[#>*_`~-\s]+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return (
    <div className="live-thought-item">
      <button
        type="button"
        className="live-step-row"
        aria-expanded={open}
        title="Click to inspect model reasoning"
        onClick={() => setOpen((v) => !v)}
      >
        <Brain size={13.5} className="live-step-icon" />
        <span className="live-step-label truncate">{cleaned}</span>
      </button>
      {open && (
        <div className="tool-row-body live-step-body">
          <div className="tool-detail-label split">
            Reported reasoning <CopyText label="Copy reasoning" text={text} />
          </div>
          <pre className="tool-pre thought-pre" tabIndex={0}>
            {text.trim()}
          </pre>
        </div>
      )}
    </div>
  );
}

function LiveToolSegmentRow({
  tool,
  shimmer = false,
}: {
  tool: ToolCallRecord;
  shimmer?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const fileCtx = useContext(FileLinkContext);
  const label = formatLiveToolLabel(tool, shimmer);
  const hasDetails =
    tool.input != null ||
    Boolean(tool.output || tool.locations?.length || tool.title);
  const input =
    open && tool.input != null
      ? typeof tool.input === "string"
        ? tool.input
        : JSON.stringify(tool.input, null, 2)
      : "";

  return (
    <div
      className={`live-tool-item ${shimmer ? "live-tail-item" : ""}`}
      role={shimmer ? "status" : undefined}
    >
      <button
        type="button"
        className={`live-step-row ${shimmer ? "is-shimmer" : ""}`}
        aria-expanded={open}
        disabled={!hasDetails}
        title={tool.title || label}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="live-step-icon">
          <ToolIcon name={tool.name} kind={tool.kind} />
        </span>
        {shimmer ? (
          <ShimmerText text={label} />
        ) : (
          <span className="live-step-label truncate">{label}</span>
        )}
        {!shimmer && tool.status === "failed" && (
          <CircleSlash size={12.5} className="perm-warn" />
        )}
      </button>
      {open && hasDetails && (
        <div className="tool-row-body live-step-body">
          {tool.title && <div>{tool.title}</div>}
          {tool.locations?.map((location, i) =>
            fileCtx?.enabled ? (
              <button
                key={i}
                type="button"
                className="code tool-loc-link"
                onClick={() => fileCtx.openFileLink(location)}
              >
                {location}
              </button>
            ) : (
              <div key={i} className="code">
                {location}
              </div>
            ),
          )}
          {input && (
            <ToolDetail label="Input" text={input} copyLabel="Copy input" />
          )}
          {tool.output && (
            <ToolDetail
              label={tool.status === "failed" ? "Status / Error" : "Output"}
              failed={tool.status === "failed"}
              text={tool.output}
              copyLabel="Copy output"
            />
          )}
        </div>
      )}
    </div>
  );
}

function LiveRunningTurn({
  run,
  segments,
  thoughtText,
  streamedText,
  toolCalls,
  activity,
  hasPendingPermission,
  onClickRef,
}: {
  run: CaseRun;
  segments?: TurnSegment[];
  thoughtText: string;
  streamedText: string;
  toolCalls: ToolCallRecord[];
  activity?: LiveRunActivity;
  hasPendingPermission: boolean;
  onClickRef?: (refId: string) => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const duration = formatRunDuration(run, now);
  const toolMap = useMemo(() => {
    const m = new Map<string, ToolCallRecord>();
    for (const tc of toolCalls) m.set(tc.id, tc);
    return m;
  }, [toolCalls]);

  const activeTool = useMemo(
    () =>
      [...toolCalls]
        .reverse()
        .find((t) => t.status === "in_progress" || t.status === "pending"),
    [toolCalls],
  );

  const orderedSegments = useMemo(() => {
    const list: TurnSegment[] = [];
    if (segments && segments.length > 0) {
      for (const s of segments) list.push(s);
      if (
        streamedText &&
        !list.some((s) => s.kind === "text" && s.text.length > 0)
      ) {
        list.push({ id: "fallback-text", kind: "text", text: streamedText });
      }
      for (const tc of toolCalls) {
        if (!list.some((s) => s.kind === "tool" && s.toolId === tc.id)) {
          list.push({
            id: `fallback-tool-${tc.id}`,
            kind: "tool",
            toolId: tc.id,
          });
        }
      }
      return list;
    }
    if (thoughtText) {
      list.push({ id: "fb-thought", kind: "thought", text: thoughtText });
    }
    for (const tc of toolCalls) {
      list.push({ id: `fb-tool-${tc.id}`, kind: "tool", toolId: tc.id });
    }
    if (streamedText) {
      list.push({ id: "fb-text", kind: "text", text: streamedText });
    }
    return list;
  }, [segments, thoughtText, streamedText, toolCalls]);

  const activelyStreamingText =
    !activeTool &&
    activity?.kind === "streaming" &&
    now - activity.at < 900;

  return (
    <div className="live-turn-work" data-testid="live-turn-work">
      <div className="live-work-header" role="status" aria-live="polite">
        <span>Working for {duration}</span>
      </div>
      <div className="live-work-stream">
        {orderedSegments.map((seg, idx) => {
          if (seg.kind === "thought") {
            return <LiveThoughtSegmentRow key={seg.id} text={seg.text} />;
          }
          if (seg.kind === "tool") {
            const tc = toolMap.get(seg.toolId);
            if (!tc) return null;
            if (!hasPendingPermission && activeTool?.id === tc.id) {
              return null;
            }
            return <LiveToolSegmentRow key={seg.id} tool={tc} />;
          }
          if (seg.kind === "text" && seg.text) {
            return (
              <div key={seg.id} className="live-prose-segment">
                <FormattedDraft
                  text={seg.text}
                  streaming={idx === orderedSegments.length - 1}
                  onClickRef={onClickRef}
                />
              </div>
            );
          }
          return null;
        })}

        {!hasPendingPermission &&
          (activeTool ? (
            <LiveToolSegmentRow tool={activeTool} shimmer />
          ) : (
            <div className="live-step-row live-tail-row" role="status">
              {activelyStreamingText ? (
                <Sparkles size={13.5} className="live-step-icon" />
              ) : (
                <Brain size={13.5} className="live-step-icon" />
              )}
              <ShimmerText
                text={activelyStreamingText ? "Responding" : "Thinking"}
              />
            </div>
          ))}
      </div>
    </div>
  );
}

function WorkTraceFold({
  run,
  foldSegments,
  hasChronologicalSegments,
  thoughtText,
  toolCalls,
  hasAnswer,
  onClickRef,
}: {
  run: CaseRun;
  foldSegments?: TurnSegment[];
  hasChronologicalSegments?: boolean;
  thoughtText: string;
  toolCalls: ToolCallRecord[];
  hasAnswer: boolean;
  onClickRef?: (refId: string) => void;
}) {
  const live = run.status === "running";
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  const toolMap = useMemo(() => {
    const m = new Map<string, ToolCallRecord>();
    for (const tc of toolCalls) m.set(tc.id, tc);
    return m;
  }, [toolCalls]);

  if (hasChronologicalSegments) {
    if (!foldSegments || foldSegments.length === 0) return null;
  } else if (!thoughtText && toolCalls.length === 0) {
    return null;
  }

  const duration = formatRunDuration(run, now);
  const activeTool = [...toolCalls]
    .reverse()
    .find((t) => t.status === "in_progress" || t.status === "pending");

  const label = live
    ? activeTool
      ? `Working · ${activeTool.title || activeTool.name} (${duration})`
      : !hasAnswer
        ? `Thinking · ${duration}`
        : `Working · ${duration}`
    : `Worked for ${duration}`;

  return (
    <div className={`work-fold ${live ? "is-working" : ""}`}>
      <button
        type="button"
        className="work-fold-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span>{label}</span>
        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {expanded && (
        <div className="work-fold-body" aria-label="Execution trace">
          {hasChronologicalSegments && foldSegments ? (
            foldSegments.map((seg) => {
              if (seg.kind === "thought") {
                return <ThinkingRow key={seg.id} text={seg.text} running={live} />;
              }
              if (seg.kind === "tool") {
                const tc = toolMap.get(seg.toolId);
                if (!tc) return null;
                return <ToolCallRow key={seg.id} tool={tc} running={live} />;
              }
              if (seg.kind === "text" && seg.text.trim()) {
                return (
                  <div key={seg.id} className="work-fold-prose">
                    <FormattedDraft
                      text={seg.text}
                      streaming={false}
                      onClickRef={onClickRef}
                    />
                  </div>
                );
              }
              return null;
            })
          ) : (
            <>
              {thoughtText && <ThinkingRow text={thoughtText} running={live} />}
              {toolCalls.length > 0 && (
                <div className="tool-list" aria-label="Tool executions">
                  {toolCalls.map((tc) => (
                    <ToolCallRow key={tc.id} tool={tc} running={live} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function Thread({
  jump,
  c,
  liveChunks,
  liveThoughts,
  liveTools,
  liveSegments = {},
  liveActivity = {},
  pendingPermissions,
  openDialog,
  onOpenFileLink,
  onStopRun,
  onRetryRun,
  onRespondPermission,
  onToggleSettled,
  onBranch,
}: {
  c: CaseDetail;
  jump?: { runId: string; seq: number };
  liveChunks: Record<string, string>;
  liveThoughts: Record<string, string>;
  liveTools: Record<string, ToolCallRecord[]>;
  liveSegments?: Record<string, TurnSegment[]>;
  liveActivity?: Record<string, LiveRunActivity>;
  pendingPermissions: PendingPermissionRequest[];
  openDialog: (t: DialogTopic) => void;
  onOpenFileLink?: (target: string, options?: FileLinkOpenOptions) => void;
  onStopRun: (runId: string) => Promise<void>;
  onRetryRun: (run: CaseRun) => Promise<void>;
  onRespondPermission: (
    requestId: string,
    optionId: string | null,
  ) => Promise<void>;
  onToggleSettled: () => Promise<void>;
  onBranch: Branch;
}) {
  const [showAudit, setShowAudit] = useState(false);
  const { lane, target, latest } = useThreadScroll(
    c.id,
    pendingPermissions[0]?.runId,
    jump,
    c.runs.length,
  );
  const coding = c.mode === "Coding";
  const red = c.mode === "Red";
  const workspaceMode = coding || red;
  const locked = c.archived || c.readOnly;
  const active = c.runs.some((r) => r.status === "running");
  const initial = c.runs.find((r) => r.kind === "initial");
  const [error, setError] = useState("");
  async function act(operation: () => Promise<void>) {
    setError("");
    try {
      await operation();
    } catch (err) {
      setError(describeError(err));
    }
  }

  const canOpenFiles = Boolean(
    onOpenFileLink &&
      (c.mode === "Coding" ||
        Boolean(c.config.workspacePath) ||
        c.revisions.some((r) => (r.artifacts?.length ?? 0) > 0)),
  );
  const fileLinkCtx = useMemo(
    () =>
      canOpenFiles && onOpenFileLink
        ? {
            enabled: true,
            baseDir: "",
            openFileLink: onOpenFileLink,
          }
        : null,
    [canOpenFiles, onOpenFileLink],
  );

  const latestSnapshot = c.revisions.find(
    (r) => r.revision === c.currentRevision,
  );

  return (
    <FileLinkContext.Provider value={fileLinkCtx}>
      <div className="lane thread drost-chat" data-mode={c.mode} ref={lane}>
      <TurnScrubber runs={c.runs} lane={lane} liveChunks={liveChunks} />
      <ThreadFind lane={lane} />
      {!workspaceMode && c.runs.length === 0 && c.question && (
        <Question
          text={c.question}
          archived={locked}
          run={initial}
          onBranch={onBranch}
        />
      )}

      {latestSnapshot &&
        (coding ? (
          c.runs.length === 0 ? (
            <div className="snapshot coding-banner">
              <div className="graph">
                <div className="split">
                  <strong className="inline-actions">
                    {c.config.machineId && c.config.machineId !== "local" ? (
                      <Server size={14} className="teal" />
                    ) : (
                      <FolderOpen size={14} className="teal" />
                    )}
                    <span className="code">
                      {c.config.machineId && c.config.machineId !== "local"
                        ? `${c.config.machineLabel || c.config.machineId}:${c.config.workspacePath || latestSnapshot.sourceLabel}`
                        : c.config.workspacePath || latestSnapshot.sourceLabel}
                    </span>
                    {c.config.machineId && c.config.machineId !== "local" && (
                      <span className="relay-pill">
                        <Lock size={10} /> Zero-Secret SSH Relay
                      </span>
                    )}
                  </strong>
                  <span className="code muted inline-actions">
                    <PermissionModeIcon
                      mode={c.permissionMode || "default"}
                      size={12}
                    />
                    {permissionModeLabel(c.permissionMode)}
                  </span>
                </div>
              </div>
              <div className="snapshot-actions">
                <button
                  type="button"
                  onClick={() =>
                    openDialog({
                      kind: "evidence",
                      revision: latestSnapshot.revision,
                    })
                  }
                >
                  <Table size={13} />
                  Inspect folder listing ({Math.max(
                    0,
                    latestSnapshot.total - 1,
                  )}{" "}
                  items)
                </button>
                <button
                  type="button"
                  onClick={() => openDialog({ kind: "refresh" })}
                >
                  <RefreshCw size={13} />
                  Rescan folder
                </button>
              </div>
            </div>
          ) : null
        ) : red ? null : (
          <div className="snapshot dc-source">
            <div className="dc-source-line">
              <button
                type="button"
                className="dc-inspect"
                title={latestSnapshot.digest}
                onClick={() =>
                  openDialog({
                    kind: "evidence",
                    revision: latestSnapshot.revision,
                  })
                }
              >
                <Table size={13} /> Inspect E{latestSnapshot.revision} (
                {latestSnapshot.total})
              </button>
              <span
                className="truncate grow"
                title={`${latestSnapshot.sourceLabel} · ${latestSnapshot.windowLabel}`}
              >
                {latestSnapshot.sourceLabel} · {latestSnapshot.windowLabel}
              </span>
              {((c.config.machineId && c.config.machineId !== "local") ||
                c.config.workspacePath) && (
                <span
                  className="relay-pill"
                  title={
                    c.config.machineId && c.config.machineId !== "local"
                      ? `${c.config.machineLabel} · ${c.config.workspacePath || "~"} (Zero-Secret SSH Relay)`
                      : c.config.workspacePath
                  }
                >
                  {c.config.machineId && c.config.machineId !== "local" ? (
                    <>
                      <Server size={11} />
                      <span className="truncate">
                        {c.config.machineLabel} ·{" "}
                        {(c.config.workspacePath || "~")
                          .split("/")
                          .filter(Boolean)
                          .slice(-2)
                          .join("/") || "~"}
                      </span>
                    </>
                  ) : (
                    <>
                      <FolderOpen size={11} />
                      <span className="truncate">
                        {c.config.workspacePath
                          ?.split("/")
                          .filter(Boolean)
                          .slice(-2)
                          .join("/") || c.config.workspacePath}
                      </span>
                    </>
                  )}
                </span>
              )}
              <button
                type="button"
                onClick={() =>
                  openDialog({
                    kind: "compare",
                    revision: latestSnapshot.revision,
                  })
                }
              >
                <MessagesSquare size={12.5} /> Ask another agent
              </button>
              <button
                type="button"
                onClick={() => openDialog({ kind: "refresh" })}
              >
                <RefreshCw size={12.5} /> Refresh evidence
              </button>
              <button
                type="button"
                aria-expanded={showAudit}
                onClick={() => setShowAudit(!showAudit)}
              >
                {c.runs.length} {c.runs.length === 1 ? "run" : "runs"}
                {showAudit ? (
                  <ChevronDown size={12} />
                ) : (
                  <ChevronRight size={12} />
                )}
              </button>
            </div>
            {showAudit && <AuditSummary c={c} />}
          </div>
        ))}

      {coding && c.runs.length === 0 && (
        <div className="coding-empty">
          <CodeXml size={18} className="teal" />
          <div>
            <strong>Workspace ready</strong>
            <p className="caption">
              Send a message to inspect code, edit files, or run tests. Nothing
              runs until you prompt it.
            </p>
          </div>
        </div>
      )}

      {c.runs.map((run) => {
        const snap = c.revisions.find(
          (r) =>
            r.revision === run.revision &&
            !!r.digest &&
            r.digest === run.snapshotDigest,
        );
        const streamedText =
          run.status === "running"
            ? (liveChunks[run.id] ?? run.answer)
            : run.answer;
        const thoughtText =
          run.status === "running"
            ? (liveThoughts[run.id] ?? run.thinking ?? "")
            : (run.thinking ?? "");
        const toolCalls =
          run.status === "running"
            ? (liveTools[run.id] ?? run.toolCalls ?? [])
            : (run.toolCalls ?? []);
        const runPermissions = pendingPermissions.filter(
          (p) => p.runId === run.id,
        );
        const settledPartition =
          run.status !== "running"
            ? partitionSettledTurn({
                segments: run.segments,
                streamedText,
                thoughtText,
                toolCalls,
              })
            : null;
        const copyableAnswer =
          settledPartition && settledPartition.hasChronologicalSegments
            ? settledPartition.visibleAnswerText || streamedText
            : streamedText;
        const handleOpenRef = (refId: string) => {
          const revMatch = refId.match(/^E(\d+)#/);
          const revNum = revMatch ? Number(revMatch[1]) : run.revision;
          openDialog({
            kind: "evidence",
            revision: revNum,
            highlightRef: refId,
            runId: run.id,
          });
        };

        const isIsolatedTurn =
          run.kind === "second_opinion" || run.kind === "handoff";
        const doneTimestamp = Number.isFinite(
          Date.parse(run.completedAt || run.startedAt),
        )
          ? new Date(run.completedAt || run.startedAt).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })
          : "";

        return (
          <div
            key={run.id}
            data-run-id={run.id}
            className={"run-block" + (target === run.id ? " dc-selected" : "")}
          >
            {run.question && !isIsolatedTurn && (
              <Question
                text={run.question}
                run={run}
                archived={locked}
                onBranch={onBranch}
              />
            )}

            <article className="draft" data-state={run.status}>
              {isIsolatedTurn && (
                <div className="byline quiet-byline">
                  <b>{runBadgeLabel(run, c.mode)}</b>
                  <span className="truncate">
                    {run.runtimeName} · {run.model}
                  </span>
                  {!workspaceMode && <span className="code">E{run.revision}</span>}
                  <div className="grow" />
                  {run.status === "running" && (
                    <button
                      type="button"
                      className="stop-pill"
                      onClick={() => void act(() => onStopRun(run.id))}
                    >
                      <Square size={10} fill="currentColor" />
                      Stop
                    </button>
                  )}
                </div>
              )}

              {run.status === "running" ? (
                <LiveRunningTurn
                  run={run}
                  segments={liveSegments[run.id] ?? run.segments}
                  thoughtText={thoughtText}
                  streamedText={streamedText}
                  toolCalls={toolCalls}
                  activity={liveActivity[run.id]}
                  hasPendingPermission={runPermissions.length > 0}
                  onClickRef={workspaceMode ? undefined : handleOpenRef}
                />
              ) : (
                <>
                  <WorkTraceFold
                    run={run}
                    foldSegments={settledPartition?.foldSegments}
                    hasChronologicalSegments={
                      settledPartition?.hasChronologicalSegments
                    }
                    thoughtText={thoughtText}
                    toolCalls={toolCalls}
                    hasAnswer={Boolean(streamedText)}
                    onClickRef={workspaceMode ? undefined : handleOpenRef}
                  />
                  {settledPartition?.hasChronologicalSegments ? (
                    settledPartition.tailSegments.map((seg) => {
                      if (seg.kind === "text" && seg.text.trim()) {
                        return (
                          <FormattedDraft
                            key={seg.id}
                            text={seg.text}
                            streaming={false}
                            onClickRef={workspaceMode ? undefined : handleOpenRef}
                          />
                        );
                      }
                      if (seg.kind === "tool") {
                        const tc = toolCalls.find((t) => t.id === seg.toolId);
                        if (!tc) return null;
                        return (
                          <div key={seg.id} className="tool-list">
                            <ToolCallRow tool={tc} running={false} />
                          </div>
                        );
                      }
                      if (seg.kind === "thought" && seg.text.trim()) {
                        return (
                          <ThinkingRow
                            key={seg.id}
                            text={seg.text}
                            running={false}
                          />
                        );
                      }
                      return null;
                    })
                  ) : streamedText ? (
                    <FormattedDraft
                      text={streamedText}
                      streaming={false}
                      onClickRef={workspaceMode ? undefined : handleOpenRef}
                    />
                  ) : null}
                </>
              )}

              {runPermissions.map((req) => (
                <PermissionPromptCard
                  key={req.requestId}
                  request={req}
                  onRespond={onRespondPermission}
                />
              ))}

              {(run.status === "failed" || run.status === "interrupted") && (
                <div role="alert" className="run-alert">
                  <span>
                    {run.status === "interrupted" &&
                      "Run interrupted. Output may be incomplete. "}
                    {run.error ||
                      (run.status === "failed" ? "Run failed." : "")}
                  </span>
                  <button
                    type="button"
                    className="s-btn"
                    disabled={active || locked}
                    onClick={() => void act(() => onRetryRun(run))}
                  >
                    <RotateCcw size={12} />
                    Retry
                  </button>
                </div>
              )}

              {run.status === "cancelled" && (
                <div className="caption mt-small">
                  {workspaceMode
                    ? "Stopped by user."
                    : "Stopped by analyst · partial output not committed as finding."}
                </div>
              )}

              {run.status !== "running" && (
                <div className="dc-actions dc-turn-foot">
                  {copyableAnswer && (
                    <CopyText label="Copy" text={copyableAnswer} />
                  )}
                  <button
                    type="button"
                    aria-label="Branch from here"
                    title="Start a branch from this turn"
                    onClick={() => onBranch(run.id, false)}
                  >
                    <GitBranch size={13} />
                  </button>
                  {!locked && (
                    <button
                      type="button"
                      aria-label="Retry turn"
                      title="Retry this turn"
                      disabled={active}
                      onClick={() => void act(() => onRetryRun(run))}
                    >
                      <RotateCcw size={12.5} />
                    </button>
                  )}
                  {doneTimestamp && (
                    <time
                      className="dc-turn-time"
                      dateTime={run.completedAt || run.startedAt}
                    >
                      {doneTimestamp}
                    </time>
                  )}

                  {!workspaceMode && run.status === "completed" && (
                    <>
                      <span className="dc-foot-sep">·</span>
                      <button
                        type="button"
                        className="link-inline"
                        onClick={() =>
                          openDialog({
                            kind: "evidence",
                            revision: run.revision,
                            runId: run.id,
                          })
                        }
                      >
                        E{run.revision}
                      </button>
                      {snap && run.verifiedRefs.length > 0 && (
                        <span className="provenance-ok">
                          <CheckCircle2 size={11.5} />
                          {run.verifiedRefs.length} matched{" "}
                          {run.verifiedRefs.length === 1
                            ? "citation"
                            : "citations"}
                        </span>
                      )}
                      {run.invalidRefs.length > 0 && (
                        <span
                          className="provenance-warn"
                          title={`Unverified references not in E${run.revision}: ${run.invalidRefs.join(", ")}`}
                        >
                          <AlertTriangle size={11.5} />
                          {run.invalidRefs.length} unverified
                        </span>
                      )}
                      <span className="grow" />
                      <button
                        type="button"
                        className="accept-btn"
                        disabled={!!locked || !snap}
                        onClick={() =>
                          openDialog({ kind: "finding", runId: run.id })
                        }
                      >
                        <BookmarkPlus size={12.5} />
                        Accept finding
                      </button>
                    </>
                  )}
                </div>
              )}
            </article>
          </div>
        );
      })}

      {!workspaceMode && (
        <button
          type="button"
          className="status"
          onClick={() => void act(onToggleSettled)}
        >
          {c.status !== "Settled" ? (
            <>
              <i className="dot" />
              Active investigation <u>Mark settled</u>
            </>
          ) : (
            <>
              <Check size={14} /> Investigation settled <u>Reopen</u>
            </>
          )}
        </button>
      )}

      {error && (
        <div className="run-alert" role="alert">
          {error}
        </div>
      )}
      {latest}
    </div>
    </FileLinkContext.Provider>
  );
}

export function Composer({
  external,
  c,
  providers,
  onSendFollowup,
  onQueue,
  onCommand,
  onStopActive,
  onChangeModel,
  onChangePermissionMode,
  onOpenProfile: _onOpenProfile,
  onOpenProvidersSettings,
  onRefreshProviders,
}: {
  c: CaseDetail;
  providers: ProvidersSnapshot;
  external?: string;
  onQueue: QueueAction;
  onCommand: (command: string) => void;
  onSendFollowup: (
    message: string,
    files: SourceFile[],
    selection: SelectedModel | null,
    operationId: string,
  ) => Promise<void>;
  onStopActive: () => Promise<void>;
  onChangeModel: (selection: SelectedModel) => Promise<void>;
  onChangePermissionMode: (mode: PermissionModeId) => Promise<void>;
  onOpenProfile: () => void;
  onOpenProvidersSettings: () => void;
  onRefreshProviders: () => Promise<void>;
}) {
  // The host mounts a keyed composer per thread. Live case updates must not
  // overwrite newer local typing, and a mount is never a draft write.
  const [draft, setDraft] = useState<Draft>(
    () => c.draft ?? { text: "", files: [] },
  );
  const current = useRef(draft);
  const operation = useRef<string | null>(null);
  const submitting = useRef(false);
  const [switching, setSwitching] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const [warning, setWarning] = useState("");
  const [drag, setDrag] = useState(false);
  const [preview, setPreview] = useState(false);
  const [library, setLibrary] = useState<LibraryTab | null>(null);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [commandIndex, setCommandIndex] = useState(0);
  // Open only on a local edit, never a restored draft, quote or history entry.
  const [completion, setCompletion] = useState<{
    end: number;
    revision: number;
  } | null>(null);
  const nextCursor = useRef<number | null>(null);
  const [selection, setSelection] = useState<SelectedModel | null>(
    c.defaultProviderId
      ? {
          providerId: c.defaultProviderId,
          model: c.defaultModel || "",
          routeVersion: c.routeVersion,
        }
      : null,
  );
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const el = footerRef.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const sync = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) host.style.setProperty("--composer-height", `${h}px`);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      host.style.removeProperty("--composer-height");
    };
  }, []);
  const activeRun = c.runs.find((r) => r.status === "running");
  const queueing = !!(activeRun || c.queue?.length || c.queuePaused);
  const locked = c.archived || c.readOnly;
  const { text, files } = draft;
  const history = c.runs
    .filter(
      (r) =>
        r.question?.trim() && (r.kind === "initial" || r.kind === "followup"),
    )
    .map((r) => r.question)
    .reverse();
  const menu =
    completion && !preview && !locked && !library && !drag
      ? getCompletions(c, text, completion.end, completion.revision)
      : null;
  const choice = menu?.options[commandIndex]?.[0];
  const menuAction =
    menu?.kind === "reference"
      ? "Insert reference"
      : menu?.kind === "skill"
        ? "Browse skills"
        : "Use command";

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (c.mode === "Coding" && !c.runs.length) textareaRef.current?.focus();
  }, [c.id, c.mode, c.runs.length]);
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (nextCursor.current != null) {
      el.setSelectionRange(nextCursor.current, nextCursor.current);
      nextCursor.current = null;
    }
  }, [text, preview]);

  function change(next: Draft, index = -1, suggestAt?: number) {
    if (locked || !mounted.current) return;
    if (next.text.length > 12000) {
      setWarning("Messages are limited to 12,000 characters.");
      return;
    }
    operation.current = null;
    current.current = next;
    setDraft(next);
    setHistoryIndex(index);
    setCommandIndex(0);
    setCompletion(
      suggestAt == null
        ? null
        : { end: suggestAt, revision: c.currentRevision },
    );
    setWarning("");
    setSaveError("");
    void studio.saveDraft(c.id, next.text, next.files).catch((err) => {
      if (current.current === next) setSaveError(describeError(err));
    });
  }

  // Keep focus and the insertion point in this keyed composer, including when
  // the command opens a modal and a later studio:insert uses that selection.
  function replaceRange(
    start: number,
    end: number,
    value: string,
    suggest = false,
    cursor = start + value.length,
  ) {
    if (locked || current.current !== draft) return;
    const next = text.slice(0, start) + value + text.slice(end);
    if (next.length > 12000) {
      setWarning("This would exceed the 12,000 character limit.");
      return;
    }
    textareaRef.current?.focus({ preventScroll: true });
    nextCursor.current = cursor;
    change({ ...draft, text: next }, -1, suggest ? cursor : undefined);
  }

  function pick(value: string, via: "click" | "enter" | "tab") {
    if (
      !menu ||
      current.current !== draft ||
      locked ||
      switching ||
      sending ||
      reading
    )
      return;
    if (menu.kind === "command") {
      if (
        via === "click" ||
        (via === "enter" && text.toLowerCase() === `/${value}`)
      )
        execute(value);
      else replaceRange(menu.start, menu.end, `/${value}`, true);
      return;
    }
    if (menu.kind === "skill") {
      replaceRange(menu.start, menu.end, "");
      onCommand("skills");
      return;
    }
    replaceRange(menu.start, menu.end, `[${value}]`);
  }

  function focus(cursor?: number) {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      el?.focus({ preventScroll: true });
      if (cursor != null) el?.setSelectionRange(cursor, cursor);
    });
  }
  function insert(value: string) {
    const before = current.current;
    const el = textareaRef.current;
    const offset = el?.selectionStart ?? before.text.length;
    const start = before.text.slice(0, offset);
    const separator = start && !start.endsWith("\n") ? "\n" : "";
    const added = separator + value;
    const next = start + added + before.text.slice(el?.selectionEnd ?? offset);
    if (next.length > 12000) {
      setWarning(
        "This would exceed 12,000 characters. Insert a shorter selection.",
      );
      return false;
    }
    nextCursor.current = offset + added.length;
    change({ ...before, text: next });
    setPreview(false);
    focus();
    return true;
  }
  useEffect(() => {
    const add = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail;
      if (!locked && typeof value === "string" && value) insert(value);
    };
    window.addEventListener("studio:insert", add);
    return () => window.removeEventListener("studio:insert", add);
  });

  async function attach(batch: File[]) {
    if (locked || reading || sending || !batch.length) return;
    setReading(true);
    setWarning("");
    try {
      const next = await readSafeTextAttachments(current.current.files, batch);
      change({ ...current.current, files: next });
    } catch (err) {
      setWarning(describeError(err));
    } finally {
      setReading(false);
    }
  }
  function execute(command: string) {
    if (locked || sending || reading) return;
    if (command === "resume") {
      if (!c.queuePaused) {
        setWarning("The queue is not paused.");
        return;
      }
      const sent = current.current;
      setSending(true);
      void onQueue("resume")
        .then(() => {
          if (sent === current.current) change({ ...sent, text: "" });
        })
        .catch((err) => setWarning(describeError(err)))
        .finally(() => setSending(false));
      return;
    }
    change({ ...current.current, text: "" });
    if (command === "templates") setLibrary("Templates");
    else if (command === "stash") setLibrary("Stash");
    else if (command === "history") setLibrary("History");
    else onCommand(command);
  }
  async function submit() {
    const sent = current.current;
    if (
      locked ||
      switching ||
      submitting.current ||
      sending ||
      reading ||
      !sent.text.trim()
    )
      return;
    if (menu) {
      if (choice) pick(choice, "enter");
      return;
    }
    setWarning("");
    setSending(true);
    submitting.current = true;
    try {
      const route = providers.choices.find(
        (r) =>
          r.providerId === selection?.providerId && r.model === selection.model,
      );
      if (
        !external &&
        (!route || route.routeVersion !== selection?.routeVersion)
      )
        throw Error(
          "The saved model is unavailable. Please select a destination.",
        );
      if (!external && route?.requiresConsent && !selection?.consent)
        throw Error("Confirm access in the model picker before sending.");
      await onSendFollowup(
        sent.text.trim(),
        sent.files,
        selection,
        (operation.current ??= crypto.randomUUID()),
      );
      if (selection?.consent && mounted.current)
        setSelection({ ...selection, consent: false });
      // A slow acceptance must not delete the next draft or its attachments.
      if (current.current === sent && mounted.current) {
        change({ text: "", files: [] });
        setPreview(false);
        focus();
      }
    } catch (err) {
      setWarning(describeError(err));
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }

  if (locked)
    return (
      <footer ref={footerRef} className="composer-wrap drost-compose">
        <div className="lane dc-locked">
          {c.archived
            ? "Archived · Restore this thread to continue."
            : "Read-only thread"}
          {activeRun && (
            <button
              type="button"
              className="stop-pill"
              aria-label="Stop active run"
              onClick={() => void onStopActive()}
            >
              Stop
            </button>
          )}
        </div>
      </footer>
    );

  return (
    <footer ref={footerRef} className="composer-wrap drost-compose">
      <div className="lane">
        <QueueList c={c} onQueue={onQueue} />
        {warning && (
          <div role="alert" className="dc-warning split">
            {warning}
            <IconButton
              icon={X}
              label="Dismiss warning"
              action={() => setWarning("")}
            />
          </div>
        )}
        {saveError && (
          <div role="alert" className="dc-warning split">
            Draft not saved: {saveError}
            <button
              className="s-btn"
              type="button"
              onClick={() => change({ ...current.current })}
            >
              Retry save
            </button>
          </div>
        )}
        <div
          className={"composer" + (drag ? " dc-drag" : "")}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setDrag(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              setDrag(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            if (e.dataTransfer.files.length)
              void attach(Array.from(e.dataTransfer.files));
            else {
              const value = e.dataTransfer.getData("text/plain");
              if (value) insert(value);
              else setWarning("Drop plain text or UTF-8 files here.");
            }
          }}
        >
          {drag && (
            <div className="dc-drop">
              <Paperclip size={15} />
              Drop text or attach UTF-8 files
            </div>
          )}
          {files.length > 0 && (
            <div className="setup-files composer-files">
              {files.map((file, i) => (
                <Attachment
                  key={`${file.name}:${i}`}
                  file={file}
                  remove={
                    reading
                      ? undefined
                      : () =>
                          change({
                            ...draft,
                            files: files.filter((_, j) => i !== j),
                          })
                  }
                />
              ))}
            </div>
          )}
          {menu && (
            <CompletionList
              menu={warning ? { ...menu, note: warning } : menu}
              index={commandIndex}
              pick={(value) => pick(value, "click")}
            />
          )}
          {preview ? (
            <div className="dc-preview" aria-label="Message preview">
              <FormattedDraft text={text} />
            </div>
          ) : (
            <textarea
              ref={textareaRef}
              rows={1}
              aria-label="Message"
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-describedby="dc-compose-help"
              aria-controls={menu ? "dc-commands" : undefined}
              aria-activedescendant={
                choice ? `dc-command-${commandIndex}` : undefined
              }
              placeholder={
                queueing
                  ? "Queue a follow-up…"
                  : "Ask anything. @ files, $ skills, / commands"
              }
              maxLength={12000}
              value={text}
              onChange={(e) =>
                change(
                  { ...draft, text: e.currentTarget.value },
                  -1,
                  e.currentTarget.selectionStart,
                )
              }
              onSelect={(e) => {
                const { selectionStart, selectionEnd } = e.currentTarget;
                if (
                  completion &&
                  (selectionStart !== selectionEnd ||
                    selectionEnd !== completion.end)
                )
                  setCompletion(null);
              }}
              onBlur={() => setCompletion(null)}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  void attach(Array.from(e.clipboardData.files));
                }
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                const up = e.key === "ArrowUp",
                  down = e.key === "ArrowDown";
                const plain =
                  !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
                if (menu && e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setCompletion(null);
                  return;
                }
                if (menu && choice && plain && (up || down)) {
                  e.preventDefault();
                  setCommandIndex(
                    (commandIndex + (up ? -1 : 1) + menu.options.length) %
                      menu.options.length,
                  );
                } else if (
                  menu &&
                  choice &&
                  plain &&
                  e.key === "Tab" &&
                  text !== `/${choice}`
                ) {
                  e.preventDefault();
                  pick(choice, "tab");
                } else if (
                  (up || down) &&
                  plain &&
                  (!text || historyIndex >= 0)
                ) {
                  const index = historyIndex + (up ? 1 : -1);
                  if (index < -1 || index >= history.length) return;
                  e.preventDefault();
                  change({ ...draft, text: history[index] || "" }, index);
                } else if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (!e.repeat) void submit();
                }
              }}
            />
          )}
          <div className="tools">
            <input
              ref={fileInputRef}
              hidden
              multiple
              type="file"
              aria-label="Attach context files"
              onChange={(e) => {
                const batch = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                void attach(batch);
              }}
            />
            <IconButton
              label="Attach evidence or source files"
              icon={Paperclip}
              disabled={reading || sending}
              action={() => fileInputRef.current?.click()}
            />
            {preview && (
              <IconButton
                label="Edit message"
                active
                icon={Pencil}
                action={() => {
                  setPreview(false);
                  focus();
                }}
              />
            )}
            <span className="grow" />
            {external ? (
              <span className="truncate">Managed by {external}</span>
            ) : (
              <ModelPicker
                upward
                compact
                choices={providers.choices}
                current={selection}
                preferredRoleProviderId={
                  c.defaultProviderId ||
                  (c.mode === "Coding"
                    ? providers.roles.coding
                    : c.mode === "Blue"
                      ? providers.roles.blue
                      : providers.roles.red) ||
                  providers.roles.default
                }
                onPick={(next) => {
                  if (switching || submitting.current) return;
                  setSwitching(true);
                  void onChangeModel(next)
                    .then(() => {
                      operation.current = null;
                      setSelection(next);
                      setWarning("");
                    })
                    .catch((err) => setWarning(describeError(err)))
                    .finally(() => setSwitching(false));
                }}
                onOpenProvidersSettings={onOpenProvidersSettings}
                onRefresh={onRefreshProviders}
              />
            )}
            {!external && (
              <PermissionPicker
                current={c.permissionMode || "default"}
                onPick={async (mode) => {
                  try {
                    await onChangePermissionMode(mode);
                  } catch (err) {
                    setWarning(describeError(err));
                  }
                }}
              />
            )}
            {activeRun && (
              <button
                type="button"
                className="send dc-stop"
                aria-label="Stop active run"
                title="Stop generation"
                onClick={() =>
                  void onStopActive().catch((err) =>
                    setWarning(describeError(err)),
                  )
                }
              >
                <svg
                  viewBox="0 0 12 12"
                  width="11"
                  height="11"
                  aria-hidden="true"
                >
                  <rect
                    x="1.5"
                    y="1.5"
                    width="9"
                    height="9"
                    rx="1.8"
                    fill="currentColor"
                  />
                </svg>
              </button>
            )}
            {(!activeRun || Boolean(text.trim()) || Boolean(menu)) && (
              <button
                type="button"
                className="send"
                disabled={
                  switching ||
                  reading ||
                  sending ||
                  !text.trim() ||
                  (!!menu && !choice)
                }
                onMouseDown={(e) => e.preventDefault()}
                aria-label={
                  menu ? menuAction : queueing ? "Queue message" : "Send message"
                }
                title={
                  menu ? menuAction : queueing ? "Queue (Enter)" : "Send (Enter)"
                }
                onClick={() => void submit()}
              >
                {sending || reading ? (
                  <LoaderCircle size={15} className="spin" />
                ) : menu ? (
                  <CornerDownLeft size={16} />
                ) : queueing ? (
                  <ListPlus size={17} />
                ) : (
                  <ArrowUp size={17} />
                )}
              </button>
            )}
          </div>
        </div>
        {(menu || preview) && (
          <div className="dc-hints">
            <span className="grow" />
            <span id="dc-compose-help">
              {menu ? (
                <>
                  {choice && (
                    <>
                      ↑↓ Choose ·{" "}
                      {menu.kind === "command"
                        ? "Tab complete"
                        : menu.kind === "reference"
                          ? "Tab insert"
                          : "Enter browse"}{" "}
                      ·{" "}
                    </>
                  )}
                  Esc literal
                </>
              ) : (
                "Preview · Edit message to keep typing"
              )}
            </span>
          </div>
        )}
        {library && (
          <PromptLibrary
            initial={library}
            text={text}
            history={history}
            insert={insert}
            stash={() => {
              change({ ...draft, text: "" });
              setPreview(false);
            }}
            close={() => setLibrary(null)}
          />
        )}
      </div>
    </footer>
  );
}
