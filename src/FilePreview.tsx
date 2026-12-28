import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Folder,
  FolderOpen,
  FolderTree,
  LoaderCircle,
  Maximize2,
  PanelRight,
  Quote,
  RefreshCw,
  Server,
  WrapText,
  X,
} from "lucide-react";
import { describeError, studio, type CaseDetail } from "./api";
import { classifyFileChip, FileChipIcon, FormattedDraft } from "./Controls";
import {
  dirnameOfRelPath,
  FileLinkContext,
  type FileLinkOpenOptions,
} from "./FileLinkContext";
import "./file-preview.css";

export type ResolvedFilePayload =
  | {
      kind: "file";
      relPath: string;
      fullPath: string;
      rootPath: string;
      projectName: string;
      name: string;
      lines: string[];
      size: number;
      isMarkdown: boolean;
      isRemote: boolean;
      isArtifact?: boolean;
      machineLabel: string;
      line?: number;
      column?: number;
      endLine?: number;
      anchor?: string;
    }
  | {
      kind: "directory";
      relPath: string;
      fullPath: string;
      rootPath: string;
      projectName: string;
      name: string;
      isRemote: boolean;
      machineLabel: string;
    };

export type LocalEditorOption = {
  id: string;
  label: string;
  kind: "editor" | "finder";
};

type DirEntry = {
  name: string;
  path: string;
  folder: boolean;
};

type DirListing = {
  entries: DirEntry[];
  limited: boolean;
};

export type FileOpenRequest = {
  target: string;
  baseDir?: string;
  requestId: number;
  preferRaw?: boolean;
};

export type DockedFileTab = {
  id: string;
  target: string;
  baseDir?: string;
  label: string;
  requestId: number;
  preferRaw?: boolean;
};

const PREFERRED_EDITOR_KEY = "drost.preferredEditor.v1";
const RENDER_MD_DIALOG_KEY = "drost.renderMarkdownDialog.v1";
const RENDER_MD_PANEL_KEY = "drost.renderMarkdownPanel.v1";
const WORD_WRAP_KEY = "drost.filePreviewWrap.v1";

function readBoolStorage(key: string, fallback: boolean): boolean {
  const raw = localStorage.getItem(key);
  if (raw === "true") return true;
  if (raw === "false") return false;
  return fallback;
}

async function writeClipboardText(
  value: string,
  container?: HTMLElement | null,
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const field = document.createElement("textarea");
    field.value = value;
    field.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    const host = container?.closest("dialog") || document.body;
    host.append(field);
    try {
      field.select();
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      field.remove();
    }
  }
}

function isScopedSelectAll(e: ReactKeyboardEvent<HTMLElement>): boolean {
  if (e.defaultPrevented || e.nativeEvent.isComposing) return false;
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform);
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== "a") {
    return false;
  }
  const target = e.target as HTMLElement | null;
  if (target?.matches("input, textarea, select")) return false;
  return true;
}

// Lightweight zero-dependency syntax tokenizer for crisp IDE code reading.
const CODE_TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(import|export|from|default|function|return|const|let|var|async|await|if|else|for|while|switch|case|break|continue|try|catch|finally|throw|new|class|extends|implements|interface|type|enum|pub|fn|struct|impl|trait|use|mod|match|mut|ref|self|Self|super|crate|where|def|elif|except|raise|with|as|lambda|yield|pass|None|True|False|true|false|null|undefined|void|typeof|instanceof|in|of|readonly|private|protected|public|static|package|go|defer|chan|select|fallthrough)\b|\b(\d+(?:_\d+)*(?:\.\d+)?(?:e[+-]?\d+)?)\b|\b([A-Z][A-Za-z0-9_]*)\b/g;

function highlightCodeLine(line: string, ext: string): ReactNode {
  if (!line || line.length > 600 || ext === "txt") return line;
  if (ext === "md" || ext === "mdx" || ext === "markdown") {
    if (/^\s*#{1,6}\s/.test(line)) {
      return <span className="tok-kw">{line}</span>;
    }
    if (/^\s*(?:```|~~~|>)/.test(line)) {
      return <span className="tok-cm">{line}</span>;
    }
  }
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of line.matchAll(CODE_TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(line.slice(last, idx));
    const [full, comment, str, kw, num, typeName] = m;
    if (comment !== undefined) {
      // Avoid treating `#` in C/Rust attributes or CSS hex as Python comments unless appropriate
      if (
        comment.startsWith("#") &&
        !["py", "sh", "zsh", "yml", "yaml", "toml", "conf", "dockerfile", "makefile"].includes(ext)
      ) {
        out.push(full);
      } else {
        out.push(
          <span key={k++} className="tok-cm">
            {full}
          </span>,
        );
      }
    } else if (str !== undefined) {
      out.push(
        <span key={k++} className="tok-str">
          {full}
        </span>,
      );
    } else if (kw !== undefined) {
      out.push(
        <span key={k++} className="tok-kw">
          {full}
        </span>,
      );
    } else if (num !== undefined) {
      out.push(
        <span key={k++} className="tok-num">
          {full}
        </span>,
      );
    } else if (typeName !== undefined) {
      out.push(
        <span key={k++} className="tok-ty">
          {full}
        </span>,
      );
    } else {
      out.push(full);
    }
    last = idx + full.length;
  }
  if (out.length === 0) return line;
  if (last < line.length) out.push(line.slice(last));
  return out;
}

function EditorGlyph({ editorId }: { editorId: string }) {
  if (editorId === "finder") {
    return <FolderOpen size={13.5} />;
  }
  if (editorId === "cursor" || editorId === "vscode" || editorId === "zed" || editorId === "windsurf") {
    return (
      <svg
        width={13.5}
        height={13.5}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M8 1.6 13.8 4.9v6.2L8 14.4 2.2 11.1V4.9L8 1.6Z"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M8 1.8v6.2l5.6-3.1M8 8 4.2 12.1"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return <ExternalLink size={13.5} />;
}

type BreadcrumbSegment = {
  label: string;
  key: string;
  workspaceRelDir: string | null;
  isCurrent: boolean;
};

function buildFullBreadcrumbs(
  resolved: ResolvedFilePayload,
): BreadcrumbSegment[] {
  const full = resolved.fullPath.replace(/\/+$/, "");
  const root = (resolved.rootPath || "").replace(/\/+$/, "");
  const parts = full.split("/").filter(Boolean);
  const rootParts = root ? root.split("/").filter(Boolean) : [];
  const insideWorkspace =
    rootParts.length > 0 &&
    parts.length >= rootParts.length &&
    rootParts.every((seg, i) => parts[i] === seg);

  return parts.map((part, idx) => {
    const isLast = idx === parts.length - 1;
    let workspaceRelDir: string | null = null;
    if (insideWorkspace && idx >= rootParts.length - 1) {
      if (!isLast || resolved.kind === "directory") {
        workspaceRelDir = parts.slice(rootParts.length, idx + 1).join("/");
      }
    }
    return {
      label: part,
      key: `${idx}:${part}`,
      workspaceRelDir,
      isCurrent: isLast,
    };
  });
}

function FolderCrumbMenu({
  caseId,
  dirRel,
  currentRelPath,
  onOpenFile,
  onOpenFolder,
}: {
  caseId: string;
  dirRel: string;
  currentRelPath: string;
  onOpenFile: (relPath: string) => void;
  onOpenFolder: (dirRel: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [browseDir, setBrowseDir] = useState(dirRel);
  const [listing, setListing] = useState<DirListing | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError("");
    void (studio.files(caseId, "list", { path: browseDir }) as Promise<DirListing>)
      .then((res) => {
        if (alive) setListing(res);
      })
      .catch((err) => {
        if (alive) setError(describeError(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, caseId, browseDir]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const parentDir = browseDir.includes("/")
    ? browseDir.slice(0, browseDir.lastIndexOf("/"))
    : "";
  const canStepUp =
    browseDir !== dirRel &&
    (dirRel === "" ||
      parentDir === dirRel ||
      parentDir.startsWith(`${dirRel}/`));

  return (
    <div ref={wrapRef} className="fp-crumb-menu-wrap">
      <button
        type="button"
        className={`fp-crumb-sep-btn ${open ? "open" : ""}`}
        aria-label={`Browse ${dirRel || "workspace"}`}
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) setBrowseDir(dirRel);
        }}
      >
        <ChevronRight size={13} />
      </button>
      {open && (
        <div className="fp-popover fp-crumb-popover" role="menu">
          {canStepUp && (
            <button
              type="button"
              role="menuitem"
              className="fp-menu-item fp-menu-back"
              onClick={() => setBrowseDir(parentDir)}
            >
              <ArrowLeft size={13} />
              <span className="truncate">
                Back to {parentDir.split("/").pop() || "root"}
              </span>
            </button>
          )}
          {loading && !listing ? (
            <div className="fp-menu-hint">
              <LoaderCircle size={13} className="spin" /> Loading folder…
            </div>
          ) : error ? (
            <div className="fp-menu-hint">{error}</div>
          ) : !listing?.entries.length ? (
            <div className="fp-menu-hint">No visible files in this folder.</div>
          ) : (
            <div className="fp-menu-scroll">
              {listing.entries.map((entry) => {
                const isActive =
                  !entry.folder && entry.path === currentRelPath;
                const kind = entry.folder
                  ? null
                  : classifyFileChip(entry.name, true) || "file";
                return (
                  <button
                    key={entry.path}
                    type="button"
                    role="menuitem"
                    className={`fp-menu-item ${isActive ? "active" : ""}`}
                    onClick={() => {
                      if (entry.folder) {
                        setBrowseDir(entry.path);
                      } else {
                        setOpen(false);
                        onOpenFile(entry.path);
                      }
                    }}
                  >
                    {entry.folder ? (
                      <Folder size={13.5} className="fp-folder-tint" />
                    ) : (
                      <span
                        className="fp-entry-chip-icon"
                        data-file-kind={kind || "file"}
                      >
                        <FileChipIcon kind={kind || "file"} />
                      </span>
                    )}
                    <span className="truncate grow">{entry.name}</span>
                    {entry.folder ? (
                      <ChevronRight size={12.5} className="muted" />
                    ) : isActive ? (
                      <Check size={13} className="teal" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
          <div className="fp-menu-divider" />
          <button
            type="button"
            role="menuitem"
            className="fp-menu-item"
            onClick={() => {
              setOpen(false);
              onOpenFolder(browseDir);
            }}
          >
            <FolderTree size={13} />
            <span>Open folder in explorer</span>
          </button>
        </div>
      )}
    </div>
  );
}

function ExplorerTreeNodes({
  caseId,
  dirPath,
  depth,
  selectedRelPath,
  expandedDirs,
  toggleDir,
  onSelectFile,
  refreshKey,
}: {
  caseId: string;
  dirPath: string;
  depth: number;
  selectedRelPath: string;
  expandedDirs: Set<string>;
  toggleDir: (p: string) => void;
  onSelectFile: (relPath: string) => void;
  refreshKey: number;
}) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setError("");
    void (studio.files(caseId, "list", { path: dirPath }) as Promise<DirListing>)
      .then((res) => {
        if (alive) setListing(res);
      })
      .catch((err) => {
        if (alive) setError(describeError(err));
      });
    return () => {
      alive = false;
    };
  }, [caseId, dirPath, refreshKey]);

  if (error) return <div className="fp-tree-hint">{error}</div>;
  if (!listing) return <div className="fp-tree-hint">Loading…</div>;
  if (!listing.entries.length && depth === 0) {
    return <div className="fp-tree-hint">No visible files in workspace.</div>;
  }

  return (
    <>
      {listing.entries.map((item) => {
        const isOpen = item.folder && expandedDirs.has(item.path);
        const isCurrent = !item.folder && item.path === selectedRelPath;
        const kind = item.folder
          ? null
          : classifyFileChip(item.name, true) || "file";
        return (
          <div key={item.path}>
            <button
              type="button"
              className={`fp-tree-row ${isCurrent ? "current" : ""}`}
              style={{ paddingLeft: `${10 + Math.min(depth, 8) * 13}px` }}
              title={item.path}
              aria-expanded={item.folder ? isOpen : undefined}
              onClick={() => {
                if (item.folder) toggleDir(item.path);
                else onSelectFile(item.path);
              }}
            >
              {item.folder ? (
                isOpen ? (
                  <ChevronDown size={12.5} className="muted" />
                ) : (
                  <ChevronRight size={12.5} className="muted" />
                )
              ) : (
                <span className="fp-tree-indent" />
              )}
              {item.folder ? (
                isOpen ? (
                  <FolderOpen size={14} className="fp-folder-tint" />
                ) : (
                  <Folder size={14} className="fp-folder-tint" />
                )
              ) : (
                <span
                  className="fp-entry-chip-icon"
                  data-file-kind={kind || "file"}
                >
                  <FileChipIcon kind={kind || "file"} />
                </span>
              )}
              <span className="truncate">{item.name}</span>
            </button>
            {item.folder && isOpen && (
              <ExplorerTreeNodes
                caseId={caseId}
                dirPath={item.path}
                depth={depth + 1}
                selectedRelPath={selectedRelPath}
                expandedDirs={expandedDirs}
                toggleDir={toggleDir}
                onSelectFile={onSelectFile}
                refreshKey={refreshKey}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function RawCodePreview({
  file,
  wordWrap,
  onQuote,
}: {
  file: Extract<ResolvedFilePayload, { kind: "file" }>;
  wordWrap: boolean;
  onQuote: (quoteMarkdown: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const [selectionInfo, setSelectionInfo] = useState<{
    text: string;
    startLine: number;
    endLine: number;
  } | null>(null);

  const ext = useMemo(() => {
    const base = file.name.toLowerCase();
    if (base === "dockerfile" || base === "containerfile") return "dockerfile";
    if (base === "makefile" || base === "justfile") return "makefile";
    return base.includes(".") ? base.split(".").pop() || "" : "";
  }, [file.name]);

  const revealStart = file.line && file.line > 0 ? file.line : null;
  const revealEnd =
    revealStart && file.endLine && file.endLine >= revealStart
      ? file.endLine
      : revealStart;

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (revealStart) {
      const targetRow = scroller.querySelector<HTMLElement>(
        `[data-code-line="${revealStart}"]`,
      );
      if (targetRow) {
        targetRow.scrollIntoView({ block: "center", inline: "nearest" });
        return;
      }
    }
    scroller.scrollTop = 0;
  }, [file.relPath, revealStart, revealEnd]);

  useEffect(() => {
    const pre = preRef.current;
    if (!pre) return;
    const syncSelection = () => {
      const sel = window.getSelection();
      const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      if (
        !range ||
        range.collapsed ||
        !pre.contains(range.commonAncestorContainer)
      ) {
        setSelectionInfo(null);
        return;
      }
      const raw = range.toString();
      if (!raw.trim()) {
        setSelectionInfo(null);
        return;
      }
      const lineOfNode = (node: Node): number => {
        const el =
          node instanceof HTMLElement ? node : node.parentElement;
        const row = el?.closest("[data-code-line]");
        return Number(row?.getAttribute("data-code-line") || 0);
      };
      const a = lineOfNode(range.startContainer);
      const b = lineOfNode(range.endContainer);
      const startLine = a && b ? Math.min(a, b) : a || b || 1;
      const endLine = a && b ? Math.max(a, b) : startLine;
      setSelectionInfo({ text: raw, startLine, endLine });
    };
    document.addEventListener("selectionchange", syncSelection);
    return () => document.removeEventListener("selectionchange", syncSelection);
  }, []);

  const renderedRows = useMemo(
    () =>
      file.lines.map((lineText, idx) => {
        const num = idx + 1;
        const revealed =
          revealStart !== null &&
          revealEnd !== null &&
          num >= revealStart &&
          num <= revealEnd;
        return (
          <div
            key={num}
            className="fp-code-row"
            data-code-line={num}
            data-reveal={revealed || undefined}
          >
            <span className="fp-line-num" aria-hidden="true">
              {num}
            </span>
            <span className="fp-line-text">
              {highlightCodeLine(lineText, ext)}
              {idx < file.lines.length - 1 ? "\n" : ""}
            </span>
          </div>
        );
      }),
    [file.lines, ext, revealStart, revealEnd],
  );

  return (
    <div className="fp-code-shell">
      <div
        ref={scrollRef}
        className={`fp-code-scroll ${wordWrap ? "is-wrapped" : ""}`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (!isScopedSelectAll(e) || !preRef.current) return;
          e.preventDefault();
          window.getSelection()?.selectAllChildren(preRef.current);
        }}
      >
        <pre ref={preRef} className="fp-code-pre">
          {renderedRows}
        </pre>
      </div>
      <div className="fp-code-foot">
        <span className="truncate muted">
          {selectionInfo
            ? `Lines ${selectionInfo.startLine}${selectionInfo.endLine > selectionInfo.startLine ? `–${selectionInfo.endLine}` : ""} · ${selectionInfo.text.length.toLocaleString()} chars selected`
            : `${file.lines.length.toLocaleString()} lines · ${file.size.toLocaleString()} B · UTF-8${file.isRemote ? ` · ${file.machineLabel}` : ""}`}
        </span>
        {selectionInfo && selectionInfo.text.length <= 4000 && (
          <button
            type="button"
            className="fp-quote-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const loc =
                selectionInfo.endLine > selectionInfo.startLine
                  ? `${file.relPath}:L${selectionInfo.startLine}-${selectionInfo.endLine}`
                  : `${file.relPath}:L${selectionInfo.startLine}`;
              const quoted =
                `> ${loc}\n> ` +
                selectionInfo.text
                  .replace(/\n$/, "")
                  .replaceAll("\n", "\n> ") +
                "\n\n";
              onQuote(quoted);
            }}
          >
            <Quote size={12.5} />
            Quote selection
          </button>
        )}
      </div>
    </div>
  );
}

export function FilePreviewSurface({
  c,
  request,
  dialog,
  explorerOpen,
  onToggleExplorer,
  onNavigateTarget,
  onOpenFolderInPanel,
  onOpenWorkspaceReview,
  onNotice,
  onCloseAfterQuote,
  onResolvedChange,
}: {
  c: CaseDetail;
  request: FileOpenRequest;
  dialog: boolean;
  explorerOpen: boolean;
  onToggleExplorer?: () => void;
  onNavigateTarget: (target: string, options?: FileLinkOpenOptions) => void;
  onOpenFolderInPanel: (dirRel: string) => void;
  onOpenWorkspaceReview: () => void;
  onNotice: (msg: string) => void;
  onCloseAfterQuote?: () => void;
  onResolvedChange?: (resolved: ResolvedFilePayload | null, renderMd: boolean) => void;
}) {
  const [resolved, setResolved] = useState<ResolvedFilePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retrySeq, setRetrySeq] = useState(0);
  const [editors, setEditors] = useState<LocalEditorOption[]>([]);
  const [preferredEditor, setPreferredEditor] = useState(
    () => localStorage.getItem(PREFERRED_EDITOR_KEY) || "",
  );
  const [editorMenuOpen, setEditorMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [wordWrap, setWordWrap] = useState(() =>
    readBoolStorage(WORD_WRAP_KEY, true),
  );
  const storageKey = dialog ? RENDER_MD_DIALOG_KEY : RENDER_MD_PANEL_KEY;
  const [renderMarkdownPref, setRenderMarkdownPref] = useState(() =>
    readBoolStorage(storageKey, true),
  );
  const [settledLineRequestId, setSettledLineRequestId] = useState<number | null>(
    null,
  );
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());

  const breadcrumbScrollRef = useRef<HTMLDivElement>(null);
  const editorMenuRef = useRef<HTMLDivElement>(null);
  const markdownScrollRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number>(undefined);

  useEffect(() => () => window.clearTimeout(copyTimerRef.current), []);

  useEffect(() => {
    let alive = true;
    void (
      studio.files(c.id, "editors", {}) as Promise<{
        isRemote: boolean;
        editors: LocalEditorOption[];
      }>
    )
      .then((res) => {
        if (!alive) return;
        setEditors(res.editors || []);
      })
      .catch(() => {
        if (alive) setEditors([]);
      });
    return () => {
      alive = false;
    };
  }, [c.id]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    void (
      studio.files(c.id, "resolve", {
        target: request.target,
        baseDir: request.baseDir || "",
      }) as Promise<ResolvedFilePayload>
    )
      .then((data) => {
        if (!alive) return;
        setResolved(data);
        if (data.kind === "file" && data.relPath.includes("/")) {
          const parts = data.relPath.split("/").slice(0, -1);
          setExpandedDirs((prev) => {
            const next = new Set(prev);
            for (let i = 1; i <= parts.length; i++) {
              next.add(parts.slice(0, i).join("/"));
            }
            return next;
          });
        } else if (data.kind === "directory" && data.relPath) {
          const parts = data.relPath.split("/");
          setExpandedDirs((prev) => {
            const next = new Set(prev);
            for (let i = 1; i <= parts.length; i++) {
              next.add(parts.slice(0, i).join("/"));
            }
            return next;
          });
        }
      })
      .catch((err) => {
        if (!alive) return;
        setResolved(null);
        setError(describeError(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [c.id, request.target, request.baseDir, request.requestId, retrySeq]);

  const hasUnsettledLineJump =
    resolved?.kind === "file" &&
    Boolean(resolved.line) &&
    settledLineRequestId !== request.requestId;

  const showingRenderedMarkdown =
    resolved?.kind === "file" &&
    resolved.isMarkdown &&
    !request.preferRaw &&
    renderMarkdownPref &&
    !hasUnsettledLineJump;

  useEffect(() => {
    onResolvedChange?.(resolved, Boolean(showingRenderedMarkdown));
  }, [resolved, showingRenderedMarkdown, onResolvedChange]);

  // Keep rightmost current file crumb scrolled into view just like T3's FilePreviewPanel
  useLayoutEffect(() => {
    const el = breadcrumbScrollRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
  }, [resolved?.fullPath]);

  // Scroll to `#anchor` heading inside Rendered Markdown preview
  const scrollToHeadingSlug = useCallback((slug: string) => {
    const container = markdownScrollRef.current;
    if (!container || !slug) return;
    const clean = slug.trim().toLowerCase();
    const target = container.querySelector<HTMLElement>(
      `[data-heading-slug="${CSS.escape(clean)}"]`,
    );
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  useLayoutEffect(() => {
    if (!showingRenderedMarkdown || resolved?.kind !== "file") return;
    const container = markdownScrollRef.current;
    if (!container) return;
    if (resolved.anchor) {
      const target = container.querySelector<HTMLElement>(
        `[data-heading-slug="${CSS.escape(resolved.anchor.toLowerCase())}"]`,
      );
      if (target) {
        target.scrollIntoView({ block: "start" });
        return;
      }
    }
    container.scrollTop = 0;
  }, [showingRenderedMarkdown, resolved]);

  useEffect(() => {
    if (!editorMenuOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (!editorMenuRef.current?.contains(e.target as Node)) {
        setEditorMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setEditorMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [editorMenuOpen]);

  const primaryEditor = useMemo(() => {
    if (!editors.length) return null;
    return (
      editors.find((e) => e.id === preferredEditor) ||
      editors.find((e) => e.kind === "editor") ||
      editors[0]
    );
  }, [editors, preferredEditor]);

  const fullText = useMemo(
    () => (resolved?.kind === "file" ? resolved.lines.join("\n") : ""),
    [resolved],
  );

  const openInLocalEditor = async (editorId: string) => {
    if (!resolved || resolved.isRemote || resolved.kind !== "file" || resolved.isArtifact) {
      return;
    }
    try {
      await studio.files(c.id, "openExternal", {
        path: resolved.relPath,
        editor: editorId,
        line: resolved.line,
        column: resolved.column,
      });
      if (editorId !== "finder") {
        setPreferredEditor(editorId);
        localStorage.setItem(PREFERRED_EDITOR_KEY, editorId);
      }
    } catch (err) {
      onNotice(describeError(err));
    }
  };

  const handleCopyContents = async (btn: HTMLElement) => {
    if (!fullText) return;
    const ok = await writeClipboardText(fullText, btn);
    if (ok) {
      setCopied(true);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleSaveCopy = async () => {
    if (!resolved || resolved.kind !== "file" || saving) return;
    setSaving(true);
    try {
      const res = (await studio.files(c.id, "saveCopy", {
        path: resolved.relPath,
        artifact: Boolean(resolved.isArtifact),
      })) as { saved: boolean; filePath: string | null };
      if (res?.saved) {
        onNotice(`Saved copy of ${resolved.name}.`);
      }
    } catch (err) {
      onNotice(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const breadcrumbs = useMemo(
    () => (resolved ? buildFullBreadcrumbs(resolved) : []),
    [resolved],
  );

  const nestedLinkContext = useMemo(
    () => ({
      enabled: true,
      baseDir:
        resolved?.kind === "file"
          ? dirnameOfRelPath(resolved.relPath)
          : resolved?.relPath || "",
      openFileLink: (target: string, opts?: FileLinkOpenOptions) => {
        onNavigateTarget(target, {
          ...opts,
          baseDir:
            opts?.baseDir ??
            (resolved?.kind === "file"
              ? dirnameOfRelPath(resolved.relPath)
              : resolved?.relPath || ""),
        });
      },
      onFragmentClick: scrollToHeadingSlug,
    }),
    [resolved, onNavigateTarget, scrollToHeadingSlug],
  );

  const showSideTree =
    (!dialog && explorerOpen) || resolved?.kind === "directory";

  return (
    <div className="fp-surface">
      {resolved && (
        <div className="fp-subheader" data-surface-subheader>
          <div
            ref={breadcrumbScrollRef}
            className="fp-breadcrumbs-scroll"
            data-file-breadcrumbs
          >
            <nav aria-label="File path" className="fp-breadcrumbs">
              {resolved.isRemote && (
                <>
                  <span className="fp-remote-crumb">
                    <Server size={11.5} />
                    {resolved.machineLabel}
                  </span>
                  <ChevronRight size={13} className="fp-crumb-sep" />
                </>
              )}
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <span key={crumb.key} className="fp-crumb-item">
                    {crumb.isCurrent ? (
                      <span className="fp-crumb-current" aria-current="page">
                        {crumb.label}
                      </span>
                    ) : crumb.workspaceRelDir !== null ? (
                      <button
                        type="button"
                        className="fp-crumb-btn"
                        title={crumb.workspaceRelDir || resolved.projectName}
                        onClick={() =>
                          onOpenFolderInPanel(crumb.workspaceRelDir || "")
                        }
                      >
                        {crumb.label}
                      </button>
                    ) : (
                      <span className="fp-crumb-static">{crumb.label}</span>
                    )}
                    {!isLast &&
                      (crumb.workspaceRelDir !== null &&
                      !(resolved.kind === "file" && resolved.isArtifact) ? (
                        <FolderCrumbMenu
                          caseId={c.id}
                          dirRel={crumb.workspaceRelDir}
                          currentRelPath={resolved.relPath}
                          onOpenFile={(rel) =>
                            onNavigateTarget(rel, { baseDir: "" })
                          }
                          onOpenFolder={(dir) => onOpenFolderInPanel(dir)}
                        />
                      ) : (
                        <ChevronRight size={13} className="fp-crumb-sep" />
                      ))}
                  </span>
                );
              })}
            </nav>
          </div>

          <div className="fp-toolbar">
            {resolved.kind === "file" && (
              <div ref={editorMenuRef} className="fp-open-split">
                <button
                  type="button"
                  className="fp-open-primary"
                  aria-label={
                    !resolved.isRemote && !resolved.isArtifact && primaryEditor
                      ? primaryEditor.kind === "finder"
                        ? primaryEditor.label
                        : `Open in ${primaryEditor.label}`
                      : "Copy full path"
                  }
                  title={
                    !resolved.isRemote && !resolved.isArtifact && primaryEditor
                      ? primaryEditor.kind === "finder"
                        ? primaryEditor.label
                        : `Open in ${primaryEditor.label}`
                      : "Copy full path"
                  }
                  onClick={(e) => {
                    if (
                      !resolved.isRemote &&
                      !resolved.isArtifact &&
                      primaryEditor
                    ) {
                      void openInLocalEditor(primaryEditor.id);
                    } else {
                      void writeClipboardText(
                        resolved.fullPath,
                        e.currentTarget,
                      ).then((ok) => {
                        if (ok) onNotice("Copied full path.");
                      });
                    }
                  }}
                >
                  <EditorGlyph
                    editorId={
                      !resolved.isRemote && !resolved.isArtifact && primaryEditor
                        ? primaryEditor.id
                        : "copy"
                    }
                  />
                </button>
                <span className="fp-open-divider" aria-hidden="true" />
                <button
                  type="button"
                  className={`fp-open-chevron ${editorMenuOpen ? "open" : ""}`}
                  aria-label="Open and copy options"
                  aria-expanded={editorMenuOpen}
                  onClick={() => setEditorMenuOpen((v) => !v)}
                >
                  <ChevronDown size={12} />
                </button>

                {editorMenuOpen && (
                  <div className="fp-popover fp-editor-popover" role="menu">
                    {!resolved.isRemote &&
                      !resolved.isArtifact &&
                      editors.map((ed) => (
                        <button
                          key={ed.id}
                          type="button"
                          role="menuitem"
                          className="fp-menu-item"
                          onClick={() => {
                            setEditorMenuOpen(false);
                            void openInLocalEditor(ed.id);
                          }}
                        >
                          <EditorGlyph editorId={ed.id} />
                          <span className="grow truncate">
                            {ed.kind === "finder"
                              ? ed.label
                              : `Open in ${ed.label}`}
                          </span>
                          {ed.id === primaryEditor?.id &&
                            ed.kind === "editor" && (
                              <Check size={13} className="teal" />
                            )}
                        </button>
                      ))}
                    {!resolved.isRemote &&
                      !resolved.isArtifact &&
                      editors.length > 0 && <div className="fp-menu-divider" />}
                    <button
                      type="button"
                      role="menuitem"
                      className="fp-menu-item"
                      onClick={(e) => {
                        const pos = resolved.line ? `:${resolved.line}` : "";
                        void writeClipboardText(
                          `${resolved.relPath}${pos}`,
                          e.currentTarget,
                        ).then((ok) => {
                          setEditorMenuOpen(false);
                          if (ok) onNotice("Copied relative path.");
                        });
                      }}
                    >
                      <Copy size={13} />
                      <span>Copy relative path</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="fp-menu-item"
                      onClick={(e) => {
                        const pos = resolved.line ? `:${resolved.line}` : "";
                        void writeClipboardText(
                          `${resolved.fullPath}${pos}`,
                          e.currentTarget,
                        ).then((ok) => {
                          setEditorMenuOpen(false);
                          if (ok) onNotice("Copied full path.");
                        });
                      }}
                    >
                      <Copy size={13} />
                      <span>Copy full path</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="fp-menu-item"
                      onClick={() => {
                        setEditorMenuOpen(false);
                        const pos = resolved.line ? `:${resolved.line}` : "";
                        window.dispatchEvent(
                          new CustomEvent("studio:insert", {
                            detail: `\`${resolved.relPath}${pos}\` `,
                          }),
                        );
                        onCloseAfterQuote?.();
                      }}
                    >
                      <Quote size={13} />
                      <span>Mention in composer</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {resolved.kind === "file" && !showingRenderedMarkdown && (
              <button
                type="button"
                className={`fp-tool-btn ${wordWrap ? "active" : ""}`}
                aria-label={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                aria-pressed={wordWrap}
                title={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                onClick={() => {
                  const next = !wordWrap;
                  setWordWrap(next);
                  localStorage.setItem(WORD_WRAP_KEY, String(next));
                }}
              >
                <WrapText size={14} />
              </button>
            )}

            {resolved.kind === "file" && resolved.isMarkdown && (
              <button
                type="button"
                className="fp-tool-btn"
                aria-label={
                  showingRenderedMarkdown
                    ? "View raw source"
                    : "Render Markdown"
                }
                aria-pressed={!showingRenderedMarkdown}
                title={
                  showingRenderedMarkdown
                    ? "View raw source"
                    : "Render Markdown"
                }
                onClick={() => {
                  const next = !showingRenderedMarkdown;
                  setRenderMarkdownPref(next);
                  localStorage.setItem(storageKey, String(next));
                  if (next) {
                    setSettledLineRequestId(request.requestId);
                  }
                }}
              >
                {showingRenderedMarkdown ? (
                  <Code2 size={14} />
                ) : (
                  <Eye size={14} />
                )}
              </button>
            )}

            {resolved.kind === "file" && (
              <button
                type="button"
                className="fp-tool-btn"
                aria-label={copied ? "Copied" : "Copy contents"}
                title={copied ? "Copied" : "Copy contents"}
                onClick={(e) => void handleCopyContents(e.currentTarget)}
              >
                {copied ? (
                  <Check size={14} className="teal" />
                ) : (
                  <Copy size={14} />
                )}
              </button>
            )}

            {resolved.kind === "file" && (
              <button
                type="button"
                className="fp-tool-btn"
                aria-label="Save file"
                title="Save file"
                disabled={saving}
                onClick={() => void handleSaveCopy()}
              >
                <Download size={14} />
              </button>
            )}

            {!dialog && onToggleExplorer && !(resolved.kind === "file" && resolved.isArtifact) && (
              <button
                type="button"
                className={`fp-tool-btn ${explorerOpen ? "active" : ""}`}
                aria-label={
                  explorerOpen ? "Hide file explorer" : "Show file explorer"
                }
                aria-pressed={explorerOpen}
                title={
                  explorerOpen ? "Hide file explorer" : "Show file explorer"
                }
                onClick={onToggleExplorer}
              >
                <FolderTree size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="fp-body">
        {showSideTree && !(resolved?.kind === "file" && resolved.isArtifact) && (
          <div
            className={`fp-explorer ${resolved?.kind === "directory" ? "full" : ""}`}
          >
            <div className="fp-explorer-head">
              <FolderOpen size={13.5} className="teal" />
              <span className="truncate grow">
                {c.projectName ||
                  c.config.workspacePath?.split("/").filter(Boolean).pop() ||
                  "Workspace"}
              </span>
              <button
                type="button"
                className="fp-tool-btn"
                aria-label="Refresh explorer"
                title="Refresh explorer"
                onClick={() => setRetrySeq((n) => n + 1)}
              >
                <RefreshCw size={12.5} />
              </button>
            </div>
            <div className="fp-explorer-tree">
              <ExplorerTreeNodes
                caseId={c.id}
                dirPath=""
                depth={0}
                selectedRelPath={
                  resolved?.kind === "file" ? resolved.relPath : ""
                }
                expandedDirs={expandedDirs}
                toggleDir={(dir) => {
                  setExpandedDirs((prev) => {
                    const next = new Set(prev);
                    if (next.has(dir)) next.delete(dir);
                    else next.add(dir);
                    return next;
                  });
                }}
                onSelectFile={(rel) => onNavigateTarget(rel, { baseDir: "" })}
                refreshKey={retrySeq}
              />
            </div>
          </div>
        )}

        {resolved?.kind === "directory" ? null : (
          <div className="fp-main">
            {loading ? (
              <div className="fp-state" role="status" aria-label="Loading file">
                <LoaderCircle size={20} className="spin muted" />
                <span>Opening file…</span>
              </div>
            ) : error || !resolved ? (
              <div className="fp-state fp-error" role="alert">
                <FileCode2 size={24} className="muted" />
                <strong>Unable to preview file</strong>
                <p>{error || "The requested file could not be loaded."}</p>
                <code className="fp-error-path">{request.target}</code>
                <div className="fp-error-actions">
                  <button
                    type="button"
                    className="s-btn"
                    onClick={() => setRetrySeq((n) => n + 1)}
                  >
                    <RefreshCw size={13} /> Try again
                  </button>
                  {c.mode === "Coding" && (
                    <button
                      type="button"
                      className="s-btn"
                      onClick={onOpenWorkspaceReview}
                    >
                      <FolderOpen size={13} /> Browse workspace files
                    </button>
                  )}
                </div>
              </div>
            ) : showingRenderedMarkdown ? (
              <div
                ref={markdownScrollRef}
                className="fp-md-scroll"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (!isScopedSelectAll(e)) return;
                  e.preventDefault();
                  window
                    .getSelection()
                    ?.selectAllChildren(e.currentTarget);
                }}
              >
                <div className="fp-md-doc">
                  <FileLinkContext.Provider value={nestedLinkContext}>
                    <FormattedDraft text={fullText} />
                  </FileLinkContext.Provider>
                </div>
              </div>
            ) : (
              <RawCodePreview
                file={resolved}
                wordWrap={wordWrap}
                onQuote={(quoted) => {
                  window.dispatchEvent(
                    new CustomEvent("studio:insert", { detail: quoted }),
                  );
                  onCloseAfterQuote?.();
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function FilePreviewModal({
  c,
  initialRequest,
  onClose,
  onOpenInPanel,
  onOpenWorkspaceReview,
  onNotice,
}: {
  c: CaseDetail;
  initialRequest: FileOpenRequest;
  onClose: () => void;
  onOpenInPanel: (req: FileOpenRequest) => void;
  onOpenWorkspaceReview: () => void;
  onNotice: (msg: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState<{
    entries: FileOpenRequest[];
    index: number;
  }>({
    entries: [initialRequest],
    index: 0,
  });
  const [latestResolved, setLatestResolved] = useState<{
    payload: ResolvedFilePayload | null;
    renderMd: boolean;
  }>({ payload: null, renderMd: true });

  useEffect(() => {
    setHistory({ entries: [initialRequest], index: 0 });
  }, [initialRequest]);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (!node.open) node.showModal();
    return () => {
      if (node.open) node.close();
    };
  }, []);

  const current = history.entries[history.index] || initialRequest;
  const pushRequest = useCallback((next: FileOpenRequest) => {
    setHistory((prev) => {
      const sliced = prev.entries.slice(0, prev.index + 1);
      sliced.push(next);
      return { entries: sliced, index: sliced.length - 1 };
    });
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="fp-dialog"
      aria-label={`File preview: ${current.target}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fp-dialog-card">
        <div className="fp-dialog-top">
          {history.entries.length > 1 ? (
            <div className="fp-dialog-history">
              <button
                type="button"
                className="fp-top-icon"
                aria-label="Previous file"
                disabled={history.index <= 0}
                onClick={() =>
                  setHistory((h) => ({
                    ...h,
                    index: Math.max(0, h.index - 1),
                  }))
                }
              >
                <ArrowLeft size={14} />
              </button>
              <button
                type="button"
                className="fp-top-icon"
                aria-label="Next file"
                disabled={history.index >= history.entries.length - 1}
                onClick={() =>
                  setHistory((h) => ({
                    ...h,
                    index: Math.min(h.entries.length - 1, h.index + 1),
                  }))
                }
              >
                <ArrowRight size={14} />
              </button>
            </div>
          ) : (
            <span />
          )}

          <div className="fp-dialog-actions">
            <button
              type="button"
              className="fp-open-panel-btn"
              onClick={() => {
                const resolved = latestResolved.payload;
                if (resolved?.kind === "file") {
                  localStorage.setItem(
                    RENDER_MD_PANEL_KEY,
                    String(latestResolved.renderMd),
                  );
                  const pos = resolved.line
                    ? `:${resolved.line}${resolved.endLine ? `-${resolved.endLine}` : ""}`
                    : resolved.anchor
                      ? `#${resolved.anchor}`
                      : "";
                  onOpenInPanel({
                    target: `${resolved.relPath}${pos}`,
                    baseDir: "",
                    requestId: Date.now(),
                    preferRaw: resolved.isMarkdown && !latestResolved.renderMd,
                  });
                } else if (resolved?.kind === "directory") {
                  onOpenInPanel({
                    target: resolved.relPath ? `${resolved.relPath}/` : ".",
                    baseDir: "",
                    requestId: Date.now(),
                  });
                } else {
                  onOpenInPanel(current);
                }
              }}
            >
              <PanelRight size={13.5} />
              <span>Open in panel</span>
            </button>
            <button
              type="button"
              className="fp-top-icon"
              aria-label="Close file preview"
              title="Close (Esc)"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <FilePreviewSurface
          c={c}
          dialog
          request={current}
          explorerOpen={false}
          onNavigateTarget={(target, opts) => {
            if (opts?.preferPanel || target.endsWith("/")) {
              onOpenInPanel({
                target,
                baseDir: opts?.baseDir,
                requestId: Date.now(),
              });
              return;
            }
            pushRequest({
              target,
              baseDir: opts?.baseDir,
              requestId: Date.now(),
            });
          }}
          onOpenFolderInPanel={(dirRel) => {
            onOpenInPanel({
              target: dirRel ? `${dirRel}/` : ".",
              baseDir: "",
              requestId: Date.now(),
            });
          }}
          onOpenWorkspaceReview={() => {
            onClose();
            onOpenWorkspaceReview();
          }}
          onNotice={onNotice}
          onCloseAfterQuote={onClose}
          onResolvedChange={(payload, renderMd) =>
            setLatestResolved({ payload, renderMd })
          }
        />
      </div>
    </dialog>
  );
}

export function FilePreviewDock({
  c,
  tabs,
  activeTabId,
  width,
  overlay,
  explorerOpen,
  onToggleExplorer,
  onResize,
  onSelectTab,
  onCloseTab,
  onCloseDock,
  onPopOutModal,
  onNavigateTarget,
  onOpenFolder,
  onOpenWorkspaceReview,
  onNotice,
}: {
  c: CaseDetail;
  tabs: DockedFileTab[];
  activeTabId: string;
  width: number;
  overlay: boolean;
  explorerOpen: boolean;
  onToggleExplorer: () => void;
  onResize: (next: number) => void;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCloseDock: () => void;
  onPopOutModal: (req: FileOpenRequest) => void;
  onNavigateTarget: (target: string, options?: FileLinkOpenOptions) => void;
  onOpenFolder: (dirRel: string) => void;
  onOpenWorkspaceReview: () => void;
  onNotice: (msg: string) => void;
}) {
  const dragOrigin = useRef(0);
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  if (!activeTab) return null;

  return (
    <aside
      className={`fp-dock ${overlay ? "is-overlay" : ""}`}
      aria-label="Workspace file panel"
      style={{ width }}
    >
      {!overlay && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize file panel"
          aria-valuenow={Math.round(width)}
          className="fp-dock-grip"
          onPointerDown={(e) => {
            dragOrigin.current = e.clientX + width;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            onResize(dragOrigin.current - e.clientX);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              onResize(width + (e.key === "ArrowLeft" ? 18 : -18));
            }
          }}
        />
      )}

      <div className="fp-dock-tabs-bar">
        <div className="fp-dock-tabs" role="tablist" aria-label="Open files">
          {tabs.map((tab) => {
            const isSelected = tab.id === activeTab.id;
            const kind = classifyFileChip(tab.label, true) || "file";
            return (
              <div
                key={tab.id}
                className={`fp-dock-tab ${isSelected ? "active" : ""}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className="fp-dock-tab-btn"
                  title={tab.target}
                  onClick={() => onSelectTab(tab.id)}
                >
                  <span
                    className="fp-entry-chip-icon"
                    data-file-kind={kind}
                  >
                    <FileChipIcon kind={kind} />
                  </span>
                  <span className="truncate">{tab.label}</span>
                </button>
                <button
                  type="button"
                  className="fp-dock-tab-close"
                  aria-label={`Close ${tab.label}`}
                  onClick={() => onCloseTab(tab.id)}
                >
                  <X size={11.5} />
                </button>
              </div>
            );
          })}
        </div>
        <div className="fp-dock-bar-actions">
          <button
            type="button"
            className="fp-top-icon"
            aria-label="Open in modal"
            title="Expand in modal"
            onClick={() =>
              onPopOutModal({
                target: activeTab.target,
                baseDir: activeTab.baseDir,
                requestId: Date.now(),
                preferRaw: activeTab.preferRaw,
              })
            }
          >
            <Maximize2 size={13} />
          </button>
          <button
            type="button"
            className="fp-top-icon"
            aria-label="Close file panel"
            title="Close panel"
            onClick={onCloseDock}
          >
            <X size={14.5} />
          </button>
        </div>
      </div>

      <FilePreviewSurface
        c={c}
        dialog={false}
        request={{
          target: activeTab.target,
          baseDir: activeTab.baseDir,
          requestId: activeTab.requestId,
          preferRaw: activeTab.preferRaw,
        }}
        explorerOpen={explorerOpen}
        onToggleExplorer={onToggleExplorer}
        onNavigateTarget={onNavigateTarget}
        onOpenFolderInPanel={onOpenFolder}
        onOpenWorkspaceReview={onOpenWorkspaceReview}
        onNotice={onNotice}
      />
    </aside>
  );
}
