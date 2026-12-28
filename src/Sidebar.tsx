import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  Bell,
  BellOff,
  Bookmark,
  BookmarkPlus,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Clock,
  Copy,
  Download,
  Ellipsis,
  Folder,
  FolderInput,
  FolderPlus,
  Folders,
  GitBranch,
  GitCompare,
  GitPullRequest,
  Laptop,
  List,
  ListFilter,
  ListChecks,
  Mail,
  MailOpen,
  MessageSquarePlus,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Server,
  Settings,
  Sparkles,
  Square,
  SquareCheck,
  SquarePen,
  Tag,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  formatAge,
  studio,
  type CaseSummary,
  type Mode,
  type Project,
} from "./api";
import { IconButton, Logo, Modal, Tile } from "./Controls";
import {
  DrostBlueMark,
  DrostCodingMark,
  DrostModeMark,
  DrostRedMark,
} from "./DrostMarks";
import { usePreferences } from "./preferences";
import "./navigation.css";

export type Filter = { query: string; projectId: string; mode: Mode | "All" };
export const ALL_FILTER: Filter = { query: "", projectId: "ALL", mode: "All" };

const modes: Filter["mode"][] = ["All", "Red", "Blue", "Coding"];
const modeName = (mode: Filter["mode"]) => (mode === "Coding" ? "Code" : mode);

function shortcutLabel(shortcut: string) {
  if (!shortcut) return "";
  const mac = new URLSearchParams(location.search).get("chrome") === "mac";
  return shortcut
    .toUpperCase()
    .replace("MOD+", mac ? "⌘" : "Ctrl+")
    .replace("SHIFT+", mac ? "⇧" : "Shift+");
}

// Only an explicit save stores a search. Keep this separate from fold/pin
// preferences: a malformed record must not break navigation or change a filter.
type SavedView = { name: string; filter: Filter };
const savedViewsKey = "drost.studio.savedViews.v1";
const viewLimit = 24;
const nameLimit = 48;
const queryLimit = 256;
function validFilter(value: unknown): value is Filter {
  if (!value || typeof value !== "object") return false;
  const { query, mode, projectId } = value as Partial<Filter>;
  return (
    mode !== undefined &&
    modes.includes(mode) &&
    typeof query === "string" &&
    query.length <= queryLimit &&
    !/[\r\n]/.test(query) &&
    typeof projectId === "string" &&
    /^[\w-]{1,128}$/.test(projectId)
  );
}
function readSavedViews(): SavedView[] {
  const views: SavedView[] = [];
  try {
    const raw = localStorage.getItem(savedViewsKey);
    if (!raw || raw.length > 65536) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    for (const item of parsed) {
      if (views.length === viewLimit) break;
      if (typeof item?.name !== "string" || !validFilter(item.filter)) continue;
      const name = item.name.trim();
      if (
        !name ||
        name.length > nameLimit ||
        /[\r\n]/.test(name) ||
        views.some((v) => v.name.toLowerCase() === name.toLowerCase())
      )
        continue;
      const { query, mode, projectId } = item.filter;
      views.push({ name, filter: { query, mode, projectId } });
    }
  } catch {
    // Storage may be unavailable, or another version left invalid JSON.
  }
  return views;
}

interface Props {
  projects: Project[];
  cases: CaseSummary[];
  activeCaseId: string | null;
  onSettingsPage: boolean;
  creatingNew: boolean;
  selectCase: (caseId: string) => void;
  newSession: (projectId?: string, mode?: Mode) => void;
  createProject: (name: string) => Promise<void>;
  filter: Filter;
  setFilter: (v: Filter) => void;
  openFilterModal: () => void;
  openSettings: () => void;
  openUsage?: () => void;
  hasLiveProvider: boolean;
  version: string;
  searchRef: RefObject<HTMLInputElement | null>;
  hide: () => void;
  onPatch: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onAction: (
    id: string,
    action: "thread" | "branch" | "export" | "retitle" | "compare",
  ) => void;
  onRefresh: () => Promise<void>;
  onPalette: () => void;
  canBack?: boolean;
  canForward?: boolean;
  onBack?: () => void;
  onForward?: () => void;
}

type View = {
  folded: Record<string, boolean>;
  byProject: boolean;
  pins: string[];
};
const viewKey = "drost.studio.navigation.v1";
function readView(): View {
  const defaults = { Settled: true, Snoozed: true, Archived: true };
  try {
    const saved = JSON.parse(localStorage.getItem(viewKey) || "{}");
    return {
      folded: { ...defaults, ...saved.folded },
      byProject: saved.byProject === true,
      pins: Array.isArray(saved.pins) ? saved.pins : [],
    };
  } catch {
    return { folded: defaults, byProject: false, pins: [] };
  }
}

function isSnoozed(c: CaseSummary) {
  return Boolean(c.snoozedUntil && Date.parse(c.snoozedUntil) > Date.now());
}

function sectionFor(c: CaseSummary, byProject: boolean) {
  if (c.archived) return "Archived";
  if (isSnoozed(c)) return "Snoozed";
  if (c.status === "Settled") return "Settled";
  if (c.pinned) return "Pinned";
  if (c.status === "Working" || c.running || c.needsApproval) return "Working";
  if (byProject) return `project:${c.projectId || ""}`;
  return c.group ? `group:${c.group}` : "Active";
}

function matchesFilter(c: CaseSummary, filter: Filter) {
  const q = filter.query.trim().toLowerCase();
  return (
    (filter.mode === "All" || c.mode === filter.mode) &&
    (filter.projectId === ALL_FILTER.projectId ||
      (filter.projectId === "UNASSIGNED"
        ? !c.projectId
        : c.projectId === filter.projectId)) &&
    (!q ||
      [
        c.title,
        c.projectName,
        c.group,
        c.profileLabel,
        c.sourceLabel,
        c.mode,
        c.subject,
        c.id,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q))
  );
}

// Unordered sessions retain Studio's recency order. Leave room between explicit
// ranks so subsequent moves normally require just one write.
function rank(c: CaseSummary) {
  return c.order ?? Infinity;
}
type Change = { id: string; patch: Record<string, unknown> };
function moveChanges(rows: CaseSummary[], from: number, to: number): Change[] {
  if (from === to || from < 0 || to < 0 || to >= rows.length) return [];
  const ordered = [...rows];
  const [moved] = ordered.splice(from, 1);
  ordered.splice(to, 0, moved);
  const prev = to ? rank(ordered[to - 1]) : 0;
  const next = to + 1 < rows.length ? rank(ordered[to + 1]) : Infinity;
  if (Number.isFinite(prev) && next - prev > 1) {
    return [
      {
        id: moved.id,
        patch: {
          order: Number.isFinite(next)
            ? Math.floor((prev + next) / 2)
            : prev + 1024,
        },
      },
    ];
  }
  return ordered.flatMap((c, i) => {
    if (i > to && c.order == null) return [];
    const order = (i + 1) * 1024;
    return c.order === order ? [] : [{ id: c.id, patch: { order } }];
  });
}

type Item = {
  label: string;
  description?: string;
  icon: LucideIcon;
  separate?: boolean;
  danger?: boolean;
  checked?: boolean;
} & ({ run: () => void; children?: never } | { children: Item[]; run?: never });
type Popup = { x: number; y: number; title: string; items: Item[] };

function ActionMenu({ popup, close }: { popup: Popup; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [sub, setSub] = useState<Item>();
  const items = sub?.children ?? popup.items;
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current!;
    function place() {
      el.style.left = `${Math.max(8, Math.min(popup.x, window.innerWidth - el.offsetWidth - 8))}px`;
      el.style.top = `${Math.max(8, Math.min(popup.y, window.innerHeight - el.offsetHeight - 8))}px`;
    }
    place();
    el.scrollTop = 0;
    el.querySelector<HTMLButtonElement>("button[data-item]")?.focus({
      preventScroll: true,
    });
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [popup, sub]);

  function keys(e: KeyboardEvent<HTMLDialogElement>) {
    const buttons = [...e.currentTarget.querySelectorAll("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      Home: 0,
      End: buttons.length - 1,
    }[e.key];
    if (index !== undefined) {
      e.preventDefault();
      buttons[(index + buttons.length) % buttons.length].focus();
    } else if (
      e.key === "ArrowRight" &&
      buttons[at]?.hasAttribute("aria-haspopup")
    ) {
      buttons[at].click();
    } else if (sub && (e.key === "ArrowLeft" || e.key === "Escape")) {
      e.preventDefault();
      setSub(undefined);
    }
  }

  return (
    <dialog
      ref={ref}
      className="nav-menu"
      aria-label={popup.title}
      onKeyDown={keys}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.currentTarget === e.target) close();
      }}
    >
      <div role="menu" aria-label={sub?.label ?? popup.title}>
        {sub ? (
          <button
            type="button"
            role="menuitem"
            className="nav-back"
            onClick={() => setSub(undefined)}
          >
            <ArrowLeft size={14} />
            {sub.label}
          </button>
        ) : (
          <div className="nav-menu-title truncate">{popup.title}</div>
        )}
        {items.map((item, i) => (
          <div role="presentation" key={i}>
            {item.separate && <div role="separator" />}
            <button
              type="button"
              role="menuitem"
              data-item
              className={item.danger ? "nav-danger" : undefined}
              aria-haspopup={item.children ? "menu" : undefined}
              aria-label={item.label}
              aria-description={item.description}
              title={
                item.description
                  ? `${item.label} — ${item.description}`
                  : item.label
              }
              onClick={() => {
                if (item.children) setSub(item);
                else {
                  close();
                  item.run();
                }
              }}
            >
              <item.icon size={15} />
              <span className="truncate grow">
                {item.label}
                {item.description && (
                  <small className="truncate">{item.description}</small>
                )}
              </span>
              {item.children && <ChevronRight size={13} />}
              {item.checked && <Check className="teal" size={14} />}
            </button>
          </div>
        ))}
      </div>
    </dialog>
  );
}

type EditRequest = {
  title: string;
  value?: string;
  limit?: number;
  inputLabel?: string;
  validate?: (value: string) => string | undefined;
  message?: string;
  action?: string;
  danger?: boolean;
  save: (text: string) => void;
};

function Editor({
  request,
  close,
}: {
  request: EditRequest;
  close: () => void;
}) {
  const [text, setText] = useState(request.value ?? "");
  const input = useRef<HTMLInputElement>(null);
  const error = request.validate?.(text.trim());
  const invalid = request.value !== undefined && (!text.trim() || !!error);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <Modal title={request.title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (invalid) return;
          close();
          request.save(text.trim());
        }}
      >
        {request.message && <p className="nav-message">{request.message}</p>}
        {request.value !== undefined && (
          <input
            ref={input}
            aria-label={request.inputLabel ?? request.title}
            placeholder={request.inputLabel}
            autoComplete="off"
            aria-invalid={!!error}
            aria-describedby={error ? "nav-editor-error" : undefined}
            value={text}
            maxLength={request.limit}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {error && (
          <p className="nav-danger" id="nav-editor-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="ghost-btn" onClick={close}>
            Cancel
          </button>
          <button
            className={request.danger ? "ghost-btn nav-danger" : "primary"}
            disabled={invalid}
          >
            {request.action || "Save"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function ModeFilter({
  filter,
  setFilter,
}: Pick<Props, "filter" | "setFilter">) {
  return (
    <div
      role="group"
      aria-label="Filter by mode"
      aria-description="Use the left and right arrow keys to change mode."
      className="rail-modes"
    >
      {modes.map((mode, index) => (
        <button
          key={mode}
          type="button"
          data-mode={mode}
          aria-pressed={filter.mode === mode}
          tabIndex={filter.mode === mode ? 0 : -1}
          onClick={() => setFilter({ ...filter, mode })}
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const next = {
              ArrowLeft: (index + modes.length - 1) % modes.length,
              ArrowRight: (index + 1) % modes.length,
              Home: 0,
              End: modes.length - 1,
            }[e.key];
            if (next === undefined) return;
            e.preventDefault();
            e.currentTarget.parentElement
              ?.querySelectorAll("button")
              [next]?.focus();
            setFilter({ ...filter, mode: modes[next] });
          }}
        >
          {mode === "Red" ? (
            <DrostRedMark size={10} />
          ) : mode === "Blue" ? (
            <DrostBlueMark size={10} />
          ) : mode === "Coding" ? (
            <DrostCodingMark size={10} />
          ) : null}
          {modeName(mode)}
        </button>
      ))}
    </div>
  );
}

function snoozedLabel(c: CaseSummary) {
  if (!isSnoozed(c)) return;
  return `Until ${new Date(c.snoozedUntil!).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

function isLiveWorkingCase(c: CaseSummary) {
  return (
    !c.archived &&
    !isSnoozed(c) &&
    (c.running || c.status === "Working" || Boolean(c.needsApproval))
  );
}

function formatWorkingElapsed(
  startedAt: string | null | undefined,
  fallbackAt: string,
  nowMs: number,
): string {
  const ts = Date.parse(startedAt || fallbackAt);
  if (!Number.isFinite(ts)) return "1s";
  const sec = Math.max(1, Math.floor((nowMs - ts) / 1000));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

function SessionLabel({
  c,
  selected,
  selecting,
  nowMs,
}: {
  c: CaseSummary;
  section: string;
  selected: boolean;
  selecting: boolean;
  nowMs: number;
}) {
  const folderName =
    c.mode === "Coding"
      ? (c.workspacePath || c.sourceLabel)
          .replace(/[/\\]+$/, "")
          .split(/[/\\:]/)
          .pop() || "workspace"
      : c.mode === "Blue"
        ? c.sourceLabel.replace(/^Telemetry · /, "")
        : c.subject;
  const scopeName = c.projectName || folderName || modeName(c.mode);
  const isRemote = Boolean(c.machineId && c.machineId !== "local");
  const hostName = isRemote
    ? c.machineLabel || "Remote SSH"
    : "Local Machine";
  const status = c.needsApproval
    ? "Needs approval"
    : c.running
      ? "Running"
      : c.queuedCount
        ? `${c.queuedCount} queued`
        : c.draftPresent
          ? "Draft"
          : c.lastStatus === "failed"
            ? "Failed"
            : "";
  const snoozed = snoozedLabel(c);

  return (
    <>
      <span className="session-meta-top">
        {selecting ? (
          selected ? (
            <SquareCheck size={13} className="teal" />
          ) : (
            <Square size={13} />
          )
        ) : (
          <Tile name={scopeName} />
        )}
        <span className="session-scope truncate">{scopeName}</span>
        {c.pinned && <Pin size={10} aria-label="Pinned" className="teal" />}
        {c.unread && <i role="img" aria-label="Unread" className="dot" />}
        {c.running || c.status === "Working" ? (
          <span className="nav-working-badge" aria-label="Working">
            <svg
              className="nav-working-ring"
              viewBox="0 0 16 16"
              width="11.5"
              height="11.5"
              aria-hidden="true"
            >
              <circle
                cx="8"
                cy="8"
                r="5.75"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeDasharray="3.1 3.1"
              />
            </svg>
            <span>
              Working{" "}
              {formatWorkingElapsed(c.runningStartedAt, c.updatedAt, nowMs)}
            </span>
          </span>
        ) : (
          <small className="nav-age">{formatAge(c.updatedAt)}</small>
        )}
      </span>
      <span className="session-top">
        <strong className="grow truncate">{c.title}</strong>
      </span>
      <span className="sub" id={`session-detail-${c.id}`}>
        {c.unread && <span className="nav-sr-only">Unread</span>}
        {isRemote ? (
          <Server size={12} className="session-host-icon teal" />
        ) : (
          <Laptop size={12} className="session-host-icon" />
        )}
        {status ? (
          <span
            className="nav-status"
            data-state={
              c.needsApproval || status === "Failed"
                ? "warning"
                : c.running
                  ? "running"
                  : "idle"
            }
          >
            {status}
          </span>
        ) : null}
        <span className="grow truncate" title={snoozed || `${hostName} · ${scopeName}`}>
          {snoozed || `${hostName}${c.runCount ? ` (${c.runCount})` : ""}`}
        </span>
        {c.parentId && <GitBranch size={11} aria-label="Branch" />}
        {c.muted && <BellOff size={11} aria-label="Muted" />}
        {c.mode !== "Coding" && (
          <small className="code">E{c.currentRevision}</small>
        )}
        <DrostModeMark mode={c.mode} size={13} />
      </span>
    </>
  );
}

type Notice = { text: string; error?: boolean; undo?: Change[] };
function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Could not complete the action.";
}

export function Sidebar({
  projects,
  cases,
  activeCaseId,
  onSettingsPage,
  creatingNew,
  selectCase,
  newSession,
  createProject,
  filter,
  setFilter,
  openFilterModal,
  openSettings,
  openUsage,
  hasLiveProvider,
  searchRef,
  hide,
  onPatch,
  onAction,
  onRefresh,
  onPalette,
  canBack = false,
  canForward = false,
  onBack,
  onForward,
}: Props) {
  const { shortcuts } = usePreferences();
  const paletteKey = shortcutLabel(shortcuts.search);
  const newKey = shortcutLabel(shortcuts.new);
  const [view, setView] = useState(readView);
  const [savedViews, setSavedViews] = useState(readSavedViews);
  const [projectDraft, setProjectDraft] = useState<string | null>(null);
  const [menu, setMenu] = useState<Popup>();
  const [editor, setEditor] = useState<EditRequest>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [selection, setSelection] = useState(new Set<string>());
  const anchor = useRef<string | null>(null);
  const railRef = useRef<HTMLElement>(null);
  const nav = useRef<HTMLElement>(null);
  const drag = useRef<CaseSummary | null>(null);
  const [drop, setDrop] = useState("");
  const [, tick] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now);
  const hasWorking = cases.some(
    (c) => !c.archived && (c.running || c.status === "Working"),
  );

  useEffect(() => {
    if (!hasWorking) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasWorking]);

  useEffect(() => {
    try {
      localStorage.setItem(viewKey, JSON.stringify(view));
    } catch {
      /* Storage is optional. */
    }
  }, [view]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(
      () => setNotice(undefined),
      notice.undo || notice.error ? 10000 : 3200,
    );
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    setSelection(new Set());
    anchor.current = null;
  }, [filter.projectId, filter.mode, filter.query, view.byProject]);

  const filtering =
    filter.mode !== "All" ||
    filter.projectId !== ALL_FILTER.projectId ||
    Boolean(filter.query.trim());
  const pinned = (id: string) => view.pins.includes(id);
  const projectList = [...projects].sort(
    (a, b) => Number(pinned(b.id)) - Number(pinned(a.id)),
  );
  const projectCounts = new Map<string, number>();
  const sections = new Map<string, CaseSummary[]>();
  const workingShelfCases = cases
    .filter(isLiveWorkingCase)
    .sort((a, b) => rank(a) - rank(b));
  let count = 0;
  for (const c of cases) {
    if (c.projectId)
      projectCounts.set(c.projectId, (projectCounts.get(c.projectId) ?? 0) + 1);
    const liveWorking = isLiveWorkingCase(c);
    if (!matchesFilter(c, filter)) continue;
    if (!liveWorking) count++;
    else if (filtering) count++;
    if (liveWorking) continue;
    const key = sectionFor(c, view.byProject && projects.length > 0);
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key)!.push(c);
  }
  const projectKeys = new Set(projectList.map((p) => `project:${p.id}`));
  // A refresh may deliver a session before its project. Never drop its row.
  for (const key of sections.keys()) {
    if (key.startsWith("project:")) projectKeys.add(key);
  }
  const sectionKeys = [
    "Pinned",
    "Working",
    ...projectKeys,
    ...[...sections.keys()].filter((k) => k.startsWith("group:")).sort(),
    "Active",
    "Settled",
    "Snoozed",
    "Archived",
  ].filter((k) => sections.has(k));
  const collapsed = (key: string) => !filtering && view.folded[key];
  const workingShelfFolded = Boolean(view.folded.WorkingShelf);
  for (const rows of sections.values()) rows.sort((a, b) => rank(a) - rank(b));
  const visible = [
    ...sectionKeys.flatMap((k) => (collapsed(k) ? [] : sections.get(k)!)),
    ...(workingShelfFolded ? [] : workingShelfCases),
  ];
  const selected = visible.filter((c) => selection.has(c.id));
  const selecting = selected.length > 0;

  function fold(key: string, value = !view.folded[key]) {
    setView((prev) => ({ ...prev, folded: { ...prev.folded, [key]: value } }));
  }
  const lastActive = useRef<string | null>(null);
  useEffect(() => {
    if (lastActive.current === activeCaseId) return;
    const c = cases.find((c) => c.id === activeCaseId);
    if (!c || creatingNew || onSettingsPage) return;
    if (isLiveWorkingCase(c)) {
      if (view.folded.WorkingShelf) {
        fold("WorkingShelf", false);
        return;
      }
    } else {
      const key = sectionFor(c, view.byProject && projects.length > 0);
      if (view.folded[key] && !filtering) {
        fold(key, false);
        return;
      }
    }
    lastActive.current = activeCaseId;
    railRef.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest" });
  }, [
    activeCaseId,
    cases,
    view,
    projects.length,
    filtering,
    creatingNew,
    onSettingsPage,
  ]);

  function showMenu(
    e: MouseEvent | KeyboardEvent,
    title: string,
    items: Item[],
  ) {
    e.preventDefault();
    if (busy) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pointer =
      e.type === "contextmenu" && "clientX" in e && (e.clientX || e.clientY);
    setMenu({
      title,
      items,
      x: pointer ? e.clientX : rect.right - 12,
      y: pointer ? e.clientY : rect.bottom + 3,
    });
  }

  function projectLabel(id: string) {
    if (id === ALL_FILTER.projectId) return "All projects";
    if (id === "UNASSIGNED") return "Unassigned";
    return projects.find((p) => p.id === id)?.name;
  }
  function describeFilter(f: Filter) {
    return [
      f.mode === "All" ? "All modes" : modeName(f.mode),
      projectLabel(f.projectId) ?? "Missing project",
      f.query.trim() && `“${f.query.trim()}”`,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  // Prefer the recalled name if two views describe the same filters.
  const currentView =
    savedViews.find((v) => v.filter === filter) ??
    savedViews.find(
      ({ filter: f }) =>
        f.projectId === filter.projectId &&
        f.mode === filter.mode &&
        f.query.trim() === filter.query.trim(),
    );

  function storeViews(next: SavedView[]) {
    try {
      if (next.length)
        localStorage.setItem(savedViewsKey, JSON.stringify(next));
      else localStorage.removeItem(savedViewsKey);
      setSavedViews(next);
    } catch {
      setNotice({
        error: true,
        text: "Could not update saved views. Check local storage.",
      });
    }
  }
  function nameView(existing?: SavedView) {
    const snapshot = existing?.filter ?? {
      mode: filter.mode,
      projectId: filter.projectId,
      query: filter.query.trim(),
    };
    if (!existing && savedViews.length >= viewLimit) {
      setNotice({
        error: true,
        text: `Remove a view before saving more than ${viewLimit}.`,
      });
      return;
    }
    if (!validFilter(snapshot)) {
      setNotice({
        error: true,
        text: `Use a valid project and a search of at most ${queryLimit} characters.`,
      });
      return;
    }
    setEditor({
      title: existing ? "Rename view" : "Save current view",
      value: existing?.name ?? "",
      inputLabel: "View name",
      limit: nameLimit,
      message: `Store on this device: ${describeFilter(snapshot)}`,

      validate: (name) =>
        savedViews.some(
          (v) => v !== existing && v.name.toLowerCase() === name.toLowerCase(),
        )
          ? "Choose a different name. A view with this name already exists."
          : undefined,
      save: (name) =>
        storeViews(
          existing
            ? savedViews.map((v) => (v === existing ? { ...v, name } : v))
            : [{ name, filter: snapshot }, ...savedViews],
        ),
    });
  }
  function removeView(view: SavedView) {
    setEditor({
      title: "Remove view?",
      message: `Remove “${view.name}” from this device? Sessions won’t change.`,
      action: "Remove",
      danger: true,
      save: () => storeViews(savedViews.filter((v) => v !== view)),
    });
  }
  function viewsMenu(e: MouseEvent | KeyboardEvent) {
    const list = (pick: (view: SavedView) => void) =>
      savedViews.map((v, i) => ({
        label: v.name,
        separate: !i,
        description: describeFilter(v.filter),
        icon: Bookmark,
        checked: currentView === v,
        run: () => pick(v),
      }));
    const items: Item[] = [
      {
        label: "Save current view…",
        icon: BookmarkPlus,
        run: () => nameView(),
      },
    ];
    if (savedViews.length) {
      items.push(
        ...list(({ filter }) => {
          // Never fall back to all projects when a saved scope disappears.
          if (projectLabel(filter.projectId) === undefined) {
            setNotice({
              error: true,
              text: "The project for this view is no longer available.",
            });
            return;
          }
          setFilter(filter);
        }),
        {
          label: "Rename view",
          icon: Pencil,
          separate: true,
          children: list(nameView),
        },
        { label: "Remove view", icon: Trash2, children: list(removeView) },
      );
    }
    showMenu(e, "Saved views", items);
  }

  // Apply in order: onPatch may refresh the whole workspace. A partial failure
  // must not cause Undo to restore sessions that were already archived.
  async function apply(changes: Change[], archive?: boolean) {
    if (busy || !changes.length) return;
    setBusy(true);
    setSelection(new Set());
    setNotice(undefined);
    const undo: Change[] = [];
    let failures = 0;
    let error = "";
    for (const { id, patch } of changes) {
      try {
        await onPatch(id, patch);
        if (archive !== undefined)
          undo.push({ id, patch: { archived: !archive } });
      } catch (err) {
        failures++;
        error = errorText(err);
      }
    }
    setBusy(false);
    if (failures)
      setNotice({
        text:
          changes.length === 1
            ? error
            : `${failures} of ${changes.length} failed. ${error}`,
        error: true,
        undo,
      });
    else if (undo.length)
      setNotice({
        text: `${archive ? "Archived" : "Restored"} ${undo.length} session${undo.length === 1 ? "" : "s"}`,
        undo,
      });
    else if (changes.length > 1)
      setNotice({ text: `Updated ${changes.length} sessions` });
  }

  function patchRows(rows: CaseSummary[], patch: Record<string, unknown>) {
    // Even a redundant projectId patch resets the session's runtime grants.
    const changed = rows.filter(
      (c) => !("projectId" in patch) || c.projectId !== patch.projectId,
    );
    void apply(changed.map((c) => ({ id: c.id, patch })));
  }
  function rename(c: CaseSummary) {
    setEditor({
      title: "Rename session",
      value: c.title,
      limit: 120,
      save: (title) => patchRows([c], { title }),
    });
  }
  async function copyIds(rows: CaseSummary[]) {
    try {
      await navigator.clipboard.writeText(rows.map((c) => c.id).join("\n"));
      setNotice({
        text: rows.length > 1 ? "Session IDs copied" : "Session ID copied",
      });
    } catch {
      setNotice({ text: "Could not copy to clipboard.", error: true });
    }
  }

  function sessionMenu(e: MouseEvent | KeyboardEvent, rows: CaseSummary[]) {
    const c = rows[0];
    const one = rows.length === 1;
    const patch = (values: Record<string, unknown>) => patchRows(rows, values);
    const allPinned = rows.every((c) => c.pinned);
    const read = rows.some((c) => c.unread);
    const muted = rows.every((c) => c.muted);
    const settled = rows.every((c) => c.status === "Settled");
    const archive = rows.some((c) => !c.archived);
    const groups = [
      ...new Set(cases.map((c) => c.group || "").filter(Boolean)),
    ].sort();
    const snooze = (days: number) => {
      const until = new Date();
      if (days) {
        until.setDate(until.getDate() + days);
        until.setHours(9, 0, 0, 0);
      } else until.setTime(until.getTime() + 3600000);
      patch({ snoozedUntil: until.toISOString() });
    };
    const options: Item[] = [];
    if (one) {
      options.push(
        { label: "Rename session", icon: Pencil, run: () => rename(c) },
        {
          label: "Regenerate title",
          icon: Sparkles,
          run: () => onAction(c.id, "retitle"),
        },
        {
          label: "New independent conversation",
          icon: MessageSquarePlus,
          run: () => onAction(c.id, "thread"),
          separate: true,
        },
        {
          label: "Branch conversation",
          icon: GitBranch,
          run: () => onAction(c.id, "branch"),
        },
        {
          label: "Compare conversations",
          icon: GitCompare,
          run: () => onAction(c.id, "compare"),
        },
      );
    }
    options.push(
      {
        label: allPinned ? "Unpin" : "Pin",
        icon: allPinned ? PinOff : Pin,
        run: () => patch({ pinned: !allPinned }),
        separate: one,
      },
      {
        label: read ? "Mark as read" : "Mark as unread",
        icon: read ? MailOpen : Mail,
        run: () => patch({ unread: !read }),
      },
      {
        label: settled ? "Reopen" : "Settle",
        icon: settled ? CircleDashed : CircleCheck,
        run: () => patch({ status: settled ? "Active" : "Settled" }),
      },
      {
        label: "Snooze",
        icon: Clock,
        children: [
          { label: "For an hour", icon: Clock, run: () => snooze(0) },
          { label: "Tomorrow at 9 AM", icon: Clock, run: () => snooze(1) },
          { label: "In a week at 9 AM", icon: Clock, run: () => snooze(7) },
        ],
      },
    );
    if (rows.some(isSnoozed))
      options.push({
        label: "Unsnooze",
        icon: AlarmClock,
        run: () => patch({ snoozedUntil: null }),
      });
    options.push(
      {
        label: muted ? "Unmute" : "Mute",
        icon: muted ? Bell : BellOff,
        run: () => patch({ muted: !muted }),
      },
      {
        label: "Group",
        icon: Tag,
        separate: true,
        children: [
          {
            label: "New group…",
            icon: Plus,
            run: () =>
              setEditor({
                title: "New group",
                value: "",
                limit: 60,
                save: (group) => patch({ group }),
              }),
          },
          {
            label: "No group",
            icon: Tag,
            checked: rows.every((c) => !c.group),
            run: () => patch({ group: "" }),
          },
          ...groups.map((group) => ({
            label: group,
            icon: Tag,
            checked: rows.every((c) => c.group === group),
            run: () => patch({ group }),
          })),
        ],
      },
      {
        label: "Move to project",
        icon: FolderInput,
        children: [
          {
            label: "Unassigned",
            icon: Folder,
            checked: rows.every((c) => !c.projectId),
            run: () => patch({ projectId: null }),
          },
          ...projectList.map((p) => ({
            label: p.name,
            icon: Folder,
            checked: rows.every((c) => c.projectId === p.id),
            run: () => patch({ projectId: p.id }),
          })),
        ],
      },
      {
        label: archive ? "Archive" : "Restore",
        icon: archive ? Archive : ArchiveRestore,
        run: () =>
          void apply(
            rows
              .filter((c) => !!c.archived !== archive)
              .map((c) => ({ id: c.id, patch: { archived: archive } })),
            archive,
          ),
      },
      {
        label: one ? "Copy session ID" : "Copy session IDs",
        icon: Copy,
        run: () => void copyIds(rows),
        separate: true,
      },
    );
    if (one) {
      options.push({
        label: "Export",
        icon: Download,
        run: () => onAction(c.id, "export"),
      });
      if (!selecting)
        options.push({
          label: "Select sessions",
          icon: ListChecks,
          run: () => toggle(c),
        });
    }
    showMenu(e, one ? c.title : `${rows.length} selected`, options);
  }

  async function projectAction(work: () => Promise<void>) {
    try {
      await work();
    } catch (err) {
      setNotice({ text: errorText(err), error: true });
    }
  }
  function submitProject() {
    const clean = projectDraft?.trim();
    setProjectDraft(null);
    if (clean) void projectAction(() => createProject(clean));
  }
  function projectMenu(e: MouseEvent | KeyboardEvent, p: Project) {
    const pin = !pinned(p.id);
    const others = view.pins.filter((id) => id !== p.id);
    const nonempty = projectCounts.has(p.id);
    showMenu(e, p.name, [
      {
        label: "New session here",
        icon: SquarePen,
        run: () => newSession(p.id),
      },
      {
        label: pin ? "Pin project" : "Unpin project",
        icon: pin ? Pin : PinOff,
        run: () =>
          setView((prev) => ({
            ...prev,
            pins: pin ? [p.id, ...others] : others,
          })),
      },
      {
        label: "Rename project",
        icon: Pencil,
        run: () =>
          setEditor({
            title: "Rename project",
            value: p.name,
            limit: 64,
            save: (name) =>
              void projectAction(async () => {
                await studio.renameProject(p.id, name);
                await onRefresh();
              }),
          }),
      },
      {
        label: "Delete project",
        icon: Trash2,
        danger: true,
        separate: true,
        run: () =>
          setEditor(
            nonempty
              ? {
                  title: "Project contains sessions",
                  message: `Move all sessions out of “${p.name}” before deleting it, including archived sessions.`,
                  action: "Show sessions",
                  save: () => setFilter({ ...ALL_FILTER, projectId: p.id }),
                }
              : {
                  title: "Delete project?",
                  message: `“${p.name}” will be permanently removed.`,
                  action: "Delete project",
                  danger: true,
                  save: () =>
                    void projectAction(async () => {
                      await studio.deleteProject(p.id);
                      if (filter.projectId === p.id)
                        setFilter({
                          ...filter,
                          projectId: ALL_FILTER.projectId,
                        });
                      setView((prev) => ({ ...prev, pins: others }));
                      await onRefresh();
                    }),
                },
          ),
      },
    ]);
  }

  function toggle(c: CaseSummary, range = false) {
    const next = new Set(selected.map((c) => c.id));
    const from = visible.findIndex(
      (item) => item.id === (anchor.current || activeCaseId),
    );
    if (range && from >= 0) {
      const to = visible.indexOf(c);
      visible
        .slice(Math.min(from, to), Math.max(from, to) + 1)
        .forEach((item) => next.add(item.id));
    } else {
      anchor.current = c.id;
      if (next.has(c.id)) next.delete(c.id);
      else next.add(c.id);
    }
    setSelection(next);
  }
  function selectAll() {
    setSelection(new Set(visible.map((c) => c.id)));
  }
  function clearSelection() {
    setSelection(new Set());
    anchor.current = null;
  }
  function rowKeys(e: KeyboardEvent, c: CaseSummary, rows: CaseSummary[]) {
    if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
      sessionMenu(e, selection.has(c.id) ? selected : [c]);
    } else if (e.key === "F2") {
      e.preventDefault();
      rename(c);
    } else if (e.key === " " && !e.repeat) {
      e.preventDefault();
      toggle(c, e.shiftKey);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const direction = e.key === "ArrowUp" ? -1 : 1;
      if (e.altKey) {
        const i = rows.indexOf(c);
        void apply(moveChanges(rows, i, i + direction));
      } else {
        const i = visible.indexOf(c) + direction;
        if (i < 0) searchRef.current?.focus();
        else if (visible[i]) {
          if (e.shiftKey) {
            anchor.current ??= c.id;
            toggle(visible[i], true);
          }
          (railRef.current || nav.current)
            ?.querySelectorAll<HTMLButtonElement>("button.session")
            [i]?.focus();
        }
      }
    }
  }

  function renderRow(c: CaseSummary, rows: CaseSummary[], section: string) {
    const checked = selection.has(c.id);
    const current = !onSettingsPage && !creatingNew && activeCaseId === c.id;
    const actions = (e: MouseEvent) => sessionMenu(e, checked ? selected : [c]);
    function dropAfter(e: DragEvent) {
      const rect = e.currentTarget.getBoundingClientRect();
      const delta = e.clientY - rect.top - rect.height / 2;
      // Center-to-center drops should move the source into the target's slot.
      return Math.abs(delta) < 3
        ? rows.findIndex((r) => r.id === drag.current?.id) < rows.indexOf(c)
        : delta > 0;
    }
    function dragOver(e: DragEvent) {
      const source = drag.current;
      if (
        !source ||
        source.id === c.id ||
        !rows.some((r) => r.id === source.id)
      )
        return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const after = dropAfter(e);
      setDrop(`${after ? "after" : "before"}:${c.id}`);
    }
    return (
      <div
        key={c.id}
        className="nav-row"
        onContextMenu={actions}
        data-drop={
          drop === `after:${c.id}`
            ? "after"
            : drop === `before:${c.id}`
              ? "before"
              : undefined
        }
        onDragOver={dragOver}
        onDragLeave={(e) => {
          if (
            !(e.relatedTarget instanceof Node) ||
            !e.currentTarget.contains(e.relatedTarget)
          )
            setDrop("");
        }}
        onDrop={(e) => {
          if (!drag.current) return;
          e.preventDefault();
          const from = rows.findIndex((r) => r.id === drag.current?.id);
          const at = rows.indexOf(c);
          const after = dropAfter(e);
          if (from !== at)
            void apply(
              moveChanges(rows, from, at + Number(after) - Number(from < at)),
            );
          setDrop("");
        }}
      >
        <button
          type="button"
          className="session"
          title={c.title}
          aria-label={c.title}
          aria-describedby={`session-detail-${c.id}`}
          aria-current={current ? "page" : undefined}
          aria-pressed={selecting ? checked : undefined}
          aria-keyshortcuts="Shift+F10 F2 Alt+ArrowUp Alt+ArrowDown"
          draggable={!selecting && !busy}
          onDragStart={(e) => {
            drag.current = c;
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("application/x-drost-session", c.id);
          }}
          onDragEnd={() => {
            drag.current = null;
            setDrop("");
          }}
          onKeyDown={(e) => rowKeys(e, c, rows)}
          onClick={(e) => {
            if (selecting || e.ctrlKey || e.metaKey || e.shiftKey)
              toggle(c, e.shiftKey);
            else {
              anchor.current = c.id;
              selectCase(c.id);
            }
          }}
        >
          <SessionLabel
            c={c}
            selected={checked}
            selecting={selecting}
            section={section}
            nowMs={nowMs}
          />
        </button>
        <button
          type="button"
          className="icon tiny-icon nav-more"
          aria-haspopup="menu"
          title="Session actions"
          aria-label={`Session actions for ${c.title}`}
          onClick={actions}
        >
          <Ellipsis size={16} />
        </button>
      </div>
    );
  }

  function renderProject(p: Project) {
    const active = filter.projectId === p.id;
    const n = projectCounts.get(p.id);
    return (
      <div
        key={p.id}
        className="nav-project"
        onContextMenu={(e) => projectMenu(e, p)}
        data-drop={drop === `project:${p.id}` || undefined}
        onDragOver={(e) => {
          if (!drag.current || drag.current.projectId === p.id) return;
          e.preventDefault();
          setDrop(`project:${p.id}`);
        }}
        onDragLeave={() => setDrop("")}
        onDrop={(e) => {
          e.preventDefault();
          if (drag.current && drag.current.projectId !== p.id)
            patchRows([drag.current], { projectId: p.id });
          setDrop("");
        }}
      >
        <button
          type="button"
          className={`proj-chip ${active ? "active" : ""}`}
          aria-pressed={active}
          title={`Filter by ${p.name}`}
          aria-keyshortcuts="Shift+F10"
          onKeyDown={(e) => {
            if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu")
              projectMenu(e, p);
          }}
          onClick={() =>
            setFilter({
              ...filter,
              projectId: active ? ALL_FILTER.projectId : p.id,
            })
          }
        >
          {pinned(p.id) ? (
            <Pin size={13} className="teal" aria-label="Pinned" />
          ) : (
            <Folder size={14} />
          )}
          <span className="grow truncate">{p.name}</span>
          <small>{n ?? 0}</small>
        </button>
        <button
          type="button"
          className="icon nav-more"
          aria-label={`Project actions for ${p.name}`}
          aria-haspopup="menu"
          title="Project actions"
          onClick={(e) => projectMenu(e, p)}
        >
          <Ellipsis size={13} />
        </button>
      </div>
    );
  }

  return (
    <aside
      ref={railRef}
      className="rail"
      aria-label="Workspace navigation"
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement || menu || editor) return;
        if (e.key === "Escape" && selecting) {
          e.stopPropagation();
          clearSelection();
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          selectAll();
        }
      }}
    >
      <header className="mast">
        <IconButton label="Hide sidebar" icon={PanelLeftClose} action={hide} />
        <Logo />
        {onBack && onForward && (
          <div className="rail-history">
            <IconButton
              icon={ArrowLeft}
              label="Back"
              disabled={!canBack}
              action={onBack}
            />
            <IconButton
              icon={ArrowRight}
              label="Forward"
              disabled={!canForward}
              action={onForward}
            />
          </div>
        )}
      </header>
      <div className="find">
        <div className="search">
          <Search size={13.5} />
          <input
            ref={searchRef}
            type="text"
            aria-label="Search sessions"
            title="↓ First session · Alt+↓ Saved views"
            aria-description="Down arrow focuses the first session. Alt and down arrow opens saved views."
            aria-keyshortcuts="Alt+ArrowDown"
            placeholder="Search"
            autoComplete="off"
            spellCheck={false}
            value={filter.query}
            onChange={(e) => setFilter({ ...filter, query: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") {
                if (e.altKey) return viewsMenu(e);
                e.preventDefault();
                (railRef.current || nav.current)
                  ?.querySelector<HTMLButtonElement>(".session")
                  ?.focus();
              }
              if (e.key === "Enter" && visible[0]) selectCase(visible[0].id);
            }}
          />
          {filter.query && (
            <IconButton
              label="Clear search"
              icon={X}
              action={() => {
                setFilter({ ...filter, query: "" });
                searchRef.current?.focus();
              }}
            />
          )}
        </div>
        <IconButton
          label="Filter sessions"
          icon={ListFilter}
          action={openFilterModal}
          active={filtering}
        />
        <button
          type="button"
          className="icon nav-new-icon"
          aria-label="New session"
          title={newKey ? `New session (${newKey})` : "New session"}
          data-active={(creatingNew && !onSettingsPage) || undefined}
          onClick={() => newSession()}
        >
          <SquarePen size={15} />
        </button>
      </div>
      <ModeFilter filter={filter} setFilter={setFilter} />

      {(projects.length > 0 || projectDraft !== null) && (
        <div className="rail-projects">
          <div className="rail-section-head">
            {projects.length > 0 && (
              <>
                <button
                  type="button"
                  className="section-toggle"
                  aria-expanded={!view.folded.Projects}
                  onClick={() => fold("Projects")}
                >
                  {view.folded.Projects ? (
                    <ChevronRight size={12} />
                  ) : (
                    <ChevronDown size={12} />
                  )}
                  <span>Projects</span>
                </button>
                <div className="grow" />
                <button
                  type="button"
                  className="icon tiny-icon"
                  aria-label="Group by project"
                  aria-pressed={view.byProject}
                  title={
                    view.byProject ? "Show session groups" : "Group by project"
                  }
                  onClick={() => setView({ ...view, byProject: !view.byProject })}
                >
                  {view.byProject ? (
                    <List size={14} className="teal" />
                  ) : (
                    <Folders size={14} />
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              className="icon tiny-icon"
              aria-label="Create project"
              title="New project"
              onClick={() => {
                fold("Projects", false);
                setProjectDraft("");
              }}
            >
              <FolderPlus size={14} />
            </button>
          </div>
          {projectDraft !== null && (
            <form
              className="new-proj-form"
              onSubmit={(e) => {
                e.preventDefault();
                submitProject();
              }}
            >
              <input
                autoFocus
                type="text"
                aria-label="New project name"
                placeholder="Project name…"
                maxLength={64}
                value={projectDraft}
                onChange={(e) => setProjectDraft(e.target.value)}
                onBlur={submitProject}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setProjectDraft(null);
                  }
                }}
              />
            </form>
          )}
          {!view.folded.Projects && projects.length > 0 && (
            <div
              className="project-chips"
              role="group"
              aria-label="Filter by project"
            >
              <button
                type="button"
                className={`proj-chip nav-all-projects ${filter.projectId === ALL_FILTER.projectId ? "active" : ""}`}
                aria-pressed={filter.projectId === ALL_FILTER.projectId}
                onClick={() =>
                  setFilter({ ...filter, projectId: ALL_FILTER.projectId })
                }
              >
                <Folders size={14} />
                <span className="grow truncate">All projects</span>
                {filter.projectId === ALL_FILTER.projectId && <Check size={13} />}
              </button>
              {projectList.map(renderProject)}
            </div>
          )}
        </div>
      )}
      {currentView && (
        <div className="rail-section-head rail-session-head">
          <button
            type="button"
            className="nav-views"
            aria-haspopup="menu"
            aria-expanded={menu?.title === "Saved views"}
            aria-label="Saved views"
            data-active="true"
            onClick={viewsMenu}
          >
            <Bookmark size={12} />
            <span className="truncate">{currentView.name}</span>
            <ChevronDown size={11} />
          </button>
        </div>
      )}
      {filtering && (
        <button
          type="button"
          className="filter-summary"
          title={describeFilter(filter)}
          onClick={() => setFilter(ALL_FILTER)}
        >
          <span className="grow truncate">
            {count} {count === 1 ? "session" : "sessions"}
            {filter.projectId !== ALL_FILTER.projectId &&
              ` · ${projectLabel(filter.projectId) ?? "Missing project"}`}
          </span>
          Clear filters <X size={12} />
        </button>
      )}
      {selecting && (
        <div className="nav-bulk">
          <IconButton
            icon={selected.length === visible.length ? SquareCheck : Square}
            label="Select all visible sessions"
            action={
              selected.length === visible.length ? clearSelection : selectAll
            }
          />
          <button
            type="button"
            className="grow"
            aria-haspopup="menu"
            aria-label={`Bulk actions for ${selected.length} selected`}
            onClick={(e) => sessionMenu(e, selected)}
          >
            {selected.length} selected <ChevronDown size={14} />
          </button>
          <IconButton
            icon={X}
            label="Clear selection"
            action={clearSelection}
          />
        </div>
      )}
      <nav
        className="sessions"
        aria-label="Sessions"
        aria-busy={busy}
        ref={nav}
      >
        {sectionKeys.map((key) => {
          const rows = sections.get(key)!;
          const project = key.startsWith("project:");
          const label = project
            ? rows[0].projectName || "Unassigned"
            : key.replace(/^group:/, "");
          const hidden = collapsed(key);
          return (
            <section
              key={key}
              className="nav-section"
              data-project={project || undefined}
            >
              {(key !== "Active" ||
                hidden ||
                sectionKeys.some(
                  (k) =>
                    k === "Pinned" ||
                    k.startsWith("group:") ||
                    k.startsWith("project:"),
                )) && (
                <button
                  type="button"
                  className="group"
                  aria-expanded={!hidden}
                  aria-disabled={filtering}
                  tabIndex={filtering ? -1 : 0}
                  onClick={() => {
                    if (!filtering) fold(key);
                  }}
                >
                  {!filtering &&
                    (hidden ? (
                      <ChevronRight size={12} />
                    ) : (
                      <ChevronDown size={12} />
                    ))}
                  {project && rows[0].projectId && <Tile name={label} />}
                  <span className="grow truncate">{label}</span>
                  <small>{rows.length}</small>
                </button>
              )}
              {!hidden && rows.map((c) => renderRow(c, rows, key))}
            </section>
          );
        })}
        {!sections.size && (filtering || !workingShelfCases.length) && (
          <p className="caption empty">
            {cases.length ? "No matching sessions." : "No sessions yet."}
          </p>
        )}
      </nav>
      {workingShelfCases.length > 0 && (
        <section
          className="rail-working-shelf"
          aria-label="Working sessions"
        >
          <button
            type="button"
            className="rail-working-head"
            aria-expanded={!workingShelfFolded}
            onClick={() => fold("WorkingShelf")}
          >
            <span className="grow truncate">Working</span>
            <small>{workingShelfCases.length}</small>
            {workingShelfFolded ? (
              <ChevronRight size={12.5} />
            ) : (
              <ChevronDown size={12.5} />
            )}
          </button>
          {!workingShelfFolded && (
            <div className="rail-working-list">
              {workingShelfCases.map((c) =>
                renderRow(c, workingShelfCases, "Working"),
              )}
            </div>
          )}
        </section>
      )}
      {notice && (
        <div className="nav-notice" role={notice.error ? "alert" : "status"}>
          <span className="grow">{notice.text}</span>
          {!!notice.undo?.length && (
            <button
              type="button"
              className="teal"
              onClick={() => void apply(notice.undo!)}
            >
              Undo
            </button>
          )}
          <IconButton
            icon={X}
            label="Dismiss"
            action={() => setNotice(undefined)}
          />
        </div>
      )}
      {!sections.has("Settled") && (
        <div className="rail-settled-bar" aria-hidden="true">
          <span>Settled</span>
          <span>0</span>
        </div>
      )}
      <footer className="rail-foot">
        <div className="rail-foot-icons">
          <button
            type="button"
            aria-label="Settings"
            title="Settings"
            aria-current={onSettingsPage ? "page" : undefined}
            className={`icon ${onSettingsPage ? "lit active-foot" : ""}`}
            onClick={openSettings}
          >
            <Settings size={15.5} />
            {!hasLiveProvider && (
              <span
                className="setup-dot"
                title="Add a model provider in Settings"
              />
            )}
          </button>
          <button
            type="button"
            className="icon"
            aria-label="New project"
            title="New project"
            onClick={() => {
              fold("Projects", false);
              setProjectDraft("");
            }}
          >
            <GitPullRequest size={15.5} />
          </button>
          <button
            type="button"
            className="icon"
            aria-haspopup="menu"
            aria-expanded={menu?.title === "Saved views"}
            aria-label="Saved views"
            title="Saved views"
            onClick={viewsMenu}
          >
            <CircleDot size={15.5} />
          </button>
          <button
            type="button"
            className="icon"
            aria-label="Usage"
            title={
              paletteKey
                ? `Usage · Command palette (${paletteKey})`
                : "Usage"
            }
            onClick={() => (openUsage ? openUsage() : onPalette())}
          >
            <ChartNoAxesColumn size={15.5} />
          </button>
        </div>
      </footer>
      {menu && <ActionMenu popup={menu} close={() => setMenu(undefined)} />}
      {editor && <Editor request={editor} close={() => setEditor(undefined)} />}
    </aside>
  );
}
