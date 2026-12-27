import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Files as FilesIcon,
  Folder,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitCommitHorizontal,
  History,
  LockKeyhole,
  Quote,
  RefreshCw,
  Search,
  WrapText,
  X,
} from "lucide-react";
import { studio, type CaseDetail } from "./api";
import "./files.css";

export type FileView = keyof typeof tabs;
type Props = { initial?: FileView; c: CaseDetail; onClose: () => void };
type Entry = { name: string; path: string; folder: boolean };
type Listing = { entries: Entry[]; limited: boolean };
type Hits = {
  hits: { path: string; line: number; excerpt: string }[];
  count: number;
  limited: boolean;
};
type Activity = { entries: { path: string; action: string; missing: boolean }[]; limited: boolean };
type Repository = {
  branch: string;
  hash: string | null;
  partial: boolean;
  checked: number;
  changes: { path: string; status: string }[];
  history: { hash: string; subject: string }[];
};
type Source = { lines: string[]; size: number };
type Diff = { hash: string; before: string[]; after: string[] };
type Target = { path: string; line?: number; needle?: string; diff?: boolean };
type Navigation = { current?: Target; open: (file: Target) => void };
const tabs = { Files: FilesIcon, Search, Turns: History, Git: GitBranch };

// A late response must never replace the next file, query or case.
function useReview<T>(id: string, op: string, payload: Record<string, string> = {}, revision = 0) {
  const key = JSON.stringify([id, op, payload, revision]);
  const [state, set] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!op) return;
    let live = true;
    void Promise.resolve().then(async () => {
      if (!live) return;
      try {
        const data = (await studio.files(id, op, payload)) as T;
        if (live) set({ key, data });
      } catch (err) {
        if (live)
          set({ key, error: err instanceof Error ? err.message : "Review is unavailable." });
      }
    });
    return () => {
      live = false;
    };
  }, [key]);
  return state?.key === key ? state : { data: undefined, error: undefined };
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="fr-hint" role="status">
      {children}
    </p>
  );
}

function FileTree({
  id,
  listing,
  nav,
  scope,
  depth = 0,
}: {
  id: string;
  listing: Listing;
  nav: Navigation;
  scope: (folder: string) => void;
  depth?: number;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  return (
    <>
      {!listing.entries.length && <Hint>No visible files here.</Hint>}
      {listing.entries.map((item) => {
        const { path, name, folder } = item;
        const open = expanded.includes(path);
        const Icon = folder ? (open ? FolderOpen : Folder) : FileCode2;
        const Arrow = open ? ChevronDown : ChevronRight;
        return (
          <div key={path}>
            <div
              className="fr-node"
              data-current={nav.current?.path === path}
              style={{ paddingLeft: Math.min(depth, 8) * 12 }}
            >
              <button
                className="fr-entry grow"
                title={path}
                aria-expanded={folder ? open : undefined}
                onClick={() => {
                  if (folder)
                    setExpanded(open ? expanded.filter((p) => p !== path) : [...expanded, path]);
                  else nav.open({ path });
                }}
              >
                {folder ? <Arrow size={13} /> : <span className="fr-indent" />}
                <Icon size={15} className={folder ? "fr-directory" : ""} />
                <span className="truncate">{name}</span>
              </button>
              {folder && (
                <button
                  title={`Search in ${path}`}
                  aria-label={`Search in ${path}`}
                  className="icon fr-scope"
                  onClick={() => scope(path)}
                >
                  <FolderSearch size={15} />
                </button>
              )}
            </div>
            {open && folder && (
              <Subtree id={id} path={path} nav={nav} scope={scope} depth={depth + 1} />
            )}
          </div>
        );
      })}
      {listing.limited && <Hint>Showing the first 300 directory entries only.</Hint>}
    </>
  );
}
function Subtree(props: {
  id: string;
  path: string;
  nav: Navigation;
  scope: (folder: string) => void;
  depth: number;
}) {
  const { data, error } = useReview<Listing>(props.id, "list", { path: props.path });
  return data ? <FileTree {...props} listing={data} /> : <Hint>{error || "Opening folder…"}</Hint>;
}

function Row({
  nav,
  target,
  label,
  children,
}: {
  nav: Navigation;
  target: Target;
  label?: string;
  children?: ReactNode;
}) {
  return (
    <button
      className="fr-result"
      title={target.path}
      data-current={target.path === nav.current?.path && target.line === nav.current.line}
      onClick={() => nav.open(target)}
    >
      <span>
        <FileCode2 size={14} />
        <b className="truncate grow">{target.path}</b>
        <small>{label}</small>
      </span>
      {children && <span className="fr-excerpt">{children}</span>}
    </button>
  );
}
function highlight(text: string, needle?: string) {
  const pos = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (pos < 0 || !needle) return text;
  return (
    <>
      {text.slice(0, pos)}
      <mark>{text.slice(pos, pos + needle.length)}</mark>
      {text.slice(pos + needle.length)}
    </>
  );
}
function Find({
  id,
  nav,
  scope,
  reset,
}: {
  id: string;
  nav: Navigation;
  scope: string;
  reset: () => void;
}) {
  const [term, setTerm] = useState("");
  const [query, search] = useState("");
  const { data, error } = useReview<Hits>(id, query ? "search" : "", { path: scope, query });
  return (
    <>
      <form
        className="fr-find"
        onSubmit={(e) => {
          e.preventDefault();
          search(term.trim());
        }}
      >
        <Search size={15} />
        <input
          autoFocus
          placeholder="Find text…"
          aria-label="Search workspace text"
          maxLength={120}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            search("");
          }}
        />
        <button className="icon" disabled={!term.trim()} aria-label="Run search" title="Run search">
          <ArrowRight size={16} />
        </button>
      </form>
      <div className="fr-context">
        <Folder size={14} />
        <span className="grow truncate" title={scope}>
          {scope || "Entire workspace"}
        </span>
        {scope && (
          <button
            className="icon"
            aria-label="Clear folder scope"
            title="Clear folder scope"
            onClick={reset}
          >
            <X size={14} />
          </button>
        )}
      </div>
      {!query ? (
        <Hint>
          Press Enter to find literal text, ignoring case. Use the folder search icon in Files to
          narrow the search.
        </Hint>
      ) : !data ? (
        <Hint>{error || "Searching local text…"}</Hint>
      ) : (
        <>
          <Hint>
            {data.hits.length ? `${data.hits.length} matching lines` : "No matches"} · {data.count}{" "}
            text files{data.limited ? " · Partial scan" : ""}
          </Hint>
          {data.hits.map((hit) => (
            <Row
              key={hit.path + ":" + hit.line}
              nav={nav}
              target={{ path: hit.path, line: hit.line, needle: query }}
              label={`L${hit.line}`}
            >
              {highlight(hit.excerpt, query)}
            </Row>
          ))}
        </>
      )}
    </>
  );
}
function Turns({ c, nav }: { c: CaseDetail; nav: Navigation }) {
  const [choice, choose] = useState("");
  const run = c.runs.find((r) => r.id === choice) ?? c.runs.at(-1);
  const { data, error } = useReview<Activity>(c.id, run ? "turn" : "", { runId: run?.id || "" });
  if (!run) return <Hint>File activity appears after the first turn.</Hint>;
  return (
    <>
      <select
        className="fr-turn"
        aria-label="Choose a turn"
        value={run.id}
        onChange={(e) => choose(e.target.value)}
      >
        {c.runs
          .map((r, i) => (
            <option key={r.id} value={r.id}>
              Turn {i + 1} · {r.question?.slice(0, 70) || r.kind}
            </option>
          ))
          .reverse()}
      </select>
      <Hint>Paths reported by tools, not confirmed changes. Previews show the current file.</Hint>
      {data ? (
        <>
          {!data.entries.length && <Hint>No reviewable paths reported for this turn.</Hint>}
          {data.entries.map((entry) => (
            <Row
              key={entry.path}
              nav={nav}
              target={{ path: entry.path }}
              label={entry.missing ? "Missing" : entry.action}
            />
          ))}
          {data.limited && <Hint>Only recent activity is shown.</Hint>}
        </>
      ) : (
        <Hint>{error || "Reading activity…"}</Hint>
      )}
    </>
  );
}
function Git({ id, nav }: { id: string; nav: Navigation }) {
  const { data, error } = useReview<Repository>(id, "git");
  if (!data) return <Hint>{error || "Comparing tracked files with local HEAD…"}</Hint>;
  return (
    <>
      <div className="fr-context">
        <GitBranch size={15} />
        <b className="truncate grow" title={data.branch}>
          {data.branch}
        </b>
        <code>{data.hash?.slice(0, 8)}</code>
      </div>
      {!data.history.length ? (
        <Hint>
          {data.hash
            ? "History unavailable. Only local, unpacked Git objects are supported."
            : "No readable local HEAD commit yet."}
        </Hint>
      ) : (
        <>
          <div className="fr-label">Changes vs HEAD · {data.changes.length}</div>
          {data.changes.map((item) => (
            <Row
              nav={nav}
              key={item.path}
              target={{ path: item.path, diff: true }}
              label={item.status}
            />
          ))}
          <Hint>
            {data.checked} tracked files checked{data.partial && " · Partial scan"}. Excludes
            untracked files and staging details.
          </Hint>
          <div className="fr-label">Local history · first parent</div>
          {data.history.map((commit) => (
            <div className="fr-commit" key={commit.hash}>
              <GitCommitHorizontal size={15} />
              <code>{commit.hash}</code>
              <span className="truncate" title={commit.subject}>
                {commit.subject || "Untitled"}
              </span>
            </div>
          ))}
          <Hint>Up to 10 commits. Packed history isn’t read.</Hint>
        </>
      )}
    </>
  );
}

// Keep line alignment bounded. Large rewrites fall back to a single replaced
// block between the unchanged prefix and suffix instead of quadratic work.
type Line = { value: string; number: number; sign: "" | "+" | "-" };
function compare({ before: a, after: b }: Diff) {
  const rows: Line[] = [];
  let i = 0,
    j = 0,
    m = a.length,
    n = b.length;
  const common = () => {
    rows.push({ value: a[i++], number: ++j, sign: "" });
  };
  while (i < m && j < n && a[i] === b[j]) common();
  while (m > i && n > j && a[m - 1] === b[n - 1]) {
    m--;
    n--;
  }
  const width = n - j + 1;
  const cells = width * (m - i + 1);
  const scores = cells <= 1_000_000 ? new Uint16Array(cells) : null;
  const offset = i * width + j;
  if (scores)
    for (let x = m - 1; x >= i; x--)
      for (let y = n - 1; y >= j; y--) {
        const k = x * width + y - offset;
        scores[k] =
          a[x] === b[y] ? 1 + scores[k + width + 1] : Math.max(scores[k + width], scores[k + 1]);
      }
  while (i < m || j < n) {
    const k = i * width + j - offset;
    if (i < m && j < n && a[i] === b[j]) common();
    else if (i < m && (j === n || !scores || scores[k + width] >= scores[k + 1]))
      rows.push({ value: a[i++], number: i, sign: "-" });
    else rows.push({ value: b[j++], number: j, sign: "+" });
  }
  while (i < a.length) common();
  return rows;
}

function Code({ target, file, close }: { target: Target; file: Source | Diff; close: () => void }) {
  const pre = useRef<HTMLPreElement>(null);
  const [wrap, setWrap] = useState(false);
  const [selection, setSelection] = useState("");
  const firstLine = useRef("");
  const rows = useMemo<Line[]>(
    () =>
      "before" in file
        ? compare(file)
        : file.lines.map((value, i) => ({ value, number: i + 1, sign: "" })),
    [file],
  );
  const focus = target.line ? target.line - 1 : rows.findIndex((r) => r.sign);
  useEffect(() => {
    const el = pre.current!;
    el.children[focus]?.scrollIntoView({ block: "center", inline: "nearest" });
    function update() {
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (!range || range.collapsed || !el.contains(range.commonAncestorContainer)) {
        setSelection("");
        return;
      }
      const start = range.startContainer;
      const row =
        start === el
          ? el.children[range.startOffset]
          : (start instanceof Element ? start : start.parentElement)?.closest("[data-line]");
      firstLine.current = row?.getAttribute("data-line") || "";
      setSelection(range.toString());
    }
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [focus]);
  const content = useMemo(
    () =>
      rows.map(({ number, value, sign }, i) => (
        <span
          className="fr-line"
          key={i}
          data-line={number}
          data-sign={sign}
          data-focus={i === focus && !sign}
        >
          {target.diff ? `${sign || " "} ` : ""}
          {i === focus ? highlight(value, target.needle) : value}
          {i < rows.length - 1 ? "\n" : ""}
        </span>
      )),
    [rows, target.diff, target.needle, focus],
  );
  const large = selection.length > 4000;
  const description =
    "hash" in file
      ? `${focus < 0 ? "No text changes" : "Diff"} · ${file.hash} → workspace`
      : `${rows.length} lines · ${file.size.toLocaleString()} B · UTF-8`;
  function insert() {
    if (large || !selection.trim()) return;
    const line = firstLine.current;
    const label =
      "hash" in file ? `${target.path} (${description})` : target.path + (line ? `:L${line}` : "");
    const detail = `> ${label}\n> ${selection.replace(/\n$/, "").replaceAll("\n", "\n> ")}\n`;
    window.dispatchEvent(new CustomEvent("studio:insert", { detail }));
    close();
  }
  return (
    <>
      <pre
        className={`fr-code${wrap ? " fr-wrap" : ""}`}
        ref={pre}
        tabIndex={0}
        aria-label={description}
      >
        {content}
      </pre>
      <div className="fr-footer">
        <span className="grow truncate" role="status">
          {large
            ? "Select up to 4,000 characters"
            : selection
              ? `${selection.length.toLocaleString()} characters selected`
              : description}
        </span>
        <button
          className="icon"
          aria-label="Wrap lines"
          aria-pressed={wrap}
          title="Wrap lines"
          onClick={() => setWrap(!wrap)}
        >
          <WrapText size={16} />
        </button>
        <button
          className="fr-quote"
          disabled={large || !selection.trim()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={insert}
          title="Select text to quote in the composer"
        >
          <Quote size={14} />
          Quote selection
        </button>
      </div>
    </>
  );
}
function Preview({
  id,
  target,
  open,
  close,
}: {
  id: string;
  target: Target;
  open: Navigation["open"];
  close: () => void;
}) {
  const [version, retry] = useState(0);
  const { data, error } = useReview<Source | Diff>(
    id,
    target.diff ? "diff" : "read",
    { path: target.path },
    version,
  );
  return (
    <>
      <div className="fr-filebar">
        <FileCode2 size={16} />
        <b className="grow truncate" title={target.path}>
          {target.path}
        </b>
        <div className="fr-switch">
          <button aria-pressed={!target.diff} onClick={() => open({ path: target.path })}>
            Preview
          </button>
          <button
            aria-pressed={!!target.diff}
            title="Compare with local Git HEAD"
            onClick={() => open({ path: target.path, diff: true })}
          >
            Diff
          </button>
        </div>
      </div>
      {data ? (
        <Code file={data} close={close} target={target} />
      ) : (
        <div className="fr-empty" role="status">
          <FileCode2 size={26} />
          <strong>{error ? "Preview unavailable" : "Opening file…"}</strong>
          {error && (
            <>
              <p>{error}</p>
              <button onClick={() => retry(version + 1)}>
                <RefreshCw size={14} />
                Try again
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}

function Review({ c, onClose, initial }: Props) {
  const [revision, refresh] = useState(0);
  const [tab, change] = useState<FileView>(initial ?? "Files");
  const [scope, setScope] = useState("");
  const [current, open] = useState<Target>();
  const root = useReview<Listing>(c.id, "list", {}, revision);
  const nav = { current, open };
  const folder = c.config.workspacePath?.split("/").at(-1);
  return (
    <div className="fr-panel">
      <div className="fr-header">
        <FolderOpen className="teal" size={19} />
        <h2 id="fr-title">Workspace review</h2>
        <ChevronRight size={14} />
        <span className="grow truncate" title={c.config.workspacePath}>
          {folder}
        </span>
        <span className="fr-lock">
          <LockKeyhole size={12} />
          Read only
        </span>
        <button
          className="icon"
          title="Refresh workspace"
          aria-label="Refresh workspace"
          onClick={() => refresh(revision + 1)}
        >
          <RefreshCw size={16} />
        </button>
        <button
          className="icon"
          title="Close (Esc)"
          aria-label="Close workspace review"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      {!root.data ? (
        <div className="fr-empty" role="status">
          <Folder size={26} />
          <strong>{root.error ? "Workspace unavailable" : "Opening workspace…"}</strong>
          <p>{root.error}</p>
        </div>
      ) : (
        <div className="fr-body">
          <div className="fr-sidebar">
            <div className="fr-tabs" role="group" aria-label="Workspace views">
              {(Object.keys(tabs) as (keyof typeof tabs)[]).map((name) => {
                const Icon = tabs[name];
                return (
                  <button key={name} aria-pressed={tab === name} onClick={() => change(name)}>
                    <Icon size={15} />
                    {name}
                  </button>
                );
              })}
            </div>
            <div className="fr-list" hidden={tab !== "Files"}>
              <FileTree
                id={c.id}
                listing={root.data}
                nav={nav}
                scope={(path) => {
                  setScope(path);
                  change("Search");
                }}
              />
            </div>
            {tab !== "Files" && (
              <div className="fr-list" key={tab}>
                {tab === "Search" && (
                  <Find id={c.id} nav={nav} scope={scope} reset={() => setScope("")} />
                )}
                {tab === "Turns" && <Turns c={c} nav={nav} />}
                {tab === "Git" && <Git id={c.id} nav={nav} />}
              </div>
            )}
            <div className="fr-policy">
              Hidden files, links and common credential files are excluded.
            </div>
          </div>
          <div className="fr-preview">
            {current ? (
              <Preview
                key={JSON.stringify(current)}
                id={c.id}
                target={current}
                open={open}
                close={onClose}
              />
            ) : (
              <div className="fr-empty">
                <FileCode2 size={30} />
                <strong>Choose a file to preview</strong>
                <p>
                  Select text to quote it in the composer. Files stay local until you send a
                  message.
                </p>
                <button onClick={() => change("Search")}>
                  <Search size={14} />
                  Search text
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function Files({ c, onClose, initial }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      className="fr-dialog"
      ref={dialog}
      aria-labelledby="fr-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.currentTarget === e.target) onClose();
      }}
    >
      <Review key={`${c.id}:${c.config.workspacePath}`} initial={initial} c={c} onClose={onClose} />
    </dialog>
  );
}
