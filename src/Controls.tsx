import {
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  X,
  Check,
  Copy,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  Info,
  Lightbulb,
  AlertTriangle,
  OctagonAlert,
  MessageSquareWarning,
  WrapText,
  type LucideIcon,
} from "lucide-react";
import type { EvidenceSnapshot } from "./api";
import {
  FileLinkContext,
  hasExplicitFileLinkShape,
  headingSlug,
  isFileChipLabel,
  type FileChipKind,
  type FileLinkContextValue,
} from "./FileLinkContext";
import {
  highlightCodeBlock,
  LanguageBadgeIcon,
  parseFenceInfo,
  resolveIconTokenForPath,
  type IconTokenId,
} from "./syntax";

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

type DraftProps = {
  text: string;
  streaming?: boolean;
  onClickRef?: (ref: string) => void;
};

const FILE_POS_SUFFIX_RE =
  /(?::\d+(?::\d+|-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/i;
const WEB_HOST_TLD_RE =
  /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|ai|dev|app|co|edu|gov|mil|cloud|gg|me|xyz)$/i;
const VERSION_LIKE_RE = /^(?:v?\d+(?:\.\d+)+.*|.*\d\.\d[^/\\]*)$/i;
const FILE_CHIP_RE =
  /^(?:(?:\.{1,2}|~)?\/|(?:[\w.@-]+\/)+)?([\w.+-]+\.(?:tsx|ts|jsx|js|mjs|cjs|md|mdx|markdown|json|css|scss|html|rs|toml|ya?ml|py|sh|zsh|go|sql|sqlite|txt|conf|lock|c|cc|cpp|h|hpp|swift|kt|java)|Dockerfile|Containerfile|Makefile|Justfile|CMakeLists\.txt|LICENSE|README|CHANGELOG)$/i;

export function classifyFileChip(
  raw: string,
  fromLink = false,
): FileChipKind | null {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 160 ||
    trimmed.includes(" ") ||
    trimmed.includes("://") ||
    trimmed.startsWith("-") ||
    trimmed.toLowerCase().endsWith(".git")
  ) {
    return null;
  }
  const isFolderLink = fromLink && trimmed.length > 1 && trimmed.endsWith("/");
  const cleanPath = trimmed
    .replace(/^file:\/\//i, "")
    .replace(/^sandbox:/i, "")
    .replace(/[?#].*$/, (s) => (FILE_POS_SUFFIX_RE.test(s) ? "" : s))
    .replace(FILE_POS_SUFFIX_RE, "");
  if (!cleanPath) return null;
  if (cleanPath.endsWith("/")) {
    return isFolderLink ? "file" : null;
  }
  if (!cleanPath.includes("/")) {
    if (WEB_HOST_TLD_RE.test(cleanPath) || VERSION_LIKE_RE.test(cleanPath)) {
      return null;
    }
  }
  const m = cleanPath.match(FILE_CHIP_RE);
  if (!m) return fromLink && cleanPath.includes("/") ? "file" : null;
  const base = m[1].toLowerCase();
  if (base === "agents.md" || base === "claude.md") return "agent";
  const ext = base.includes(".") ? base.split(".").pop() || "" : base;
  if (ext === "ts" || ext === "tsx") return "ts";
  if (ext === "js" || ext === "jsx" || ext === "mjs" || ext === "cjs")
    return "js";
  if (ext === "md" || ext === "mdx" || ext === "markdown") return "md";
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

export function FileChipIcon({
  kind,
  pathHint,
}: {
  kind: FileChipKind;
  pathHint?: string;
}) {
  const specific: IconTokenId | null = pathHint
    ? resolveIconTokenForPath(pathHint)
    : null;
  if (specific && specific !== "markdown" && specific !== "agent") {
    return <LanguageBadgeIcon token={specific} />;
  }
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
    return <LanguageBadgeIcon token={kind} />;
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

function triggerFileOpen(
  e: ReactMouseEvent<HTMLElement>,
  fileCtx: FileLinkContextValue,
  target: string,
) {
  e.preventDefault();
  e.stopPropagation();
  fileCtx.openFileLink(target, {
    baseDir: fileCtx.baseDir,
    openInEditor: e.metaKey || e.ctrlKey,
    preferPanel: e.shiftKey,
  });
}

function renderCodeToken(
  code: string,
  key: string | number,
  fileCtx: FileLinkContextValue | null,
): ReactNode {
  const fileKind = classifyFileChip(code, false);
  if (!fileKind) {
    return (
      <code key={key} data-inline-code="">
        {code}
      </code>
    );
  }
  const isChip = hasExplicitFileLinkShape(code);
  if (!isChip) {
    if (fileCtx?.enabled) {
      return (
        <code
          key={key}
          role="button"
          tabIndex={0}
          data-inline-code=""
          className="md-code-file is-clickable"
          data-file-target={code}
          title={`Open ${code}`}
          onClick={(e) => triggerFileOpen(e, fileCtx, code)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileCtx.openFileLink(code, { baseDir: fileCtx.baseDir });
            }
          }}
        >
          {code}
        </code>
      );
    }
    return (
      <code key={key} data-inline-code="">
        {code}
      </code>
    );
  }
  if (fileCtx?.enabled) {
    return (
      <button
        key={key}
        type="button"
        className="md-file-chip is-clickable"
        data-file-kind={fileKind}
        data-file-target={code}
        title={`Open ${code}`}
        onClick={(e) => triggerFileOpen(e, fileCtx, code)}
      >
        <FileChipIcon kind={fileKind} pathHint={code} />
        <span className="md-file-chip-label">{code}</span>
      </button>
    );
  }
  return (
    <code key={key} className="md-file-chip" data-file-kind={fileKind}>
      <FileChipIcon kind={fileKind} pathHint={code} />
      {code}
    </code>
  );
}

// Tokenize inline backtick code spans first so asterisks, underscores, pipes,
// or brackets inside `code` never corrupt surrounding **bold** / *italic* / links.
function tokenizeCodeSpans(
  raw: string,
  streaming: boolean,
): { masked: string; codes: string[] } {
  const safeInput = raw.replaceAll("\uE000", "\uFFFD");
  const codes: string[] = [];
  let masked = "";
  let i = 0;
  while (i < safeInput.length) {
    if (safeInput[i] === "\\" && i + 1 < safeInput.length) {
      masked += safeInput.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (safeInput[i] === "`") {
      let ticks = 1;
      while (safeInput[i + ticks] === "`") ticks++;
      const delim = "`".repeat(ticks);
      let searchFrom = i + ticks;
      let closeAt = -1;
      while (searchFrom < safeInput.length) {
        const nl = safeInput.indexOf("\n", searchFrom);
        const found = safeInput.indexOf(delim, searchFrom);
        if (found < 0 || (nl >= 0 && found > nl)) break;
        const beforeOk = safeInput[found - 1] !== "`";
        const afterOk = safeInput[found + ticks] !== "`";
        if (beforeOk && afterOk) {
          closeAt = found;
          break;
        }
        searchFrom = found + 1;
      }
      if (closeAt >= 0) {
        let content = safeInput.slice(i + ticks, closeAt);
        if (
          content.length >= 2 &&
          content.startsWith(" ") &&
          content.endsWith(" ") &&
          content.trim().length > 0
        ) {
          content = content.slice(1, -1);
        }
        const id = codes.push(content) - 1;
        masked += `\uE000${id}\uE001`;
        i = closeAt + ticks;
        continue;
      }
      // During live streaming, stabilize an unclosed trailing code span on the last line
      if (
        streaming &&
        !safeInput.slice(i + ticks).includes("\n") &&
        safeInput.slice(i + ticks).trim().length > 0
      ) {
        const id = codes.push(safeInput.slice(i + ticks)) - 1;
        masked += `\uE000${id}\uE001`;
        break;
      }
      masked += delim;
      i += ticks;
      continue;
    }
    masked += safeInput[i];
    i++;
  }
  return { masked, codes };
}

function restorePlainSegments(
  segment: string,
  codes: string[],
  keyPrefix: string,
  fileCtx: FileLinkContextValue | null,
): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\uE000(\d+)\uE001|\\([\\`*{}\[\]()#+\-.!_~|>])/g;
  let last = 0;
  for (const m of segment.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(segment.slice(last, idx));
    if (m[1] !== undefined) {
      const codeIdx = Number(m[1]);
      out.push(
        renderCodeToken(codes[codeIdx] ?? "", `${keyPrefix}-c${idx}`, fileCtx),
      );
    } else if (m[2] !== undefined) {
      out.push(m[2]);
    }
    last = idx + m[0].length;
  }
  if (last < segment.length) out.push(segment.slice(last));
  return out;
}

// Only emit React text and known elements. External URLs stay inert: no browser navigation,
// remote requests, HTML, or styles controlled by model output. Workspace file references open
// strictly through verified host IPC when clicked by the user.
function parseInlineMasked(
  masked: string,
  codes: string[],
  onClickRef: DraftProps["onClickRef"],
  fileCtx: FileLinkContextValue | null,
  depth = 0,
  keyPrefix = "i",
): ReactNode {
  if (depth > 4) return restorePlainSegments(masked, codes, keyPrefix, fileCtx);
  const nodes: ReactNode[] = [];
  const token =
    /\[(E\d+#(?:file-\d+|\d{1,4}))\]|!?\[([^\[\]\n]{1,256})\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)|\*\*([^\n]+?)\*\*|(?<!\w)__([^\n]+?)__(?!\w)|~~([^~\n]+?)~~|(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)|(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)/g;
  let end = 0;
  for (const match of masked.matchAll(token)) {
    const [
      raw,
      ref,
      linkLabel,
      linkTarget,
      bold,
      strong,
      strike,
      em,
      italics,
    ] = match;
    const key = match.index ?? 0;
    if (key > end) {
      nodes.push(
        ...restorePlainSegments(
          masked.slice(end, key),
          codes,
          `${keyPrefix}-t${end}`,
          fileCtx,
        ),
      );
    }
    const k = `${keyPrefix}-${key}`;
    if (ref) {
      nodes.push(
        onClickRef ? (
          <button
            key={k}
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
    } else if (linkLabel !== undefined && linkTarget !== undefined) {
      const cleanLabel = linkLabel.replace(/\uE000(\d+)\uE001/g, (_, n) => {
        return codes[Number(n)] ?? "";
      });
      if (/^https?:\/\//i.test(linkTarget)) {
        nodes.push(
          <span key={k} className="md-doc-link md-ext-link" title={linkTarget}>
            {parseInlineMasked(
              linkLabel,
              codes,
              onClickRef,
              fileCtx,
              depth + 1,
              k,
            )}
          </span>,
        );
      } else if (linkTarget.startsWith("#") && linkTarget.length > 1) {
        const slug = linkTarget.slice(1);
        nodes.push(
          fileCtx?.onFragmentClick ? (
            <button
              key={k}
              type="button"
              className="md-doc-link"
              onClick={() => fileCtx.onFragmentClick?.(slug)}
            >
              {parseInlineMasked(
                linkLabel,
                codes,
                onClickRef,
                fileCtx,
                depth + 1,
                k,
              )}
            </button>
          ) : (
            <span key={k} className="md-doc-link">
              {parseInlineMasked(
                linkLabel,
                codes,
                onClickRef,
                fileCtx,
                depth + 1,
                k,
              )}
            </span>
          ),
        );
      } else if (
        /^[a-z][a-z0-9+.-]*:/i.test(linkTarget) &&
        !/^(?:file|sandbox):/i.test(linkTarget)
      ) {
        // Keep unknown/unsafe URI schemes strictly inert text
        nodes.push(...restorePlainSegments(raw, codes, k, fileCtx));
      } else {
        const fileKind =
          classifyFileChip(linkTarget, true) ||
          classifyFileChip(cleanLabel, true);
        const renderAsChip =
          fileKind !== null && isFileChipLabel(cleanLabel, linkTarget);
        if (renderAsChip && fileKind) {
          const hint = linkTarget || cleanLabel;
          nodes.push(
            fileCtx?.enabled ? (
              <button
                key={k}
                type="button"
                className="md-file-chip is-clickable"
                data-file-kind={fileKind}
                data-file-target={linkTarget}
                title={`Open ${linkTarget}`}
                onClick={(e) => triggerFileOpen(e, fileCtx, linkTarget)}
              >
                <FileChipIcon kind={fileKind} pathHint={hint} />
                <span className="md-file-chip-label">{cleanLabel}</span>
              </button>
            ) : (
              <span key={k} className="md-file-chip" data-file-kind={fileKind}>
                <FileChipIcon kind={fileKind} pathHint={hint} />
                {cleanLabel}
              </span>
            ),
          );
        } else if (fileCtx?.enabled) {
          nodes.push(
            <button
              key={k}
              type="button"
              className="md-doc-link is-clickable"
              data-file-target={linkTarget}
              title={`Open ${linkTarget}`}
              onClick={(e) => triggerFileOpen(e, fileCtx, linkTarget)}
            >
              {parseInlineMasked(
                linkLabel,
                codes,
                onClickRef,
                fileCtx,
                depth + 1,
                k,
              )}
            </button>,
          );
        } else if (fileKind) {
          nodes.push(
            <span key={k} className="md-file-chip" data-file-kind={fileKind}>
              <FileChipIcon
                kind={fileKind}
                pathHint={linkTarget || cleanLabel}
              />
              {cleanLabel}
            </span>,
          );
        } else {
          nodes.push(<code key={k}>{cleanLabel}</code>);
        }
      }
    } else {
      const Tag = bold || strong ? "strong" : strike ? "del" : "em";
      const inner = bold || strong || strike || em || italics || "";
      nodes.push(
        <Tag key={k}>
          {parseInlineMasked(inner, codes, onClickRef, fileCtx, depth + 1, k)}
        </Tag>,
      );
    }
    end = key + raw.length;
  }
  if (end < masked.length) {
    nodes.push(
      ...restorePlainSegments(
        masked.slice(end),
        codes,
        `${keyPrefix}-e${end}`,
        fileCtx,
      ),
    );
  }
  return nodes.length === 1 ? nodes[0] : nodes;
}

function inline(
  text: string,
  onClickRef: DraftProps["onClickRef"],
  fileCtx: FileLinkContextValue | null,
  streaming = false,
): ReactNode {
  if (!text) return text;
  let normalized = text;
  if (streaming) {
    // Stabilize an unclosed trailing **bold phrase on the final streaming line
    const lastLineStart = normalized.lastIndexOf("\n") + 1;
    const tailLine = normalized.slice(lastLineStart);
    const doubleStars = (tailLine.match(/\*\*/g) || []).length;
    if (doubleStars % 2 === 1 && !tailLine.endsWith("**")) {
      normalized += "**";
    }
  }
  const { masked, codes } = tokenizeCodeSpans(normalized, streaming);
  return parseInlineMasked(masked, codes, onClickRef, fileCtx, 0, "m");
}

function Snippet({
  lang,
  code,
  streaming = false,
}: {
  lang: string;
  code: string;
  streaming?: boolean;
}) {
  const [wrap, setWrap] = useState(true);
  const [previewMd, setPreviewMd] = useState(false);
  const meta = parseFenceInfo(lang);
  const canPreviewMd = !streaming && meta.grammar === "markdown";
  const showRenderedMd = canPreviewMd && previewMd;

  return (
    <div
      className="snippet"
      data-language={meta.displayLanguage}
      data-wrap={wrap ? "true" : "false"}
    >
      <div className="split snippet-head" data-thread-find-ignore="">
        {meta.fenceTitle ? (
          <span className="snippet-lang truncate" title={meta.fenceTitle}>
            {meta.iconToken && (
              <LanguageBadgeIcon
                token={meta.iconToken}
                className="snippet-badge-icon"
              />
            )}
            <span className="truncate">{meta.fenceTitle}</span>
          </span>
        ) : meta.iconToken ? (
          <span
            className="snippet-lang snippet-lang-icon-only"
            title={meta.displayLanguage}
            aria-label={`Language: ${meta.displayLanguage}`}
          >
            <LanguageBadgeIcon
              token={meta.iconToken}
              className="snippet-badge-icon"
            />
          </span>
        ) : (
          <span className="snippet-lang truncate">
            <span>{meta.displayLanguage}</span>
          </span>
        )}
        <span className="grow" />
        <span className="snippet-actions" role="toolbar" aria-label="Code block actions">
          {canPreviewMd && (
            <button
              type="button"
              className="snippet-icon-btn"
              aria-pressed={showRenderedMd}
              aria-label={
                showRenderedMd ? "Show markdown source" : "Show rendered markdown"
              }
              title={
                showRenderedMd ? "Show markdown source" : "Show rendered markdown"
              }
              onClick={() => setPreviewMd((v) => !v)}
            >
              {showRenderedMd ? <Code2 size={12.5} /> : <Eye size={12.5} />}
            </button>
          )}
          {!showRenderedMd && (
            <button
              type="button"
              className="snippet-icon-btn"
              aria-pressed={wrap}
              aria-label={wrap ? "Disable line wrap" : "Wrap lines"}
              title={wrap ? "Disable line wrap" : "Wrap lines"}
              onClick={() => setWrap(!wrap)}
            >
              <WrapText size={12.5} />
            </button>
          )}
          <CopyText label="Copy code" text={code} />
        </span>
      </div>
      {showRenderedMd ? (
        <div className="snippet-md-preview">
          <FormattedDraft text={code} />
        </div>
      ) : (
        <pre className={wrap ? "md-wrap" : undefined}>
          <code className="drost-syntax">
            {highlightCodeBlock(code, meta.grammar)}
          </code>
        </pre>
      )}
    </div>
  );
}

function serializeMarkdownTable(
  headers: string[],
  alignments: TableAlign[],
  rows: string[][],
): string {
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n+/g, " ").trim();
  const headLine = `| ${headers.map(esc).join(" | ")} |`;
  const sepLine = `| ${headers
    .map((_, idx) => {
      const a = alignments[idx];
      if (a === "center") return ":---:";
      if (a === "right") return "---:";
      if (a === "left") return ":---";
      return "---";
    })
    .join(" | ")} |`;
  const bodyLines = rows.map(
    (r) => `| ${headers.map((_, idx) => esc(r[idx] ?? "")).join(" | ")} |`,
  );
  return [headLine, sepLine, ...bodyLines].join("\n");
}

function MarkdownTableBlock({
  headers,
  alignments,
  rows,
  children,
}: {
  headers: string[];
  alignments: TableAlign[];
  rows: string[][];
  children: ReactNode;
}) {
  const mdText = serializeMarkdownTable(headers, alignments, rows);
  return (
    <div className="md-table-container">
      <div className="md-table">
        <table>{children}</table>
      </div>
      <div className="md-table-actions" data-thread-find-ignore="">
        <CopyText label="Copy table" text={mdText} />
      </div>
    </div>
  );
}

function MarkdownDetailsBlock({
  defaultOpen = false,
  summary,
  children,
}: {
  defaultOpen?: boolean;
  summary: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="md-details" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="md-details-summary"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight
          size={15}
          className={`md-details-chevron ${open ? "rotated" : ""}`}
        />
        <span>{summary}</span>
      </button>
      {open && <div className="md-details-body">{children}</div>}
    </div>
  );
}

const fenceRe = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const headingRe = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/;
const listItemRe = /^(\s*)([-+*]|(\d{1,9})[.)])\s+(.*)$/;
const quoteRe = /^ {0,3}> ?(.*)$/;
const ruleRe = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})\s*$/;
const detailsOpenRe = /^ {0,3}<details(\s+open)?\s*>\s*(.*)$/i;
const detailsCloseRe = /^ {0,3}<\/details>\s*$/i;
const alertHeadRe = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i;

const ALERT_META: Record<
  string,
  { label: string; Icon: LucideIcon }
> = {
  note: { label: "Note", Icon: Info },
  tip: { label: "Tip", Icon: Lightbulb },
  important: { label: "Important", Icon: MessageSquareWarning },
  warning: { label: "Warning", Icon: AlertTriangle },
  caution: { label: "Caution", Icon: OctagonAlert },
};

function leadingColumns(line: string): number {
  let cols = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === " ") cols += 1;
    else if (line[i] === "\t") cols += 4 - (cols % 4);
    else break;
  }
  return cols;
}

function stripIndentColumns(line: string, targetCols: number): string {
  let cols = 0;
  let i = 0;
  while (i < line.length && cols < targetCols) {
    if (line[i] === " ") {
      cols += 1;
      i++;
    } else if (line[i] === "\t") {
      cols += 4 - (cols % 4);
      i++;
    } else {
      break;
    }
  }
  return line.slice(i);
}

// Split GFM table cells while respecting escaped `\|` and inline `` `a | b` `` spans.
function splitTableCells(row: string): string[] {
  const trimmed = row.trim().replace(/^\||\|$/g, "");
  const out: string[] = [];
  let cur = "";
  let ticks = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length) {
      if (trimmed[i + 1] === "|") {
        cur += "|";
      } else {
        cur += ch + trimmed[i + 1];
      }
      i++;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (trimmed[i + run] === "`") run++;
      if (ticks === 0) ticks = run;
      else if (ticks === run) ticks = 0;
      cur += "`".repeat(run);
      i += run - 1;
      continue;
    }
    if (ch === "|" && ticks === 0) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

type TableAlign = "left" | "center" | "right" | undefined;

function parseTableAlignments(delimRow: string): TableAlign[] | null {
  if (!delimRow.includes("|")) return null;
  const cols = splitTableCells(delimRow);
  if (!cols.length || !cols.every((v) => /^:?-{3,}:?$/.test(v))) return null;
  return cols.map((v) => {
    const left = v.startsWith(":");
    const right = v.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return undefined;
  });
}

function isTableAt(lines: string[], i: number): boolean {
  return (
    Boolean(lines[i]?.includes("|")) &&
    lines[i + 1] !== undefined &&
    parseTableAlignments(lines[i + 1]) !== null
  );
}

function startsStandaloneBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  if (!line || !line.trim()) return false;
  return (
    fenceRe.test(line) ||
    headingRe.test(line) ||
    ruleRe.test(line) ||
    quoteRe.test(line) ||
    detailsOpenRe.test(line) ||
    isTableAt(lines, i)
  );
}

function parseBlocks(
  lines: string[],
  onClickRef: DraftProps["onClickRef"],
  fileCtx: FileLinkContextValue | null,
  streaming: boolean,
  depth = 0,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const format = (str: string, isTail: boolean) =>
    inline(str, onClickRef, fileCtx, streaming && isTail);

  for (let i = 0; i < lines.length; ) {
    const key = i;
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const marker = line.match(fenceRe);
    const title = line.match(headingRe);
    const firstItem = line.match(listItemRe);

    if (marker) {
      i++;
      const start = i;
      const fenceChar = marker[1][0];
      const fenceLen = marker[1].length;
      let closedFence = false;
      while (i < lines.length) {
        const close = lines[i].match(fenceRe);
        if (
          close &&
          close[1][0] === fenceChar &&
          close[1].length >= fenceLen &&
          !close[2].trim()
        ) {
          closedFence = true;
          break;
        }
        i++;
      }
      nodes.push(
        <Snippet
          key={key}
          lang={marker[2].trim()}
          code={lines.slice(start, i).join("\n")}
          streaming={streaming && !closedFence}
        />,
      );
      if (i < lines.length) i++;
    } else if (detailsOpenRe.test(line) && depth < 6) {
      const dm = line.match(detailsOpenRe)!;
      const defaultOpen = Boolean(dm[1]);
      const innerLines: string[] = [];
      if (dm[2]?.trim()) innerLines.push(dm[2].trim());
      i++;
      let depthDetails = 1;
      while (i < lines.length) {
        if (detailsOpenRe.test(lines[i])) depthDetails++;
        else if (detailsCloseRe.test(lines[i])) {
          depthDetails--;
          if (depthDetails === 0) {
            i++;
            break;
          }
        }
        innerLines.push(lines[i]);
        i++;
      }
      let summaryText = "Details";
      const bodyLines: string[] = [];
      let consumedSummary = false;
      for (const il of innerLines) {
        if (!consumedSummary) {
          const sm = il.match(/^\s*<summary>\s*(.*?)\s*<\/summary>\s*$/i);
          if (sm) {
            summaryText = sm[1] || "Details";
            consumedSummary = true;
            continue;
          }
        }
        bodyLines.push(il);
      }
      nodes.push(
        <MarkdownDetailsBlock
          key={key}
          defaultOpen={defaultOpen}
          summary={format(summaryText, false)}
        >
          {parseBlocks(
            bodyLines,
            onClickRef,
            fileCtx,
            streaming && i >= lines.length,
            depth + 1,
          )}
        </MarkdownDetailsBlock>,
      );
    } else if (title) {
      i++;
      const Tag = `h${title[1].length}` as
        | "h1"
        | "h2"
        | "h3"
        | "h4"
        | "h5"
        | "h6";
      const slug = headingSlug(title[2]);
      nodes.push(
        <Tag key={key} data-heading-slug={slug || undefined}>
          {format(title[2], i >= lines.length)}
        </Tag>,
      );
    } else if (ruleRe.test(line)) {
      i++;
      nodes.push(<hr key={key} />);
    } else if (quoteRe.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && quoteRe.test(lines[i])) {
        quoteLines.push(lines[i].replace(quoteRe, "$1"));
        i++;
      }
      const alertMatch = quoteLines[0]?.match(alertHeadRe);
      if (alertMatch && depth < 6) {
        const kind = alertMatch[1].toLowerCase();
        const meta = ALERT_META[kind];
        const restFirst = alertMatch[2]?.trim() || "";
        const bodyLines = restFirst
          ? [restFirst, ...quoteLines.slice(1)]
          : quoteLines.slice(1);
        const AlertIcon = meta?.Icon || Info;
        nodes.push(
          <blockquote
            key={key}
            className="md-alert"
            data-alert={kind}
          >
            <div className="md-alert-title">
              <AlertIcon size={14} aria-hidden="true" />
              <span>{meta?.label || alertMatch[1]}</span>
            </div>
            {bodyLines.some((l) => l.trim())
              ? parseBlocks(
                  bodyLines,
                  onClickRef,
                  fileCtx,
                  streaming && i >= lines.length,
                  depth + 1,
                )
              : null}
          </blockquote>,
        );
      } else if (depth < 6) {
        nodes.push(
          <blockquote key={key}>
            {parseBlocks(
              quoteLines,
              onClickRef,
              fileCtx,
              streaming && i >= lines.length,
              depth + 1,
            )}
          </blockquote>,
        );
      } else {
        nodes.push(
          <blockquote key={key}>
            {format(quoteLines.join("\n"), i >= lines.length)}
          </blockquote>,
        );
      }
    } else if (firstItem) {
      const baseIndent = leadingColumns(firstItem[1]);
      const isOrdered = Boolean(firstItem[3]);
      const startNum = isOrdered ? Number(firstItem[3]) || 1 : 1;
      const parsedItems: {
        key: number;
        num?: number;
        lines: string[];
        loose: boolean;
      }[] = [];

      while (i < lines.length) {
        const cur = lines[i];
        const m = cur.match(listItemRe);
        if (!m) break;
        const itemIndent = leadingColumns(m[1]);
        const itemOrdered = Boolean(m[3]);
        if (itemIndent > baseIndent + 1 || itemOrdered !== isOrdered) break;

        const itemKey = i;
        const itemNum = itemOrdered ? Number(m[3]) : undefined;
        const contentCol = leadingColumns(m[1]) + m[2].length + 1;
        const itemLines: string[] = [m[4]];
        let itemHasBlankBetweenBlocks = false;
        let pendingBlanks = 0;
        i++;

        while (i < lines.length) {
          const nextLine = lines[i];
          if (!nextLine.trim()) {
            pendingBlanks++;
            i++;
            continue;
          }
          const nextCols = leadingColumns(nextLine);
          // Continuation block or nested sublist indented under this list item
          if (nextCols >= Math.max(baseIndent + 2, contentCol - 1)) {
            if (pendingBlanks > 0) {
              itemLines.push("");
              itemHasBlankBetweenBlocks = true;
              pendingBlanks = 0;
            }
            itemLines.push(
              stripIndentColumns(
                nextLine,
                Math.min(nextCols, contentCol),
              ),
            );
            i++;
            continue;
          }
          // Unindented lazy continuation line (only when no blank line intervened and not a new block/item)
          if (
            pendingBlanks === 0 &&
            nextCols >= baseIndent &&
            !listItemRe.test(nextLine) &&
            !startsStandaloneBlock(lines, i)
          ) {
            itemLines.push(nextLine.trimStart());
            i++;
            continue;
          }
          break;
        }

        // If blank lines intervened before the next line, check whether the list continues loosely
        let listContinuesAfterBlank = false;
        if (pendingBlanks > 0 && i < lines.length) {
          const peek = lines[i].match(listItemRe);
          if (
            peek &&
            leadingColumns(peek[1]) <= baseIndent + 1 &&
            Boolean(peek[3]) === isOrdered
          ) {
            listContinuesAfterBlank = true;
          }
        }

        parsedItems.push({
          key: itemKey,
          num: itemNum,
          lines: itemLines,
          loose: itemHasBlankBetweenBlocks,
        });

        if (pendingBlanks > 0 && !listContinuesAfterBlank) {
          break;
        }
      }

      let maxNumber = startNum;
      let runningNum = startNum;
      for (const it of parsedItems) {
        if (it.num !== undefined && Number.isFinite(it.num)) runningNum = it.num;
        maxNumber = Math.max(maxNumber, runningNum);
        runningNum++;
      }
      const digits = String(maxNumber).length;
      const listStyle =
        isOrdered && digits >= 2
          ? ({ "--list-gutter": `${digits + 2}ch` } as CSSProperties)
          : undefined;

      const ListTag = isOrdered ? "ol" : "ul";
      nodes.push(
        <ListTag
          key={key}
          start={isOrdered && startNum !== 1 ? startNum : undefined}
          style={listStyle}
        >
          {parsedItems.map((it, idx) => {
            const isLastItem = idx === parsedItems.length - 1 && i >= lines.length;
            const taskMatch = !isOrdered
              ? it.lines[0]?.match(/^\[([ xX])\]\s+(.*)$/)
              : null;
            const effectiveLines = taskMatch
              ? [taskMatch[2], ...it.lines.slice(1)]
              : it.lines;
            const hasNestedBlocks =
              depth < 6 &&
              (it.loose ||
                effectiveLines.slice(1).some(
                  (l, subIdx) =>
                    listItemRe.test(l) ||
                    startsStandaloneBlock(effectiveLines, subIdx + 1),
                ));

            return (
              <li
                key={it.key}
                className={taskMatch ? "task-list-item" : undefined}
              >
                {taskMatch && (
                  <input
                    type="checkbox"
                    checked={taskMatch[1].toLowerCase() === "x"}
                    readOnly
                    tabIndex={-1}
                    aria-label={
                      taskMatch[1].toLowerCase() === "x"
                        ? "Completed task"
                        : "Incomplete task"
                    }
                  />
                )}
                {hasNestedBlocks
                  ? parseBlocks(
                      effectiveLines,
                      onClickRef,
                      fileCtx,
                      streaming && isLastItem,
                      depth + 1,
                    )
                  : format(effectiveLines.join("\n"), isLastItem)}
              </li>
            );
          })}
        </ListTag>,
      );
    } else if (isTableAt(lines, key)) {
      const headers = splitTableCells(line);
      const alignments = parseTableAlignments(lines[key + 1]) || [];
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableCells(lines[i++]));
      }
      nodes.push(
        <MarkdownTableBlock
          key={key}
          headers={headers}
          alignments={alignments}
          rows={rows}
        >
          <thead>
            <tr>
              {headers.map((v, j) => (
                <th
                  key={j}
                  style={
                    alignments[j] ? { textAlign: alignments[j] } : undefined
                  }
                >
                  {format(v, false)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, j) => (
              <tr key={j}>
                {headers.map((_, k) => (
                  <td
                    key={k}
                    style={
                      alignments[k] ? { textAlign: alignments[k] } : undefined
                    }
                  >
                    {format(
                      row[k] ?? "",
                      i >= lines.length &&
                        j === rows.length - 1 &&
                        k === headers.length - 1,
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </MarkdownTableBlock>,
      );
    } else {
      i++;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !startsStandaloneBlock(lines, i) &&
        !listItemRe.test(lines[i])
      ) {
        i++;
      }
      nodes.push(
        <p key={key}>
          {format(lines.slice(key, i).join("\n"), i >= lines.length)}
        </p>,
      );
    }
  }
  return nodes;
}

function selectInlineCodeOnDoubleClick(e: ReactMouseEvent<HTMLElement>) {
  const code = (e.target as Element | null)?.closest?.("code[data-inline-code]");
  if (code) {
    e.currentTarget.ownerDocument.getSelection()?.selectAllChildren(code);
  }
}

export function FormattedDraft({
  text,
  streaming = false,
  onClickRef,
}: DraftProps) {
  const fileCtx = useContext(FileLinkContext);
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return (
    <div
      className="answer drost-md"
      onDoubleClick={selectInlineCodeOnDoubleClick}
    >
      {parseBlocks(lines, onClickRef, fileCtx, streaming, 0)}
    </div>
  );
}
