import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Activity,
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  Check,
  ChevronDown,
  Circle,
  CircleDot,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  History,
  Laptop,
  ListChecks,
  LockKeyhole,
  Search,
  Server,
  X,
} from "lucide-react";
import type {
  CaseDetail,
  EvidenceSnapshot,
  PendingPermissionRequest,
  PlanEntry,
  ToolCallRecord,
} from "./api";
import { CopyText, IconButton } from "./Controls";
import type { ReviewTarget } from "./Review";
import type { FileView } from "./Files";
import { usePreferences } from "./preferences";
import {
  filterRecords,
  locateSource,
  recordBands,
  sourceIndex,
  type RecordFilter,
  type SourceRequest,
  type RecordItem,
} from "./provenance";

export type DockPage = "source" | "activity" | "session";
export const dockWidth = (n: number) =>
  Math.max(268, Math.min(480, Math.round(n)));
type Props = {
  c: CaseDetail;
  page: DockPage;
  change: (page: DockPage) => void;
  request: SourceRequest;
  inspect: (r: SourceRequest) => void;
  tools: Record<string, ToolCallRecord[]>;
  plans: Record<string, Record<string, PlanEntry[]>>;
  permissions: PendingPermissionRequest[];
  review: (target: ReviewTarget) => void;
  files: (view: FileView) => void;
  jump: (id: string) => void;
  second: (revision: number) => void;
  width: number;
  resize: (next: number) => void;
  close: () => void;
  overlay: boolean;
  children: ReactNode;
};
const date = (s: string) =>
  Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleString() : s;
function heading(item: RecordItem) {
  return "name" in item
    ? item.name
    : [item.actor, item.action].filter(Boolean).join(" · ");
}
function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="fd-pair">
      <span>{name}</span>
      <div>{children}</div>
    </div>
  );
}

export function FieldDock(props: Props) {
  const { c, page, change, request, width, resize, overlay, close, review } =
    props;
  const workspaceMode = c.mode === "Coding" || c.mode === "Red";
  const viewport = useRef<HTMLDivElement>(null);
  const handle = useRef(0);
  useLayoutEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [page, request]);
  useLayoutEffect(() => {
    if (!overlay) return;
    const previous = document.activeElement;
    const node = viewport.current;
    node?.focus({ preventScroll: true });
    return () => {
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        (node?.closest("aside")?.contains(document.activeElement) ||
          document.activeElement === document.body)
      )
        previous.focus({ preventScroll: true });
    };
  }, [overlay]);
  const tabs = [
    ["source", workspaceMode ? "Workspace" : "Evidence"],
    ["activity", "Activity"],
    ["session", "Session"],
  ] as const;
  return (
    <aside
      className="fd"
      aria-label={workspaceMode ? "Workspace inspector" : "Investigation inspector"}
      style={{ width }}
    >
      {!overlay && (
        <div
          className="fd-grip"
          tabIndex={0}
          role="separator"
          aria-label="Resize inspector"
          aria-orientation="vertical"
          aria-valuemin={268}
          aria-valuemax={480}
          aria-valuenow={width}
          onPointerDown={(e) => {
            handle.current = e.clientX + width;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              resize(dockWidth(handle.current - e.clientX));
          }}
          onDoubleClick={() => resize(280)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              resize(dockWidth(width + (e.key === "ArrowLeft" ? 12 : -12)));
            }
          }}
        />
      )}
      <nav
        className="fd-tabs"
        aria-label="Inspector views"
        hidden={workspaceMode && page === "source" && !overlay}
      >
        {tabs.map(([id, title]) => (
          <button
            key={id}
            aria-pressed={page === id}
            onClick={() => change(id)}
          >
            {title}
            {id === "activity" &&
              c.runs.some((r) => r.status === "running") && (
                <i className="fd-pulse" />
              )}
          </button>
        ))}
        <span className="grow" />
        <IconButton icon={X} label="Close inspector" action={close} />
      </nav>
      <div ref={viewport} tabIndex={-1} className="fd-body">
        <div hidden={page !== "source"}>
          {workspaceMode ? <Workspace {...props} /> : <Evidence {...props} />}
        </div>
        {page === "activity" && <RunActivity {...props} />}
        <div hidden={page !== "session"}>{props.children}</div>
      </div>
      {!workspaceMode && (
        <footer className="fd-foot">
          <button onClick={() => review({ tab: "Findings" })}>
            <BookmarkCheck size={14} />
            Findings <b>{c.findings.length}</b>
          </button>
          <button onClick={() => review({ tab: "Reports" })}>
            <FileText size={14} />
            Reports <ArrowUpRight size={12} />
          </button>
        </footer>
      )}
    </aside>
  );
}

function Evidence(props: Props) {
  const { c, request, inspect } = props;
  const result = useMemo(
    () => locateSource(c.revisions, c.runs, c.currentRevision, request),
    [c, request],
  );
  if (!result.snap)
    return (
      <div className="fd-block">
        <h3>Source unavailable</h3>
        <p role="alert">{result.error}</p>
        {c.revisions.some((s) => s.revision === c.currentRevision) && (
          <button className="fd-link" onClick={() => inspect({})}>
            Browse E{c.currentRevision} instead <ArrowRight size={13} />
          </button>
        )}
      </div>
    );
  return (
    <Capture
      key={result.snap.revision}
      {...props}
      snap={result.snap}
      items={result.items}
      item={result.item}
    />
  );
}
function Capture({
  c,
  snap,
  items,
  item,
  review,
  request,
  inspect,
  jump,
  second,
  overlay,
  close,
}: Props & { snap: EvidenceSnapshot; items: RecordItem[]; item?: RecordItem }) {
  const [filter, setFilter] = useState<RecordFilter>("All");
  const [query, search] = useState("");
  const [limit, more] = useState(50);
  const index = useMemo(() => sourceIndex(snap, c.runs), [snap, c.runs]);
  const rows = useMemo(
    () => filterRecords(items, index, filter, query),
    [items, index, filter, query],
  );
  const bands = useMemo(() => recordBands(snap.rows), [snap]);
  const revision = snap.revision;
  const current = revision === c.currentRevision;
  const linked = item ? (index.get(item.ref) ?? []) : [];
  const findings = c.findings.filter(
    (f) =>
      f.revision === revision &&
      f.snapshotDigest === snap.digest &&
      (!item || f.citations.includes(item.ref)),
  );
  const data = (
    c as CaseDetail & {
      review?: {
        notes?: Record<string, { annotation: string; digest: string }>;
        findings?: Record<string, { status: string }>;
      };
    }
  ).review;
  const note = item && data?.notes?.[item.ref];
  const frozen = c.archived || c.readOnly;
  const show = (highlightRef?: string) => inspect({ revision, highlightRef });
  const pos = item ? items.indexOf(item) : -1;
  const focus = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (item) focus.current?.focus({ preventScroll: true });
  }, [request, item?.ref]);
  const title = item
    ? "name" in item
      ? "Captured file"
      : "Event record"
    : "Record index";
  const same = c.runs.filter(
    (r) =>
      r.kind === "second_opinion" &&
      r.status === "completed" &&
      r.revision === revision &&
      r.snapshotDigest === snap.digest,
  );
  return (
    <>
      <section className="fd-block fd-capture">
        <div className="fd-line">
          <span className="fd-kicker">
            <LockKeyhole size={12} />
            {snap.isSample ? "Sample · " : ""}Frozen capture
          </span>
          <span className="grow" />
          <select
            aria-label="Evidence revision"
            value={revision}
            onChange={(e) => inspect({ revision: Number(e.target.value) })}
          >
            {[...c.revisions].reverse().map((s) => (
              <option key={s.revision} value={s.revision}>
                E{s.revision}
                {s.revision === c.currentRevision ? " · Current" : " · Earlier"}
              </option>
            ))}
          </select>
        </div>
        <h3>{snap.sourceLabel}</h3>
        <p>{snap.windowLabel}</p>
        {bands.length > 0 && (
          <>
            <div
              className="fd-bands"
              role="group"
              aria-label="Record order, highlighted bands contain flags"
            >
              {bands.map((b) => {
                const label = `Records ${b.start + 1}–${b.end} · ${b.flagged} flagged · open ${b.ref}`;
                return (
                  <button
                    key={b.ref}
                    aria-label={label}
                    title={label}
                    data-flag={b.flagged > 0}
                    data-selected={pos >= b.start && pos < b.end}
                    onClick={() => show(b.ref)}
                  >
                    <i />
                  </button>
                );
              })}
            </div>
            <div className="fd-line fd-counts">
              <span>{snap.total} records</span>
              <span className="fd-warn">{snap.exceptions} flagged</span>
              <span>{index.size} cited</span>
            </div>
          </>
        )}
        {snap.truncated && <p className="fd-warn">{snap.coverageNote}</p>}
        <details className="fd-integrity">
          <summary>Captured {date(snap.capturedAt)}</summary>
          <p>{snap.coverageNote}</p>
          <code>{snap.digest}</code>
          <CopyText label="Copy fingerprint" text={snap.digest} />
        </details>
        {!current && (
          <button className="fd-link" onClick={() => inspect({})}>
            Viewing E{revision} · return to E{c.currentRevision}{" "}
            <ArrowRight size={12} />
          </button>
        )}
      </section>
      {item ? (
        <section className="fd-block fd-record" aria-label={title}>
          <div className="fd-line">
            <button className="fd-link" onClick={() => show()}>
              <ArrowLeft size={13} /> All records
            </button>
            <span className="grow" />
            <IconButton
              icon={ArrowLeft}
              label="Previous record"
              disabled={pos <= 0}
              action={() => show(items[pos - 1].ref)}
            />
            <IconButton
              icon={ArrowRight}
              label="Next record"
              disabled={pos >= items.length - 1}
              action={() => show(items[pos + 1].ref)}
            />
          </div>
          <div className="fd-line">
            <h3 tabIndex={-1} ref={focus}>
              {item.ref}
            </h3>
            {request.runId && (
              <span className="fd-match">
                <Check size={13} /> Citation matched
              </span>
            )}
          </div>
          {"name" in item ? (
            <>
              <Row name="File">{item.name}</Row>
              <Row name="Size">{item.bytes.toLocaleString()} bytes</Row>
              <Row name="SHA-256">
                <code>{item.sha256}</code>
              </Row>
              {item.preview && (
                <details>
                  <summary>Stored preview</summary>
                  <pre>{item.preview}</pre>
                </details>
              )}
            </>
          ) : (
            <>
              <Row name="Time">{item.timestamp}</Row>
              <Row name="Actor">{item.actor || "Not supplied"}</Row>
              <Row name="Action">{item.action}</Row>
              <Row name="Outcome">
                <span className={item.exception ? "fd-warn" : ""}>
                  {item.outcome}
                  {item.exception ? " · Flagged" : ""}
                </span>
              </Row>
              {item.summary && <p className="fd-summary">{item.summary}</p>}
            </>
          )}
          {note?.digest === snap.digest && (
            <p>Analyst note · {note.annotation}</p>
          )}
          <div className="fd-line fd-buttons">
            <button
              onClick={() =>
                review({ tab: "Timeline", revision, ref: item.ref })
              }
            >
              Timeline & notes
            </button>
            <button
              disabled={!!frozen || !current}
              title={
                current
                  ? "Insert only this identifier in the draft"
                  : "Draft uses a different capture"
              }
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent("studio:insert", {
                    detail: `[${item.ref}] `,
                  }),
                );
                if (overlay) close();
              }}
            >
              Insert reference
            </button>
          </div>
        </section>
      ) : (
        <section className="fd-block fd-index">
          <div className="fd-line">
            <strong>{title}</strong>
            <span className="grow" />
            <button
              className="fd-link"
              onClick={() => review({ tab: "Timeline", revision })}
            >
              <History size={13} />
              Timeline
            </button>
          </div>
          <label className="fd-search">
            <Search size={14} />
            <input
              type="search"
              aria-label="Filter evidence"
              placeholder="Actor, file or reference…"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                more(50);
              }}
            />
          </label>
          <div className="fd-line fd-filters">
            {(["All", "Flagged", "Cited", "Files"] as const).map((f) => (
              <button
                key={f}
                aria-pressed={f === filter}
                onClick={() => {
                  setFilter(f);
                  more(50);
                }}
              >
                {f}
              </button>
            ))}
            <span className="grow" />
            {rows.length}
          </div>
          <div className="fd-list">
            {rows.slice(0, limit).map((r) => (
              <button
                key={r.ref}
                title={heading(r)}
                onClick={() => show(r.ref)}
              >
                <code
                  className={"exception" in r && r.exception ? "fd-warn" : ""}
                >
                  {r.ref}
                </code>
                <span className="truncate">{heading(r)}</span>
                {index.has(r.ref) && <span className="fd-cited">cited</span>}
              </button>
            ))}
            {!rows.length && <p>No matching records in E{revision}.</p>}
            {rows.length > limit && (
              <button onClick={() => more(limit + 50)}>More records…</button>
            )}
          </div>
        </section>
      )}
      {item && (
        <section className="fd-block">
          <div className="fd-kicker">Cited by · {linked.length}</div>
          {linked.map((r) => (
            <button className="fd-action" key={r.id} onClick={() => jump(r.id)}>
              <span className="truncate">
                {r.kind === "second_opinion"
                  ? "Second opinion"
                  : `Turn ${c.runs.indexOf(r) + 1}`}{" "}
                · {r.model || r.runtimeName}
              </span>
              <ArrowUpRight size={13} />
            </button>
          ))}
          <p>
            {linked.length
              ? "A citation links a reply to this record. It does not verify the conclusion."
              : "No reply cites this record."}
          </p>
        </section>
      )}
      <section className="fd-block">
        <div className="fd-kicker">
          {item ? "Linked findings" : "Findings on E" + revision} ·{" "}
          {findings.length}
        </div>
        {findings.map((f) => (
          <button
            key={f.id}
            className="fd-action"
            onClick={() => review({ tab: "Findings", findingId: f.id })}
          >
            <span>{f.title}</span>
            <small>{data?.findings?.[f.id]?.status ?? "Open"}</small>
          </button>
        ))}
        {!findings.length && (
          <p>
            No accepted findings{" "}
            {item ? "linked to this record" : "on this capture"}.
          </p>
        )}
        {same.length > 0 && (
          <button
            className="fd-link"
            onClick={() => review({ tab: "Compare runs", revision })}
          >
            {same.length} second {same.length === 1 ? "opinion" : "opinions"} on
            E{revision} · Compare <ArrowUpRight size={13} />
          </button>
        )}
        <div className="fd-line fd-buttons">
          <button
            disabled={!!frozen || c.runs.some((r) => r.status === "running")}
            onClick={() => second(revision)}
          >
            Second opinion on E{revision}
          </button>
          {c.revisions.length > 1 && (
            <button onClick={() => review({ tab: "Evidence diff" })}>
              Evidence diff
            </button>
          )}
        </div>
      </section>
    </>
  );
}

function Workspace({ c, files, change }: Props) {
  const folder = c.config.workspacePath || c.sourceLabel;
  const folderName =
    folder?.replace(/[/\\]+$/, "").split(/[/\\]/).pop() ||
    folder ||
    "Local checkout";
  const remote = Boolean(c.config.machineId && c.config.machineId !== "local");
  const machineName = remote
    ? c.config.machineLabel || c.config.machineId || "Remote VM"
    : "Local Machine";
  return (
    <div className="fd-details-card">
      <div className="fd-details-group">
        <button
          type="button"
          className="fd-detail-row"
          title={`${machineName} · Session details`}
          onClick={() => change("session")}
        >
          {remote ? <Server size={15} /> : <Laptop size={15} />}
          <span className="truncate">
            {machineName}
            {c.runs.length ? ` (${c.runs.length})` : ""}
          </span>
        </button>
        <button
          type="button"
          className="fd-detail-row"
          title={folder || "Local checkout"}
          onClick={() => files("Files")}
        >
          <Folder size={15} />
          <span className="truncate">{folderName}</span>
          <ChevronDown size={14} className="fd-row-chevron" />
        </button>
        <button
          type="button"
          className="fd-detail-row"
          onClick={() => files("Files")}
        >
          <FolderOpen size={15} />
          <span className="truncate">Browse files</span>
          <ChevronDown size={14} className="fd-row-chevron" />
        </button>
        <button
          type="button"
          className="fd-detail-row"
          onClick={() => files("Search")}
        >
          <Search size={15} />
          <span className="truncate">Search workspace</span>
        </button>
      </div>

      <div className="fd-details-sep" />

      <div className="fd-details-group">
        <button
          type="button"
          className="fd-detail-row"
          onClick={() => files("Git")}
        >
          <GitBranch size={15} />
          <span className="truncate">Changes and history</span>
          <ChevronDown size={14} className="fd-row-chevron" />
        </button>
        <button
          type="button"
          className="fd-detail-row"
          onClick={() => files("Turns")}
        >
          <History size={15} />
          <span className="truncate">Files by turn</span>
        </button>
        <button
          type="button"
          className="fd-detail-row"
          onClick={() => change("activity")}
        >
          <Activity size={15} />
          <span className="truncate">Agent activity</span>
          <small>
            {c.runs.length} {c.runs.length === 1 ? "turn" : "turns"}
          </small>
        </button>
        <p className="fd-details-note">
          {c.runs.at(-1)?.contextNote ||
            "Read-only review opens on demand. No files are attached automatically."}
        </p>
      </div>
    </div>
  );
}

function RunActivity({ c, tools, plans, permissions, jump, inspect }: Props) {
  const [selected, select] = useState("");
  const pref = usePreferences();
  const run = c.runs.find((r) => r.id === selected) ?? c.runs.at(-1);
  if (!run)
    return (
      <section className="fd-block">
        <div className="fd-kicker">Activity</div>
        <h3>No turns yet</h3>
        <p>Plans and tool calls appear here when the agent reports them.</p>
      </section>
    );
  const live = run.status === "running";
  const plan = (live ? plans[c.id]?.[run.id] : undefined) ?? run.plan;
  const calls = (live ? tools[run.id] : undefined) ?? run.toolCalls ?? [];
  const pending = live
    ? permissions.filter((p) => p.caseId === c.id && p.runId === run.id)
    : [];
  const done = plan?.filter((p) => p.status === "completed").length ?? 0;
  return (
    <>
      <section className="fd-block">
        <div className="fd-line">
          <span className="fd-kicker">
            <Activity size={13} />
            Activity
          </span>
          <span className="grow" />
          <select
            aria-label="Select agent turn"
            value={selected}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">Latest · {c.runs.length}</option>
            {c.runs.map((r, i) => (
              <option key={r.id} value={r.id}>
                Turn {i + 1} · {r.kind.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </div>
        <h3>{run.model || run.runtimeName}</h3>
        <p>
          {run.runtimeName} · {run.protocol} · {run.status}
        </p>
        <p>
          {date(run.startedAt)}
          {run.inherited ? " · Inherited" : ""}
        </p>
        <button className="fd-link" onClick={() => jump(run.id)}>
          Go to turn {c.runs.indexOf(run) + 1}
          <ArrowUpRight size={13} />
        </button>
        {pending.length > 0 && (
          <button className="fd-action fd-warn" onClick={() => jump(run.id)}>
            {pending.length} awaiting approval · Review in chat
          </button>
        )}
      </section>
      <section className="fd-block">
        <div className="fd-kicker">
          <ListChecks size={14} /> Agent plan{" "}
          {plan?.length ? `· ${done}/${plan.length}` : ""}
        </div>
        {plan?.length ? (
          <ol className="fd-plan">
            {plan.map((step, i) => {
              const Icon =
                step.status === "completed"
                  ? Check
                  : step.status === "in_progress"
                    ? CircleDot
                    : Circle;
              return (
                <li key={i} title={step.priority + " priority"}>
                  <Icon
                    size={14}
                    aria-label={step.status.replaceAll("_", " ")}
                  />
                  <span>{step.content}</span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p>
            {plan
              ? "Agent cleared its plan."
              : "No plan reported for this turn."}
          </p>
        )}
      </section>
      <section className="fd-block">
        <div className="fd-kicker">Tool calls · {calls.length}</div>
        {!calls.length && <p>No tool calls reported.</p>}
        {calls.map((t) => (
          <details key={t.id} className="fd-tool">
            <summary>
              {t.name || t.kind}{" "}
              <span>
                {!live && ["pending", "in_progress"].includes(t.status)
                  ? "unfinished"
                  : t.status.replaceAll("_", " ")}
              </span>
            </summary>
            {pref.toolTargets && <p>{t.title}</p>}
            {t.output ? (
              <pre>
                {t.output.slice(0, 3000)}
                {t.output.length > 3000 ? "… [excerpt]" : ""}
              </pre>
            ) : (
              <p>No output recorded.</p>
            )}
          </details>
        ))}
      </section>
      <section className="fd-block">
        <div className="fd-kicker">
          Context · {run.continuity || "Not reported"}
        </div>
        <p>{run.contextNote}</p>
        {run.usage?.inputTokens != null && (
          <Row name="Tokens in">{run.usage.inputTokens.toLocaleString()}</Row>
        )}
        {run.usage?.outputTokens != null && (
          <Row name="Tokens out">{run.usage.outputTokens.toLocaleString()}</Row>
        )}
        {c.mode === "Blue" && (
          <>
            <button
              className="fd-link"
              onClick={() => inspect({ revision: run.revision, runId: run.id })}
            >
              E{run.revision} · {run.verifiedRefs?.length || 0} matched
              citations <ArrowUpRight size={13} />
            </button>
            {!!run.invalidRefs?.length && (
              <p className="fd-warn">Unmatched: {run.invalidRefs.join(", ")}</p>
            )}
          </>
        )}
      </section>
    </>
  );
}
