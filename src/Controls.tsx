import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  X,
  Check,
  Copy,
  ChevronDown,
  WrapText,
  type LucideIcon,
} from "lucide-react";
import type { EvidenceSnapshot } from "./api";

export function IconButton({
  icon: Icon,
  label,
  action,
  active = false,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  action: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon " + (active ? "lit" : "")}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={action}
    >
      <Icon size={16} />
    </button>
  );
}

export function Logo() {
  return (
    <span className="brand">
      <svg
        width={16}
        height={16}
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="brand-hex"
      >
        <path
          d="M32 5 L55.38 18.5 L55.38 45.5 L32 59 L8.62 45.5 L8.62 18.5 Z"
          stroke="currentColor"
          strokeWidth="4.5"
          strokeLinejoin="miter"
        />
        <path
          d="M32 19.5 L42.83 25.75 L42.83 38.25 L32 44.5 L21.17 38.25 L21.17 25.75 Z"
          fill="currentColor"
          fillOpacity="0.48"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinejoin="miter"
        />
      </svg>
      <span className="brand-primary">Drost</span>
      <span className="brand-secondary">Studio</span>
    </span>
  );
}

function hashTint(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return h % 4;
}

export function Tile({ name }: { name: string }) {
  return (
    <span className={"tile tint" + hashTint(name || "A")} aria-hidden>
      {(name || "PR").slice(0, 2).toUpperCase()}
    </span>
  );
}

export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => {
      if (d.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide-dialog" : undefined}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="sheet">
        <header>
          <h2 id="modal-title">{title}</h2>
          <IconButton icon={X} label="Close dialog" action={close} />
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Row({
  icon: Icon,
  label,
  extra,
  action,
  selected = false,
  disabled = false,
}: {
  icon?: LucideIcon;
  label: string;
  extra?: ReactNode;
  action?: () => void;
  selected?: boolean;
  disabled?: boolean;
}) {
  const content = (
    <>
      {Icon && <Icon size={16} />}
      <span className="grow truncate">{label}</span>
      {selected ? <Check className="teal" size={16} /> : extra}
    </>
  );
  return action ? (
    <button
      type="button"
      className="row"
      title={label}
      disabled={disabled}
      onClick={action}
    >
      {content}
    </button>
  ) : (
    <div className="row" title={label}>
      {content}
    </div>
  );
}

export function Select({
  label,
  value,
  options,
  onPick,
  icon: Icon,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onPick: (i: number) => void;
  icon: LucideIcon;
}) {
  return (
    <label className="select">
      <Icon size={16} />
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onPick(e.currentTarget.selectedIndex)}
      >
        {options.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </label>
  );
}

export function Graph({ snapshot }: { snapshot: EvidenceSnapshot }) {
  const { bins, total, exceptions, normal, labels, revision } = snapshot;
  const peak = Math.max(1, ...bins);
  return (
    <div className="graph" aria-label={`${total} records in E${revision}`}>
      <div className="split">
        <strong>
          {total} {total === 1 ? "record" : "events"}
        </strong>
        <span className="code">
          E{revision} · {snapshot.digest.slice(7, 15)}
        </span>
      </div>
      <div
        className="bars"
        role="img"
        aria-label="Evidence distribution across buckets"
      >
        {bins.map((n, i) => (
          <i
            key={i}
            style={{ height: `${Math.max(n > 0 ? 8 : 2, (n * 100) / peak)}%` }}
            title={`${n} records`}
          />
        ))}
      </div>
      <div className="split caption">
        <span>
          {labels[0]} <b>{normal}</b>
        </span>
        <span>
          {labels[1]} <b>{exceptions}</b>
        </span>
      </div>
    </div>
  );
}

export function CopyText({
  text,
  label = "Copy",
}: {
  text: string;
  label?: string;
}) {
  const [state, setState] = useState("");
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy(button: HTMLButtonElement) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      // A modal makes the rest of the document inert, including fallback fields.
      const field = document.createElement("textarea");
      field.value = text;
      field.style.cssText = "position:fixed;opacity:0;pointer-events:none";
      (button.closest("dialog") || document.body).append(field);
      try {
        field.select();
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      } finally {
        field.remove();
        button.focus({ preventScroll: true });
      }
    }
    setState(copied ? "Copied" : "Select manually");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState(""), 1800);
  }

  return (
    <button
      type="button"
      className="copy-text"
      aria-label={label}
      title={label}
      onClick={(e) => void copy(e.currentTarget)}
    >
      {state === "Copied" ? <Check size={13} /> : <Copy size={13} />}
      <span aria-live="polite">{state || label}</span>
    </button>
  );
}

type DraftProps = { text: string; onClickRef?: (ref: string) => void };
type FileChipKind = "ts" | "js" | "md" | "agent" | "rs" | "css" | "data" | "file";

const FILE_CHIP_RE =
  /^(?:[\w.@/-]+\/)?([\w.-]+\.(?:tsx|ts|jsx|js|mjs|cjs|md|mdx|json|css|scss|html|rs|toml|ya?ml|py|sh|zsh|go|sql|sqlite|txt|conf|lock)|Dockerfile|Makefile)$/i;

function classifyFileChip(raw: string): FileChipKind | null {
  if (
    raw.length > 96 ||
    raw.includes(" ") ||
    raw.includes("://") ||
    raw.startsWith("-") ||
    raw.endsWith("/")
  )
    return null;
  const m = raw.match(FILE_CHIP_RE);
  if (!m) return null;
  const base = m[1].toLowerCase();
  if (base === "agents.md" || base === "claude.md") return "agent";
  const ext = base.includes(".") ? base.split(".").pop() || "" : base;
  if (ext === "ts" || ext === "tsx") return "ts";
  if (ext === "js" || ext === "jsx" || ext === "mjs" || ext === "cjs")
    return "js";
  if (ext === "md" || ext === "mdx") return "md";
  if (ext === "rs" || ext === "toml") return "rs";
  if (ext === "css" || ext === "scss" || ext === "html") return "css";
  if (
    ext === "json" ||
    ext === "yaml" ||
    ext === "yml" ||
    ext === "sql" ||
    ext === "sqlite"
  )
    return "data";
  return "file";
}

function FileChipIcon({ kind }: { kind: FileChipKind }) {
  if (kind === "md") {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M2 11.5V4.5L5 8l3-3.5v7M12.2 4.5v6.5m0 0L9.8 8.7m2.4 2.3 2.4-2.3"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "agent") {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M8 5.2v3.2m0 2.4h.01"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (kind === "ts" || kind === "js") {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect
          x="2"
          y="2"
          width="12"
          height="12"
          rx="2.6"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M5.5 6.4h5M8 6.4v4.6"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4.2 2.2h5.2L12.5 5.3v8.5H4.2a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M9.2 2.3v3.1h3.1"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Only emit React text and known elements. Links/images stay inert: no navigation,
// file URLs, remote requests, HTML, or styles controlled by model output.
function inline(
  text: string,
  onClickRef: DraftProps["onClickRef"],
  depth = 0,
): ReactNode {
  if (depth > 3) return text;
  const nodes: ReactNode[] = [];
  const token =
    /`([^`\n]+)`|\[(E\d+#(?:file-\d+|\d{1,4}))\]|\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*([^*\n]+)\*|(?<!\w)_([^_\n]+)_(?!\w)|!?\[([^\[\]\n]{1,256})\]\((https?:\/\/[^\s()]+)\)/g;
  let end = 0;
  for (const match of text.matchAll(token)) {
    const [raw, code, ref, bold, strong, strike, em, italics, label, url] =
      match;
    const key = match.index;
    if (key > end) nodes.push(text.slice(end, key));
    if (code) {
      const fileKind = classifyFileChip(code);
      nodes.push(
        fileKind ? (
          <code key={key} className="md-file-chip" data-file-kind={fileKind}>
            <FileChipIcon kind={fileKind} />
            {code}
          </code>
        ) : (
          <code key={key}>{code}</code>
        ),
      );
    }
    else if (ref)
      nodes.push(
        onClickRef ? (
          <button
            key={key}
            type="button"
            className="cite-pill"
            onClick={() => onClickRef(ref)}
            title={`Inspect evidence record ${ref}`}
          >
            {ref}
          </button>
        ) : (
          raw
        ),
      );
    else if (url)
      nodes.push(
        <span key={key}>
          {label} <bdi className="md-url">({url})</bdi>
        </span>,
      );
    else {
      const Tag = bold || strong ? "strong" : strike ? "del" : "em";
      nodes.push(
        <Tag key={key}>
          {inline(
            bold || strong || strike || em || italics,
            onClickRef,
            depth + 1,
          )}
        </Tag>,
      );
    }
    end = key + raw.length;
  }
  if (!end) return text;
  if (end < text.length) nodes.push(text.slice(end));
  return nodes;
}

function langChipKind(lang: string): FileChipKind | null {
  const l = lang.trim().toLowerCase().split(/\s+/)[0] || "";
  if (l === "ts" || l === "tsx" || l === "typescript") return "ts";
  if (l === "js" || l === "jsx" || l === "mjs" || l === "cjs" || l === "javascript")
    return "js";
  if (l === "md" || l === "mdx" || l === "markdown") return "md";
  if (l === "rs" || l === "rust" || l === "toml") return "rs";
  if (l === "css" || l === "scss" || l === "html") return "css";
  if (l === "json" || l === "yaml" || l === "yml" || l === "sql") return "data";
  return null;
}

function Snippet({ lang, code }: { lang: string; code: string }) {
  const [wrap, setWrap] = useState(true);
  const chipKind = langChipKind(lang);
  return (
    <div className="snippet">
      <div className="split">
        <span className="snippet-lang truncate" data-file-kind={chipKind || undefined}>
          {chipKind && <FileChipIcon kind={chipKind} />}
          <span>{lang || "text"}</span>
        </span>
        <span className="grow" />
        <button
          type="button"
          className="snippet-icon-btn"
          aria-pressed={wrap}
          aria-label={wrap ? "Unwrap" : "Wrap"}
          title={wrap ? "Disable line wrap" : "Wrap lines"}
          onClick={() => setWrap(!wrap)}
        >
          <WrapText size={13} />
        </button>
        <CopyText label="Copy code" text={code} />
      </div>
      <pre className={wrap ? "md-wrap" : undefined}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const heading = /^ {0,3}(#{1,6})\s+(.+)$/;
const bullet = /^(\s*)(?:[-+*]|(\d{1,9})[.)])\s+(.+)$/;
const quote = /^ {0,3}> ?/;
const rule = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((v) => v.trim());
function isTable(lines: string[], i: number) {
  return (
    lines[i].includes("|") &&
    lines[i + 1]?.includes("|") &&
    cells(lines[i + 1]).every((v) => /^:?-{3,}:?$/.test(v))
  );
}

export function FormattedDraft({ text, onClickRef }: DraftProps) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const nodes: ReactNode[] = [];
  const format = (line: string) => inline(line, onClickRef);
  for (let i = 0; i < lines.length;) {
    const key = i;
    const line = lines[i++];
    if (!line.trim()) continue;
    const marker = line.match(fence);
    const title = line.match(heading);
    const first = line.match(bullet);
    if (marker) {
      const start = i;
      // An incomplete fence is code too, including while a run is streaming.
      while (i < lines.length) {
        const close = lines[i].match(fence);
        if (close && close[1].startsWith(marker[1]) && !close[2].trim()) break;
        i++;
      }
      nodes.push(
        <Snippet
          key={key}
          lang={marker[2].trim()}
          code={lines.slice(start, i).join("\n")}
        />,
      );
      i++;
    } else if (title) {
      const Tag = `h${title[1].length}` as
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      nodes.push(<Tag key={key}>{format(title[2])}</Tag>);
    } else if (rule.test(line)) {
      nodes.push(<hr key={key} />);
    } else if (quote.test(line)) {
      while (i < lines.length && quote.test(lines[i])) i++;
      nodes.push(
        <blockquote key={key}>
          {format(
            lines
              .slice(key, i)
              .map((l) => l.replace(quote, ""))
              .join("\n"),
          )}
        </blockquote>,
      );
    } else if (first) {
      const List = first[2] ? "ol" : "ul";
      const items: ReactNode[] = [];
      let item: RegExpMatchArray | null = first;
      while (item && !!item[2] === !!first[2]) {
        const task = item[3].match(/^\[([ xX])\] (.*)/);
        items.push(
          <li
            key={i}
            style={{
              marginInlineStart: `${Math.min(item[1].length, 8) * 0.5}em`,
            }}
          >
            {task ? (
              <>
                {task[1] === " " ? "☐ " : "☑ "}
                {format(task[2])}
              </>
            ) : (
              format(item[3])
            )}
          </li>,
        );
        item = lines[i]?.match(bullet);
        if (item && !!item[2] === !!first[2]) i++;
      }
      nodes.push(
        <List key={key} start={first[2] ? Number(first[2]) : undefined}>
          {items}
        </List>,
      );
    } else if (isTable(lines, key)) {
      i++; // delimiter row
      const rows = [];
      while (i < lines.length && lines[i].includes("|"))
        rows.push(cells(lines[i++]));
      nodes.push(
        <div className="md-table" key={key}>
          <table>
            <thead>
              <tr>
                {cells(line).map((v, j) => (
                  <th key={j}>{format(v)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, j) => (
                <tr key={j}>
                  {row.map((v, k) => (
                    <td key={k}>{format(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else {
      while (
        i < lines.length &&
        lines[i].trim() &&
        !fence.test(lines[i]) &&
        !heading.test(lines[i]) &&
        !quote.test(lines[i]) &&
        !rule.test(lines[i]) &&
        !bullet.test(lines[i]) &&
        !isTable(lines, i)
      )
        i++;
      nodes.push(<p key={key}>{format(lines.slice(key, i).join("\n"))}</p>);
    }
  }
  return <div className="answer drost-md">{nodes}</div>;
}
