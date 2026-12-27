import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCheck,
  Columns2,
  Download,
  FileText,
  GitCompare,
  History,
  Quote,
  X,
} from "lucide-react";
import {
  describeError,
  studio,
  type CaseDetail,
  type CaseFinding,
  type CaseRun,
  type CaseSummary,
  type EvidenceArtifact,
  type EvidenceRow,
  type EvidenceSnapshot,
} from "./api";
import "./review.css";

export type ReviewTarget = {
  tab: (typeof tabs)[number][0];
  revision?: number;
  ref?: string;
  findingId?: string;
};
type Props = {
  target?: ReviewTarget;
  compare?: boolean;
  c: CaseDetail;
  siblings: CaseSummary[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
};
type Source = EvidenceRow | EvidenceArtifact;
type Pair = {
  before: string | null;
  after: string | null;
  change: "added" | "removed" | "changed" | "unchanged" | "unverified";
};
type FindingState = {
  status: string;
  confidence: string;
  annotation: string;
  duplicateOf: string | null;
  at?: string;
  check?: {
    at: string;
    revision: number;
    digest: string;
    result: string;
    refs: Pair[];
  };
};
type Version = {
  number: number;
  at: string;
  template: string;
  markdown: string;
};
type Data = {
  findings: Record<string, FindingState>;
  notes: Record<string, { annotation: string; at: string; digest: string }>;
  versions: Version[];
};
type Context = {
  c: CaseDetail;
  data: Data;
  locked: boolean;
  busy: boolean;
  save: (op: string, payload: unknown) => Promise<Data | undefined>;
  quote: (label: string, body: string) => void;
  inspect: (revision: number, ref: string) => void;
};
const tabs = [
  ["Timeline", History],
  ["Evidence diff", GitCompare],
  ["Findings", CheckCheck],
  ["Compare runs", Columns2],
  ["Reports", FileText],
] as const;
const empty: Data = { findings: {}, notes: {}, versions: [] };
const unrated: FindingState = {
  status: "Open",
  confidence: "Unrated",
  annotation: "",
  duplicateOf: null,
};
const sources = (s: EvidenceSnapshot): Source[] => [...s.rows, ...s.artifacts];
const sourceName = (item: Source) =>
  "name" in item
    ? item.name
    : [item.actor, item.action, item.outcome].filter(Boolean).join(" · ");
const sourceText = (item: Source) =>
  "name" in item ? item.preview || "" : item.summary;
const at = (s: string) =>
  Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleString() : s;
const discard = () => window.confirm("Discard unsaved changes?");

export function Review(props: Props) {
  return <ReviewDialog key={props.c.id} {...props} />;
}

function ReviewDialog({
  c,
  siblings,
  onClose,
  onRefresh,
  compare,
  target,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<string>(
    compare ? "Compare runs" : (target?.tab ?? "Timeline"),
  );
  const [location, setLocation] = useState({
    revision: target?.revision ?? c.currentRevision,
    ref: target?.ref ?? "",
    visit: 0,
  });
  const [data, setData] = useState(
    (c as CaseDetail & { review?: Data }).review ?? empty,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = c.runs.some((r) => r.status === "running");
  const readOnly = running || !!c.archived || !!c.readOnly;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function close(insertion?: string) {
    if (
      busy ||
      (dialog.current?.querySelector('[data-dirty="true"]') && !discard())
    )
      return;
    dialog.current?.close();
    onClose();
    if (insertion)
      window.dispatchEvent(
        new CustomEvent("studio:insert", { detail: insertion }),
      );
  }
  const ctx: Context = {
    c,
    data,
    locked: readOnly || busy,
    busy,
    quote(label, body) {
      if (c.archived || c.readOnly) {
        setError("Restore a writable thread to insert a quote.");
        return;
      }
      const excerpt =
        body.length > 4000 ? body.slice(0, 4000) + "… [excerpt]" : body;
      close(`${label}\n> ${excerpt.replace(/\r\n?|\n/g, "\n> ")}\n`);
    },
    inspect(revision, ref) {
      const target = c.revisions.find((s) => s.revision === revision);
      if (
        !target ||
        (ref && !sources(target).some((item) => item.ref === ref))
      ) {
        setError("This reference is not in the frozen snapshot.");
        return;
      }
      if (
        dialog.current?.querySelector('.rv-source[data-dirty="true"]') &&
        !discard()
      )
        return;
      setError("");
      setLocation({ revision, ref, visit: location.visit + 1 });
      setTab("Timeline");
    },
    async save(op, payload) {
      if (readOnly || busy) return;
      setError("");
      setBusy(true);
      try {
        const next = (await studio.review(c.id, op, payload)) as Data;
        setData(next);
        try {
          await onRefresh();
        } catch (e) {
          setError(`Saved locally. Refresh failed: ${describeError(e)}`);
        }
        return next;
      } catch (e) {
        setError(describeError(e));
      } finally {
        setBusy(false);
      }
    },
  };
  const current = c.revisions.find((s) => s.revision === location.revision);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="rv-title"
      className="rv-dialog"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="rv-frame">
        <header className="rv-row">
          <h2 id="rv-title">Investigation review</h2>
          <span className="truncate muted grow">{c.title}</span>
          <small>
            {running
              ? "Read only during run"
              : c.archived || c.readOnly
                ? "Read only"
                : busy
                  ? "Saving…"
                  : "Local only"}
          </small>
          <button
            className="icon"
            disabled={busy}
            aria-label="Close review"
            onClick={() => close()}
          >
            <X size={17} />
          </button>
        </header>
        <nav aria-label="Review sections" className="rv-row">
          {tabs.map(([name, Icon]) => (
            <button
              key={name}
              aria-pressed={tab === name}
              onClick={() => setTab(name)}
            >
              <Icon size={15} />
              {name}
            </button>
          ))}
        </nav>
        {error && (
          <div role="alert" className="rv-row">
            {error}
            <button onClick={() => setError("")}>Dismiss</button>
          </div>
        )}
        <section hidden={tab !== "Timeline"}>
          {current ? (
            <Timeline
              key={location.visit}
              ctx={ctx}
              s={current}
              start={location.ref}
            />
          ) : (
            <Empty text="No frozen evidence in this thread." />
          )}
        </section>
        <section hidden={tab !== "Evidence diff"}>
          {c.revisions.length > 1 ? (
            <EvidenceDiff ctx={ctx} />
          ) : (
            <Empty text="Compare snapshots after a second evidence revision is captured." />
          )}
        </section>
        <section hidden={tab !== "Findings"}>
          {c.findings.length ? (
            <Findings ctx={ctx} start={target?.findingId} />
          ) : (
            <Empty text="No accepted findings in this thread." />
          )}
        </section>
        <section hidden={tab !== "Compare runs"}>
          <Runs
            ctx={ctx}
            revision={
              target?.tab === "Compare runs" ? target.revision : undefined
            }
            siblings={siblings.filter((s) => s.id !== c.id)}
          />
        </section>
        <section hidden={tab !== "Reports"}>
          <Reports ctx={ctx} />
        </section>
      </div>
    </dialog>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rv-empty">{text}</p>;
}

function Revision({
  label,
  value,
  c,
  onChange,
}: {
  label: string;
  value: number;
  c: CaseDetail;
  onChange: (v: number) => void;
}) {
  return (
    <label className="rv-row">
      {label}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {c.revisions.map((s) => (
          <option key={s.revision} value={s.revision}>
            E{s.revision} · {s.total} records
          </option>
        ))}
      </select>
    </label>
  );
}

function Snapshot({ s }: { s: EvidenceSnapshot }) {
  return (
    <div className="rv-meta">
      <strong>
        E{s.revision} · {s.sourceLabel}
      </strong>{" "}
      {s.isSample && <span className="rv-warn">Sample</span>}
      <div>
        {s.sourceType} · {s.windowLabel} · Captured {at(s.capturedAt)}
      </div>
      <div className={s.truncated ? "rv-warn" : ""}>
        {s.coverageNote} {s.exceptions} flagged · {s.artifacts.length} files
      </div>
      <code>{s.digest}</code>
    </div>
  );
}

function Timeline({
  ctx,
  s,
  start,
}: {
  ctx: Context;
  s: EvidenceSnapshot;
  start: string;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [ref, setRef] = useState(start);
  const time = (row: EvidenceRow) =>
    Number.isNaN(Date.parse(row.timestamp))
      ? Infinity
      : Date.parse(row.timestamp);
  const rows = [...s.rows].sort((a, b) => time(a) - time(b));
  const items = [...rows, ...s.artifacts].filter((item) => {
    const note = ctx.data.notes[item.ref];
    if (filter === "Flagged" && !("exception" in item && item.exception))
      return false;
    if (filter === "Files" && !("name" in item)) return false;
    if (filter === "Annotated" && !note) return false;
    return (
      !query ||
      [...Object.values(item), note?.annotation]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  const item = items.find((i) => i.ref === ref) ?? items[0];
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const saved = (id: string) =>
    ctx.data.notes[id]?.digest === s.digest
      ? ctx.data.notes[id].annotation
      : "";
  const dirty = Object.keys(drafts).filter((id) => drafts[id] !== saved(id));
  const note = item ? (drafts[item.ref] ?? saved(item.ref)) : "";
  const content =
    item &&
    ("timestamp" in item
      ? `${item.timestamp} · ${sourceName(item)}\n${item.summary}`
      : `${item.name} · ${item.sha256}\n${item.preview ?? ""}`);
  return (
    <div className="rv-pane rv-source" data-dirty={dirty.length > 0}>
      <div className="rv-row">
        <Revision
          c={ctx.c}
          label="Snapshot"
          value={s.revision}
          onChange={(v) => ctx.inspect(v, "")}
        />
        <input
          type="search"
          className="grow"
          aria-label="Search frozen sources"
          placeholder="Filter time, reference, actor or text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="Timeline filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {["All", "Flagged", "Files", "Annotated"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <small>{items.length} sources</small>
      </div>
      <Snapshot s={s} />
      {item ? (
        <div className="rv-master">
          <div className="rv-list">
            {items.map((row) => (
              <button
                key={row.ref}
                aria-pressed={row.ref === item.ref}
                onClick={() => setRef(row.ref)}
              >
                <small
                  className={
                    "exception" in row && row.exception ? "rv-warn" : ""
                  }
                >
                  {row.ref} · {"timestamp" in row ? row.timestamp : "File"}{" "}
                  {dirty.includes(row.ref)
                    ? " · Unsaved"
                    : saved(row.ref)
                      ? " · Note"
                      : ""}
                </small>
                <span className="truncate">{sourceName(row)}</span>
              </button>
            ))}
          </div>
          <div className="rv-detail" key={item.ref}>
            <div className="rv-row">
              <code className="teal grow">[{item.ref}]</code>
              <button onClick={() => ctx.quote(`[${item.ref}]`, content)}>
                <Quote size={14} />
                Quote to draft
              </button>
            </div>
            <h3>{sourceName(item)}</h3>
            {"name" in item ? (
              <>
                <small>{item.bytes} bytes · Stored preview only</small>
                <code>{item.sha256}</code>
              </>
            ) : (
              <small>
                {item.timestamp} · {item.exception ? "Flagged" : "Not flagged"}
              </small>
            )}
            <pre>{sourceText(item) || "No stored excerpt."}</pre>
            <label>
              Source annotation
              <textarea
                rows={3}
                maxLength={4000}
                disabled={ctx.locked}
                placeholder="Add context to this frozen reference…"
                value={note}
                onChange={(e) =>
                  setDrafts({ ...drafts, [item.ref]: e.target.value })
                }
              />
            </label>
            <div className="rv-row">
              <button
                className="primary"
                disabled={ctx.locked || note === saved(item.ref)}
                onClick={() =>
                  void ctx
                    .save("annotate", {
                      revision: s.revision,
                      digest: s.digest,
                      ref: item.ref,
                      annotation: note.trim() ? note : "",
                    })
                    .then((result) => {
                      if (result)
                        setDrafts((old) => ({
                          ...old,
                          [item.ref]: result.notes[item.ref]?.annotation ?? "",
                        }));
                    })
                }
              >
                Save annotation
              </button>
              <button
                disabled={!note.trim()}
                onClick={() => ctx.quote(`Annotation [${item.ref}]`, note)}
              >
                Annotation to draft
              </button>
              {dirty.length > 0 && <small>{dirty.length} unsaved</small>}
            </div>
          </div>
        </div>
      ) : (
        <Empty text="No matching frozen sources." />
      )}
    </div>
  );
}

function EvidenceDiff({ ctx }: { ctx: Context }) {
  const { c } = ctx;
  const [from, setFrom] = useState(c.revisions.at(-2)!.revision);
  const [to, setTo] = useState(c.revisions.at(-1)!.revision);
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [filter, setFilter] = useState("differences");
  const [status, setStatus] = useState("Comparing…");
  const a = c.revisions.find((s) => s.revision === from)!;
  const b = c.revisions.find((s) => s.revision === to)!;
  const items = new Map(
    [...sources(a), ...sources(b)].map((item) => [item.ref, item]),
  );
  useEffect(() => {
    let current = true;
    setStatus("Comparing…");
    setPairs([]);
    studio
      .review(c.id, "diff", { from, to })
      .then((result) => {
        if (current) {
          setPairs(result as Pair[]);
          setStatus("");
        }
      })
      .catch((e) => {
        if (current) setStatus(describeError(e));
      });
    return () => {
      current = false;
    };
  }, [c.id, from, to]);
  const visible = pairs.filter((p) =>
    filter === "differences" ? p.change !== "unchanged" : p.change === filter,
  );
  function cell(revision: number, ref: string | null, mark: string) {
    const item = ref ? items.get(ref) : null;
    return item ? (
      <button onClick={() => ctx.inspect(revision, item.ref)}>
        <code>
          {mark} {item.ref} ·{" "}
          {"name" in item
            ? `${item.bytes} bytes`
            : `${item.timestamp}${item.exception ? " · Flagged" : ""}`}
        </code>
        <strong>{sourceName(item)}</strong>
        <span>{"name" in item ? item.sha256 : item.summary}</span>
      </button>
    ) : (
      <div />
    );
  }
  return (
    <div className="rv-pane">
      <div className="rv-row">
        <Revision
          c={c}
          label="From"
          value={from}
          onChange={(v) => {
            if (v === to) setTo(from);
            setFrom(v);
          }}
        />
        <ArrowRight size={14} />
        <Revision
          c={c}
          label="To"
          value={to}
          onChange={(v) => {
            if (v === from) setFrom(to);
            setTo(v);
          }}
        />
      </div>
      <div className="rv-grid">
        <Snapshot s={a} />
        <Snapshot s={b} />
      </div>
      <div className="rv-row">
        {["differences", "added", "removed", "changed", "unchanged"].map(
          (kind) => (
            <button
              key={kind}
              aria-pressed={filter === kind}
              onClick={() => setFilter(kind)}
            >
              {kind === "differences"
                ? "All changes"
                : `${pairs.filter((p) => p.change === kind).length} ${kind}`}
            </button>
          ),
        )}
      </div>
      <small>
        Exact matches first, then unique time + actor + action or filename.
        Select either side to inspect.
      </small>
      <div className="rv-diff">
        {status || !visible.length ? (
          <Empty text={status || "No records in this view."} />
        ) : (
          visible.map((p) => (
            <div
              className="rv-grid"
              key={`${p.before}:${p.after}`}
              data-change={p.change}
            >
              {cell(from, p.before, p.change === "unchanged" ? "=" : "−")}
              {cell(to, p.after, p.change === "unchanged" ? "=" : "+")}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function Findings({ ctx, start }: { ctx: Context; start?: string }) {
  const { c, data } = ctx;
  const [id, setId] = useState(start ?? c.findings[0].id);
  const f = c.findings.find((item) => item.id === id) ?? c.findings[0];
  const [drafts, setDrafts] = useState<Record<string, FindingState>>({});
  const saved = (item: CaseFinding) => data.findings[item.id] ?? unrated;
  const changed = (item: CaseFinding) => {
    const d = drafts[item.id],
      v = saved(item);
    return (
      !!d &&
      (d.status !== v.status ||
        d.annotation !== v.annotation ||
        d.duplicateOf !== v.duplicateOf ||
        d.confidence !== v.confidence)
    );
  };
  const draft = drafts[f.id] ?? saved(f);
  const update = (patch: Partial<FindingState>) =>
    setDrafts({ ...drafts, [f.id]: { ...draft, ...patch } });
  const check = saved(f).check;
  const other = c.findings.filter((item) => item.id !== f.id);
  const related = other.filter(
    (item) =>
      item.title.trim().toLowerCase() === f.title.trim().toLowerCase() ||
      (item.snapshotDigest === f.snapshotDigest &&
        f.citations.some((ref) => item.citations.includes(ref))),
  );
  const primary = other.find((item) => item.id === draft.duplicateOf);
  return (
    <div className="rv-master" data-dirty={c.findings.some(changed)}>
      <div className="rv-list">
        {c.findings.map((item) => (
          <button
            key={item.id}
            aria-pressed={item.id === f.id}
            onClick={() => setId(item.id)}
          >
            <small>
              {item.severity} · E{item.revision} · {saved(item).status}
              {saved(item).duplicateOf ? " · Duplicate" : ""}
              {changed(item) ? " · Unsaved" : ""}
            </small>
            <span>{item.title}</span>
          </button>
        ))}
      </div>
      <div className="rv-detail" key={f.id}>
        <div className="rv-row">
          <small className="grow">
            {f.id} · {f.runId} · E{f.revision} · {f.model}
          </small>
          <button
            onClick={() =>
              ctx.quote(`${f.id} · E${f.revision} · ${f.title}`, f.summary)
            }
          >
            <Quote size={14} />
            Quote to draft
          </button>
        </div>
        <h3>{f.title}</h3>
        <pre>{f.summary}</pre>
        <div className="rv-row">
          {f.citations.map((ref) => (
            <button
              className="code"
              key={ref}
              onClick={() => ctx.inspect(f.revision, ref)}
            >
              {ref}
            </button>
          ))}
        </div>
        <div className="rv-row">
          <label>
            Status
            <select
              value={draft.status}
              disabled={ctx.locked}
              onChange={(e) => update({ status: e.target.value })}
            >
              {["Open", "Investigating", "Monitoring", "Resolved"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Confidence
            <select
              value={draft.confidence}
              disabled={ctx.locked}
              onChange={(e) => update({ confidence: e.target.value })}
            >
              {["Unrated", "Low", "Medium", "High"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="grow">
            Duplicate of
            <select
              value={draft.duplicateOf ?? ""}
              disabled={ctx.locked}
              onChange={(e) => update({ duplicateOf: e.target.value || null })}
            >
              <option value="">Independent finding</option>
              {draft.duplicateOf && !primary && (
                <option value={draft.duplicateOf}>
                  Missing · {draft.duplicateOf}
                </option>
              )}
              {other.map((item) => (
                <option
                  value={item.id}
                  key={item.id}
                  disabled={!!saved(item).duplicateOf}
                >
                  {item.id} · {item.title}
                </option>
              ))}
            </select>
          </label>
        </div>
        {related.length > 0 && (
          <div className="rv-row">
            <small>Same title or shared citations:</small>
            {related.map((item) => (
              <button
                key={item.id}
                disabled={ctx.locked || !!saved(item).duplicateOf}
                onClick={() => update({ duplicateOf: item.id })}
              >
                {item.id}
              </button>
            ))}
          </div>
        )}
        {primary && (
          <div className="rv-meta">
            <strong>Compare · {primary.title}</strong>
            <div>{primary.summary}</div>
            <small>{primary.citations.join(", ")}</small>
          </div>
        )}
        <label>
          Analyst annotation
          <textarea
            value={draft.annotation}
            disabled={ctx.locked}
            rows={3}
            maxLength={4000}
            onChange={(e) => update({ annotation: e.target.value })}
          />
        </label>
        <div className="rv-row">
          <button
            className="primary"
            disabled={ctx.locked || !changed(f)}
            onClick={() =>
              void ctx.save("finding", {
                findingId: f.id,
                status: draft.status,
                confidence: draft.confidence,
                annotation: draft.annotation,
                duplicateOf: draft.duplicateOf,
              })
            }
          >
            Save review
          </button>
          <button
            disabled={!draft.annotation.trim()}
            onClick={() =>
              ctx.quote(
                `Annotation · ${f.id} · E${f.revision}`,
                draft.annotation,
              )
            }
          >
            Annotation to draft
          </button>
          <small>Review only · retains both records</small>
        </div>
        <div className="rv-meta">
          <div className="rv-row">
            <button
              disabled={ctx.locked}
              onClick={() => void ctx.save("revalidate", { findingId: f.id })}
            >
              Revalidate against E{c.currentRevision}
            </button>
            {check && (
              <strong
                className={
                  check.result === "Citations matched" &&
                  check.revision === c.currentRevision
                    ? "teal"
                    : "rv-warn"
                }
              >
                {check.result} · E{check.revision} · {at(check.at)}
              </strong>
            )}
          </div>
          <small>
            Checks stored manifests and cited records, not the conclusion or
            original files.
          </small>
          {check?.refs.map((pair) => (
            <div key={pair.before} className="code">
              {pair.before} → {pair.after ?? "—"} · {pair.change}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function RunView({
  ctx,
  run,
  thread,
}: {
  ctx: Context;
  run?: CaseRun;
  thread: CaseDetail;
}) {
  if (!run) return <Empty text="No finished runs." />;
  return (
    <div className="rv-detail">
      <div className="rv-row">
        <strong className="grow">
          {run.model} · {run.runtimeName}
        </strong>
        <button
          disabled={!run.answer}
          onClick={() =>
            ctx.quote(
              `${thread.title} · ${thread.id} · ${run.id} · E${run.revision}`,
              run.answer,
            )
          }
        >
          <Quote size={14} />
          Quote to draft
        </button>
      </div>
      <small>
        {run.kind} · {run.status} · {at(run.startedAt)} · {run.profileId} v
        {run.profileVersion}
      </small>
      <code>
        E{run.revision} · {run.snapshotDigest}
      </code>
      <div className="rv-meta">
        Verified: {run.verifiedRefs.join(", ") || "None"}
        {run.invalidRefs.length > 0 && (
          <div className="rv-warn">
            Unverified: {run.invalidRefs.join(", ")}
          </div>
        )}
      </div>
      <strong>Question</strong>
      <p>{run.question}</p>
      <strong>Response</strong>
      <pre>{run.answer || "No answer recorded."}</pre>
    </div>
  );
}

function Runs({
  ctx,
  siblings,
  revision,
}: {
  ctx: Context;
  siblings: CaseSummary[];
  revision?: number;
}) {
  const { c } = ctx;
  const [threadId, setThreadId] = useState(c.id);
  const [loaded, setLoaded] = useState<CaseDetail>();
  const [error, setError] = useState("");
  const fingerprint = c.revisions.find((s) => s.revision === revision)?.digest;
  const pair = c.runs.filter(
    (r) =>
      fingerprint &&
      r.revision === revision &&
      r.status === "completed" &&
      r.snapshotDigest === fingerprint,
  );
  const [left, setLeft] = useState(
    pair.find((r) => r.kind !== "second_opinion" && r.kind !== "handoff")?.id ??
      "",
  );
  const [right, setRight] = useState(
    pair.findLast((r) => r.kind === "second_opinion")?.id ?? "",
  );
  const summary = siblings.find((s) => s.id === threadId);
  useEffect(() => {
    if (!summary) return;
    let current = true;
    setLoaded(undefined);
    setError("");
    studio
      .getCase(summary.id)
      .then((detail) => {
        if (current) setLoaded(detail);
      })
      .catch((e) => {
        if (current) setError(describeError(e));
      });
    return () => {
      current = false;
    };
  }, [summary?.id, summary?.updatedAt]);
  const other =
    threadId === c.id
      ? c
      : summary && loaded?.id === threadId
        ? loaded
        : undefined;
  const a = c.runs.filter((r) => r.status !== "running");
  const b = other?.runs.filter((r) => r.status !== "running") ?? [];
  const first = a.find((r) => r.id === left) ?? a.at(-1);
  const second =
    b.find((r) => r.id === right) ??
    b.findLast((r) => r.id !== first?.id) ??
    b.at(-1);
  const same =
    first &&
    second &&
    !!first.snapshotDigest &&
    first.snapshotDigest === second.snapshotDigest;
  function picker(
    label: string,
    list: CaseRun[],
    run: CaseRun | undefined,
    select: (v: string) => void,
  ) {
    return (
      <select
        aria-label={label}
        value={run?.id ?? ""}
        disabled={!list.length}
        onChange={(e) => select(e.target.value)}
      >
        {!list.length && <option value="">No finished runs</option>}
        {list.map((r) => (
          <option key={r.id} value={r.id}>
            {r.id} · E{r.revision} · {r.model} · {r.question.slice(0, 80)}
          </option>
        ))}
      </select>
    );
  }
  return (
    <div className="rv-pane">
      <div className="rv-grid">
        <div className="rv-stack">
          <span className="truncate">Current · {c.title}</span>
          {picker("Left run", a, first, setLeft)}
        </div>
        <div className="rv-stack">
          <select
            aria-label="Compare with thread"
            value={threadId}
            onChange={(e) => {
              setThreadId(e.target.value);
              setRight("");
              setError("");
            }}
          >
            <option value={c.id}>Same thread</option>
            {siblings.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} · {s.id}
              </option>
            ))}
          </select>
          {picker("Right run", b, second, setRight)}
        </div>
      </div>
      {first && second && (
        <small className={same ? "teal" : "rv-warn"}>
          {other === c && first === second
            ? "Same run selected"
            : same
              ? `Same frozen evidence · ${first.verifiedRefs.filter((ref) => second.verifiedRefs.includes(ref)).length} shared verified citations`
              : "Different evidence digests · reference numbers are not interchangeable"}
        </small>
      )}
      <div className="rv-grid rv-fill">
        <RunView ctx={ctx} run={first} thread={c} />
        {other ? (
          <RunView ctx={ctx} run={second} thread={other} />
        ) : (
          <Empty
            text={
              error || (summary ? "Loading thread…" : "Thread unavailable.")
            }
          />
        )}
      </div>
    </div>
  );
}

function Reports({ ctx }: { ctx: Context }) {
  const { versions } = ctx.data;
  const [base, setBase] = useState(versions.at(-1));
  const [template, setTemplate] = useState(base?.template ?? "Investigation");
  const [draftTemplate, setDraftTemplate] = useState(template);
  const [markdown, setMarkdown] = useState(base?.markdown ?? "");
  const [terms, setTerms] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const dirty = markdown !== (base?.markdown ?? "");
  const blocked = busy || ctx.busy;
  function load(version?: Version) {
    setBase(version);
    setMarkdown(version?.markdown ?? "");
    setTemplate(version?.template ?? template);
    setDraftTemplate(version?.template ?? template);
    setStatus("");
    setError("");
  }
  async function action(op: string, format?: string) {
    if (op === "template" && dirty && !discard()) return;
    setError("");
    setStatus("");
    setBusy(true);
    try {
      if (op === "version") {
        const data = await ctx.save(op, { template: draftTemplate, markdown });
        if (data) {
          load(data.versions.at(-1));
          setStatus("Saved a local version.");
        }
      } else if (op === "download") {
        const result = (await studio.review(ctx.c.id, op, {
          number: base?.number,
          format,
        })) as { canceled: boolean };
        setStatus(result.canceled ? "Save canceled." : "Saved to disk.");
      } else if (op === "redact") {
        const next = (await studio.review(ctx.c.id, op, {
          markdown,
          terms,
        })) as string;
        setMarkdown(next);
        setStatus(
          next === markdown
            ? "No matches found. Check manually."
            : "Masked in this draft only. Review before saving.",
        );
      } else {
        const draft = (await studio.review(ctx.c.id, "template", {
          template,
        })) as string;
        setBase(undefined);
        setDraftTemplate(template);
        setMarkdown(draft);
      }
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rv-reports" data-dirty={dirty}>
      <div className="rv-stack">
        <label>
          Template
          <select
            disabled={blocked}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
          >
            {["Investigation", "Executive brief", "Evidence register"].map(
              (v) => (
                <option key={v}>{v}</option>
              ),
            )}
          </select>
        </label>
        <button disabled={blocked} onClick={() => void action("template")}>
          Generate draft
        </button>
        <label>
          Report versions
          <select
            disabled={blocked}
            value={base?.number ?? ""}
            onChange={(e) => {
              if (!dirty || discard())
                load(versions.find((v) => v.number === Number(e.target.value)));
            }}
          >
            <option value="">New draft</option>
            {[...versions].reverse().map((v) => (
              <option key={v.number} value={v.number}>
                v{v.number} · {at(v.at)} · {v.template}
              </option>
            ))}
          </select>
        </label>
        <label>
          Redact literal terms
          <textarea
            rows={3}
            disabled={blocked}
            placeholder="One per line · case sensitive"
            value={terms}
            maxLength={4000}
            onChange={(e) => setTerms(e.target.value)}
          />
        </label>
        <button
          disabled={blocked || !markdown}
          onClick={() => void action("redact")}
        >
          Redact draft
        </button>
        <small>
          Also masks common secrets, URLs, emails and IPv4 addresses. Check
          manually. Prior versions are retained.
        </small>
        <button
          disabled={blocked || !base || dirty}
          onClick={() => void action("download", "md")}
        >
          <Download size={14} />
          Download Markdown
        </button>
        <button
          disabled={blocked || !base || dirty}
          onClick={() => void action("download", "pdf")}
        >
          <Download size={14} />
          Download PDF
        </button>
        <small>
          Saved versions only · new file · PDF prints Markdown as plain text.
        </small>
      </div>
      <div className="rv-pane">
        <div className="rv-row">
          <strong className="grow">
            Markdown {base && `· v${base.number}`}
            {dirty && " · Unsaved"}
          </strong>
          <button
            disabled={!dirty || blocked}
            onClick={() => {
              if (discard()) load(base);
            }}
          >
            Reset
          </button>
          <button
            className="primary"
            disabled={blocked || ctx.locked || !dirty || !markdown.trim()}
            onClick={() => void action("version")}
          >
            Save version
          </button>
        </div>
        <textarea
          aria-label="Markdown report"
          className="rv-editor"
          value={markdown}
          maxLength={131072}
          disabled={blocked}
          spellCheck={false}
          placeholder="Generate a template or write a local report. Review the exact text before saving a version."
          onChange={(e) => {
            setMarkdown(e.target.value);
            setStatus("");
          }}
        />
        {error && <span role="alert">{error}</span>}
        <small role="status">
          {status || `${markdown.length.toLocaleString()} / 131,072 characters`}
        </small>
      </div>
    </div>
  );
}
