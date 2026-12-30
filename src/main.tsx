import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChevronDown,
  ArrowLeft,
  ArrowRight,
  Bell,
  FileText,
  FolderOpen,
  Laptop,
  Lock,
  Minimize2,
  PanelBottom,
  Plus,
  Server,
  X,
  PanelLeft,
  PanelRight,
  Settings,
  SquarePen,
} from "lucide-react";
import {
  studio,
  describeError,
  type BootstrapPayload,
  type CaseDetail,
  type CaseRun,
  type LiveRunActivity,
  type Mode,
  type PendingPermissionRequest,
  type PermissionModeId,
  type RedSubject,
  type SourceFile,
  type ToolCallRecord,
  type TurnSegment,
  type PlanEntry,
} from "./api";
import { Modal, IconButton, Logo, Tile } from "./Controls";
import { DrostModeMark } from "./DrostMarks";
import type { SelectedModel } from "./ModelPicker";
import { Dialogs, Inspector } from "./Panels";
import { SettingsPage, type SettingsTab } from "./SettingsPage";
import {
  makeDefaultRedAuth,
  makeInitialSetupDraft,
  Setup,
  type SetupDraft,
} from "./Setup";
import { ALL_FILTER, Sidebar, type Filter } from "./Sidebar";
import { Composer, Thread, type DialogTopic } from "./Thread";
import "./brand.css";
import "./studio.css";
import { Catalog } from "./Catalog";
import { ProjectSettings } from "./ProjectSettings";
import { Palette } from "./Palette";
import { FolderBrowserModal } from "./FolderBrowserModal";
import { Files, type FileView } from "./Files";
import {
  FilePreviewDock,
  FilePreviewModal,
  type DockedFileTab,
  type FileOpenRequest,
  type LocalEditorOption,
  type ResolvedFilePayload,
} from "./FilePreview";
import type { FileLinkOpenOptions } from "./FileLinkContext";
import { Review, type ReviewTarget } from "./Review";
import { FieldDock, dockWidth, type DockPage } from "./FieldDock";
import type { SourceRequest } from "./provenance";
import {
  applyPreferences,
  getPreferences,
  shortcutForEvent,
} from "./preferences";
import "./workspace.css";
import "./field.css";
type Surface =
  | "catalog"
  | "projects"
  | "search"
  | "review"
  | "compare"
  | "archive"
  | "inbox"
  | "agents"
  | "reset"
  | "locate"
  | null;
const message = (err: unknown) =>
  describeError(err) || "The operation could not be completed.";

const mac = new URLSearchParams(location.search).get("chrome") === "mac";
const BASE_RAIL_MIN = 13 * 16;
const BASE_RAIL_DEFAULT = 16 * 16;
const MAIN_CONTENT_MIN_WIDTH = 40 * 16;
const FALLBACK_BRAND_WIDTH = mac ? 336 : 256;
const RAIL_COLLAPSE_THRESHOLD = 140;

type SegmentEvent =
  | { kind: "thought" | "text"; delta: string }
  | { kind: "tool"; toolId: string };

function applySegmentEvents(
  current: TurnSegment[] | undefined,
  events: SegmentEvent[],
): TurnSegment[] {
  const next = (current || []).map((s) => ({ ...s }));
  for (const ev of events) {
    if (ev.kind === "thought" || ev.kind === "text") {
      if (!ev.delta) continue;
      const last = next.at(-1);
      if (last && last.kind === ev.kind) {
        last.text += ev.delta;
        continue;
      }
      if (next.length >= 400) {
        const fallback = [...next].reverse().find((s) => s.kind === ev.kind);
        if (fallback && (fallback.kind === "thought" || fallback.kind === "text")) {
          fallback.text += ev.delta;
          continue;
        }
      }
      next.push({
        id: `seg-${next.length + 1}`,
        kind: ev.kind,
        text: ev.delta,
      });
    } else if (ev.kind === "tool" && ev.toolId) {
      if (next.some((s) => s.kind === "tool" && s.toolId === ev.toolId)) continue;
      if (next.length >= 400) continue;
      next.push({
        id: `seg-tool-${ev.toolId}`,
        kind: "tool",
        toolId: ev.toolId,
      });
    }
  }
  return next;
}

function formatLiveElapsed(startedAt: string | null | undefined, nowMs: number): string {
  const started = startedAt ? Date.parse(startedAt) : NaN;
  if (!Number.isFinite(started)) return "1s";
  const seconds = Math.max(1, Math.floor((nowMs - started) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

function HeaderWorkingBadge({
  startedAt,
  onClick,
}: {
  startedAt: string;
  onClick: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <button
      type="button"
      className="fw-working-pill"
      title="Jump to active turn"
      onClick={onClick}
    >
      <svg
        className="fw-working-ring"
        viewBox="0 0 16 16"
        width="12"
        height="12"
        aria-hidden="true"
      >
        <circle
          cx="8"
          cy="8"
          r="5.75"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeDasharray="3.2 3.1"
        />
      </svg>
      <span>Working {formatLiveElapsed(startedAt, now)}</span>
    </button>
  );
}

function App() {
  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [bootError, setBootError] = useState("");
  const [jump, setJump] = useState<{
    caseId: string;
    runId: string;
    seq: number;
  }>();
  const [activeCase, setActiveCase] = useState<CaseDetail | null>(null);
  const [liveChunks, setLiveChunks] = useState<Record<string, string>>({});
  const [liveThoughts, setLiveThoughts] = useState<Record<string, string>>({});
  const [liveTools, setLiveTools] = useState<Record<string, ToolCallRecord[]>>(
    {},
  );
  const [liveSegments, setLiveSegments] = useState<
    Record<string, TurnSegment[]>
  >({});
  const [liveActivity, setLiveActivity] = useState<
    Record<string, LiveRunActivity>
  >({});
  const [livePlans, setLivePlans] = useState<
    Record<string, Record<string, PlanEntry[]>>
  >({});
  const [pendingPermissions, setPendingPermissions] = useState<
    Record<string, PendingPermissionRequest[]>
  >({});

  // Navigation modes: "case" | "setup" | "settings"
  const [viewMode, setViewMode] = useState<"case" | "setup" | "settings">(
    "setup",
  );
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("models");
  const [setupDraft, setSetupDraft] = useState<SetupDraft | null>(null);
  const [dialog, setDialog] = useState<DialogTopic | null>(null);
  const [filter, setFilter] = useState<Filter>(ALL_FILTER);

  const [width, setWidth] = useState(innerWidth);
  const [brandWidth, setBrandWidth] = useState(FALLBACK_BRAND_WIDTH);
  const brandProbeRef = useCallback((probe: HTMLDivElement | null) => {
    if (!probe) return;
    const update = () => {
      const w = Math.ceil(probe.getBoundingClientRect().width);
      if (w > 0) setBrandWidth(w);
    };
    update();
    void document.fonts?.ready?.then(update);
    const ro = new ResizeObserver(update);
    ro.observe(probe);
    return () => ro.disconnect();
  }, []);

  const railMin = Math.max(BASE_RAIL_MIN, Math.ceil(brandWidth));
  const railMax = Math.max(
    railMin,
    Math.min(520, Math.floor(width) - MAIN_CONTENT_MIN_WIDTH),
  );
  const clampRail = useCallback(
    (n: number) => Math.max(railMin, Math.min(n, railMax)),
    [railMin, railMax],
  );
  const [storedRailWidth, setStoredRailWidth] = useState(() => {
    const saved = Number(localStorage.getItem("drost.railWidth.v4"));
    return Number.isFinite(saved) && saved > 0
      ? Math.max(BASE_RAIL_MIN, saved)
      : BASE_RAIL_DEFAULT;
  });
  const railWidth = Math.max(railMin, Math.min(storedRailWidth, railMax));
  useEffect(() => {
    localStorage.setItem("drost.railWidth.v4", String(storedRailWidth));
  }, [storedRailWidth]);
  useEffect(applyPreferences, []);
  const [surface, show] = useState<Surface>(null);
  const [note, tell] = useState("");
  const fail = (e: unknown) => tell(message(e));
  const [tabs, setTabs] = useState<string[]>(() => {
    try {
      const t = JSON.parse(localStorage.getItem("openTabs") || "[]");
      if (Array.isArray(t))
        return t.filter((i) => typeof i === "string").slice(-18);
    } catch {}
    return [];
  });
  const closed = useRef<string[]>([]);
  const nav = useRef({ entries: [] as string[], index: -1 });
  const openSeq = useRef(0),
    dataSeq = useRef(0),
    bootSeq = useRef(0);
  const liveStreamSeenRef = useRef<Set<string>>(new Set());
  const visible = useRef<string | null>(null);
  visible.current = viewMode === "case" ? activeCase?.id || null : null;
  useEffect(() => {
    localStorage.setItem("openTabs", JSON.stringify(tabs));
  }, [tabs]);
  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => tell(""), 6800);
    return () => clearTimeout(id);
  }, [note]);
  useEffect(() => {
    const handle = (e: PromiseRejectionEvent) => {
      e.preventDefault();
      fail(e.reason);
    };
    window.addEventListener("unhandledrejection", handle);
    return () => window.removeEventListener("unhandledrejection", handle);
  }, []);
  const remember = (id: string) => {
    setTabs((t) => (t.includes(id) ? t : [...t.slice(-17), id]));
    const n = nav.current;
    if (n.entries[n.index] !== id) {
      n.entries = n.entries
        .slice(0, n.index + 1)
        .concat(id)
        .slice(-200);
      n.index = n.entries.length - 1;
    }
  };

  const [rail, setRail] = useState(innerWidth >= 840);
  const [inspectorWidth, resizeDock] = useState(() =>
    dockWidth(Number(localStorage.getItem("drost.inspectorWidth.v2")) || 280),
  );
  useEffect(() => {
    localStorage.setItem("drost.inspectorWidth.v2", String(inspectorWidth));
  }, [inspectorWidth]);
  const [details, setDetails] = useState(
    innerWidth >= Math.max(1100, railWidth + inspectorWidth + 496),
  );
  const [dockPage, page] = useState<DockPage>("source");
  const [source, pick] = useState<SourceRequest>({});
  const [reviewTarget, targetReview] = useState<ReviewTarget>();
  const [fileView, targetFile] = useState<FileView>();
  const [fileModal, setFileModal] = useState<{
    caseId: string;
    req: FileOpenRequest;
  } | null>(null);
  const [filePanelsByCase, setFilePanelsByCase] = useState<
    Record<
      string,
      {
        open: boolean;
        activeTabId: string;
        explorerOpen: boolean;
        tabs: DockedFileTab[];
      }
    >
  >({});
  const [filePanelWidth, setFilePanelWidth] = useState(() =>
    Math.max(
      340,
      Math.min(780, Number(localStorage.getItem("drost.filePanelWidth.v1")) || 500),
    ),
  );
  useEffect(() => {
    localStorage.setItem("drost.filePanelWidth.v1", String(Math.round(filePanelWidth)));
  }, [filePanelWidth]);
  const [focusLayout, focus] = useState<{ rail: boolean; details: boolean }>();
  const tabBar = useRef<HTMLElement>(null);
  useEffect(() => {
    tabBar.current
      ?.querySelector(".active")
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [tabs, activeCase?.id, viewMode]);

  const searchRef = useRef<HTMLInputElement>(null);
  const activeCaseIdRef = useRef<string | null>(null);
  activeCaseIdRef.current = activeCase?.id || null;

  const narrow = width < 840;
  const available = width - (rail && !narrow ? railWidth : 0);
  const overlay = available < 806;
  const shownWidth = overlay
    ? Math.min(available - 20, inspectorWidth)
    : Math.min(available - 496, inspectorWidth);
  const activeFilePanel =
    viewMode === "case" && activeCase
      ? filePanelsByCase[activeCase.id]
      : undefined;
  const fileDockOpen = Boolean(
    activeFilePanel?.open && activeFilePanel.tabs.length > 0,
  );
  const fileDockOverlay = available < 900;
  const shownFilePanelWidth = fileDockOverlay
    ? Math.min(available - 24, filePanelWidth)
    : Math.max(
        340,
        Math.min(Math.floor(available * 0.62), available - 440, filePanelWidth),
      );
  const chatInsetEnd = (() => {
    if (narrow || overlay || fileDockOpen) return 0;
    const pad = 48;
    const maxChat = 736;
    const cardOpen =
      details && (viewMode === "setup" || Boolean(activeCase));
    const cardW = viewMode === "setup" ? 280 : shownWidth;
    const centeredW = Math.max(0, Math.min(maxChat, available - pad * 2));
    const laneRight = cardOpen
      ? available - cardW - 12 - 32
      : available - pad;
    const normalW = Math.max(0, Math.min(centeredW, laneRight - pad));
    const centerLeft = (available - normalW) / 2;
    const normalLeft = Math.max(
      pad,
      Math.min(centerLeft, laneRight - normalW),
    );
    return Math.max(0, Math.round(available - normalLeft * 2 - normalW));
  })();
  const closeFileDock = useCallback((caseId: string) => {
    setFilePanelsByCase((prev) => {
      const cur = prev[caseId];
      if (!cur || !cur.open) return prev;
      return { ...prev, [caseId]: { ...cur, open: false } };
    });
  }, []);
  const openFileInPanel = useCallback(
    (caseId: string, req: FileOpenRequest, forceExplorer = false) => {
      const cleanPath =
        req.target
          .trim()
          .replace(/(?::\d+(?::\d+|-\d+)?|#.*)$/, "")
          .replace(/\/+$/, "") || ".";
      const label =
        cleanPath === "."
          ? "Workspace"
          : cleanPath.split("/").filter(Boolean).pop() || req.target;
      const tabId = `file:${cleanPath}`;
      setFileModal((cur) => (cur?.caseId === caseId ? null : cur));
      setFilePanelsByCase((prev) => {
        const existing = prev[caseId] || {
          open: true,
          activeTabId: tabId,
          explorerOpen: false,
          tabs: [],
        };
        const nextTab: DockedFileTab = {
          id: tabId,
          target: req.target,
          baseDir: req.baseDir,
          label,
          requestId: req.requestId,
          preferRaw: req.preferRaw,
        };
        const hasTab = existing.tabs.some((t) => t.id === tabId);
        const tabs = hasTab
          ? existing.tabs.map((t) => (t.id === tabId ? nextTab : t))
          : [...existing.tabs, nextTab];
        return {
          ...prev,
          [caseId]: {
            open: true,
            activeTabId: tabId,
            explorerOpen: forceExplorer ? true : existing.explorerOpen,
            tabs,
          },
        };
      });
    },
    [],
  );
  const handleOpenFileLink = useCallback(
    (caseId: string, target: string, options?: FileLinkOpenOptions) => {
      const req: FileOpenRequest = {
        target,
        baseDir: options?.baseDir,
        requestId: Date.now(),
      };
      const isDirLink = target === "." || (target.length > 1 && target.endsWith("/"));
      if (options?.openInEditor && !isDirLink) {
        void (async () => {
          try {
            const resolved = (await studio.files(caseId, "resolve", {
              target,
              baseDir: options.baseDir || "",
            })) as ResolvedFilePayload;
            if (
              resolved.kind === "file" &&
              !resolved.isRemote &&
              !resolved.isArtifact
            ) {
              const edRes = (await studio.files(caseId, "editors", {})) as {
                editors: LocalEditorOption[];
              };
              const saved = localStorage.getItem("drost.preferredEditor.v1");
              const chosen =
                edRes.editors?.find((e) => e.id === saved) ||
                edRes.editors?.find((e) => e.kind === "editor") ||
                edRes.editors?.[0];
              if (chosen) {
                await studio.files(caseId, "openExternal", {
                  path: resolved.relPath,
                  editor: chosen.id,
                  line: resolved.line,
                  column: resolved.column,
                });
                return;
              }
            }
            setFileModal({ caseId, req });
          } catch (err) {
            fail(err);
          }
        })();
        return;
      }
      if (options?.preferPanel || isDirLink) {
        openFileInPanel(caseId, req, isDirLink);
        return;
      }
      setFileModal({ caseId, req });
    },
    [openFileInPanel],
  );
  const openDock = (next: DockPage) => {
    if (!activeCase || viewMode !== "case") return;
    if (narrow) setRail(false);
    closeFileDock(activeCase.id);
    page(next);
    setDetails(true);
  };
  const inspect = (request: SourceRequest) => {
    pick(request);
    openDock("source");
  };
  const openReview = (target?: ReviewTarget) => {
    targetReview(target);
    targetFile(undefined);
    show("review");
  };
  const openDialog = (topic: DialogTopic) => {
    if (topic.kind === "evidence" && activeCase?.mode === "Blue")
      inspect(topic);
    else setDialog(topic);
  };
  const toggleFocus = () => {
    if (focusLayout) {
      setRail(focusLayout.rail && !narrow);
      setDetails(
        focusLayout.details &&
          width - (focusLayout.rail ? railWidth : 0) >= 806,
      );
      focus(undefined);
    } else if (viewMode === "case") {
      focus({ rail, details });
      setRail(false);
      setDetails(false);
    }
  };

  const seedLiveBuffers = useCallback((d: CaseDetail) => {
    const running = d.runs.filter(
      (r) => r.status === "running" && !liveStreamSeenRef.current.has(r.id),
    );
    if (!running.length) return;
    for (const r of running) {
      if (
        r.answer ||
        r.thinking ||
        r.toolCalls?.length ||
        r.segments?.length
      ) {
        liveStreamSeenRef.current.add(r.id);
      }
    }
    setLiveChunks((prev) => {
      let next: Record<string, string> | null = null;
      for (const r of running) {
        if (r.answer && (!prev[r.id] || prev[r.id].length < r.answer.length)) {
          next ??= { ...prev };
          next[r.id] = r.answer;
        }
      }
      return next || prev;
    });
    setLiveThoughts((prev) => {
      let next: Record<string, string> | null = null;
      for (const r of running) {
        if (
          r.thinking &&
          (!prev[r.id] || prev[r.id].length < r.thinking.length)
        ) {
          next ??= { ...prev };
          next[r.id] = r.thinking;
        }
      }
      return next || prev;
    });
    setLiveTools((prev) => {
      let next: Record<string, ToolCallRecord[]> | null = null;
      for (const r of running) {
        if (
          r.toolCalls?.length &&
          (!prev[r.id] || prev[r.id].length < r.toolCalls.length)
        ) {
          next ??= { ...prev };
          next[r.id] = r.toolCalls;
        }
      }
      return next || prev;
    });
    setLiveSegments((prev) => {
      let next: Record<string, TurnSegment[]> | null = null;
      for (const r of running) {
        if (
          r.segments?.length &&
          (!prev[r.id] || prev[r.id].length < r.segments.length)
        ) {
          next ??= { ...prev };
          next[r.id] = r.segments;
        }
      }
      return next || prev;
    });
  }, []);

  const applyDoc = useCallback(
    (d: CaseDetail) => {
      seedLiveBuffers(d);
      setActiveCase((prev) => (prev?.id === d.id ? d : prev));
    },
    [seedLiveBuffers],
  );
  const reloadCurrent = useCallback(
    async (id: string) => {
      if (activeCaseIdRef.current !== id) return;
      const n = ++dataSeq.current;
      const d = await studio.getCase(id);
      if (n === dataSeq.current && activeCaseIdRef.current === id) applyDoc(d);
    },
    [applyDoc],
  );
  const refreshWorkspace = useCallback(async () => {
    const n = ++bootSeq.current;
    const data = await studio.bootstrap();
    if (n !== bootSeq.current) return;
    setBoot(data);
    const id = activeCaseIdRef.current;
    if (id && data.cases.some((c) => c.id === id)) await reloadCurrent(id);
  }, [reloadCurrent]);

  useEffect(() => {
    void studio
      .bootstrap()
      .then((data) => {
        setBoot(data);
        if (data.activeCase) {
          seedLiveBuffers(data.activeCase);
          setActiveCase(data.activeCase);
          remember(data.activeCase.id);
          if (data.activeCase.unread)
            void studio
              .visit(data.activeCase.id)
              .then((d) => d && applyDoc(d))
              .catch(fail);
          if (data.activeCase.pendingPermissions?.length) {
            setPendingPermissions((prev) => ({
              ...prev,
              [data.activeCase!.id]: data.activeCase!.pendingPermissions || [],
            }));
          }
          setViewMode("case");
        } else {
          setSetupDraft(
            makeInitialSetupDraft({
              projects: data.projects,
              profiles: data.profiles,
              connectors: data.connectors,
            }),
          );
          setViewMode("setup");
        }
      })
      .catch((err) => {
        setBootError(
          err instanceof Error
            ? err.message
            : "Failed to initialize Studio Host.",
        );
      });
  }, []);

  useEffect(() => {
    const pendingChunks: Record<string, string> = {};
    const pendingThoughts: Record<string, string> = {};
    const pendingTools: Record<string, Map<string, ToolCallRecord>> = {};
    const pendingSegEvents: Record<string, SegmentEvent[]> = {};
    const pendingActivity: Record<string, LiveRunActivity> = {};
    let frameId = 0;

    const flushStream = () => {
      if (frameId) {
        cancelAnimationFrame(frameId);
        frameId = 0;
      }
      const chunkIds = Object.keys(pendingChunks);
      if (chunkIds.length) {
        const snap = { ...pendingChunks };
        for (const k of chunkIds) delete pendingChunks[k];
        setLiveChunks((prev) => {
          const next = { ...prev };
          for (const [runId, delta] of Object.entries(snap)) {
            next[runId] = (next[runId] || "") + delta;
          }
          return next;
        });
      }
      const thoughtIds = Object.keys(pendingThoughts);
      if (thoughtIds.length) {
        const snap = { ...pendingThoughts };
        for (const k of thoughtIds) delete pendingThoughts[k];
        setLiveThoughts((prev) => {
          const next = { ...prev };
          for (const [runId, delta] of Object.entries(snap)) {
            next[runId] = (next[runId] || "") + delta;
          }
          return next;
        });
      }
      const toolRunIds = Object.keys(pendingTools);
      if (toolRunIds.length) {
        const snap: Record<string, ToolCallRecord[]> = {};
        for (const k of toolRunIds) {
          snap[k] = [...pendingTools[k].values()];
          delete pendingTools[k];
        }
        setLiveTools((prev) => {
          const next = { ...prev };
          for (const [runId, updates] of Object.entries(snap)) {
            let list = [...(next[runId] || [])];
            for (const tc of updates) {
              const idx = list.findIndex((t) => t.id === tc.id);
              if (idx >= 0) list[idx] = tc;
              else list.push(tc);
            }
            next[runId] = list;
          }
          return next;
        });
      }
      const segRunIds = Object.keys(pendingSegEvents);
      if (segRunIds.length) {
        const snap: Record<string, SegmentEvent[]> = {};
        for (const k of segRunIds) {
          snap[k] = pendingSegEvents[k];
          delete pendingSegEvents[k];
        }
        setLiveSegments((prev) => {
          const next = { ...prev };
          for (const [runId, events] of Object.entries(snap)) {
            next[runId] = applySegmentEvents(next[runId], events);
          }
          return next;
        });
      }
      const actRunIds = Object.keys(pendingActivity);
      if (actRunIds.length) {
        const snap = { ...pendingActivity };
        for (const k of actRunIds) delete pendingActivity[k];
        setLiveActivity((prev) => ({ ...prev, ...snap }));
      }
    };

    const scheduleFlush = () => {
      if (!frameId) {
        frameId = requestAnimationFrame(() => {
          frameId = 0;
          flushStream();
        });
      }
    };

    const unwatch = studio.watch((event) => {
      if (event.type === "draft_changed") {
        setBoot((prev) =>
          prev
            ? {
                ...prev,
                cases: prev.cases.map((c) =>
                  c.id === event.caseId
                    ? { ...c, draftPresent: event.present }
                    : c,
                ),
              }
            : prev,
        );
        return;
      }
      if (event.type === "navigate") {
        void openCase(event.caseId);
        return;
      }
      if (event.type === "failure") {
        tell(event.message);
        return;
      }
      if (
        event.type === "permission_request" ||
        event.type === "run_finished"
      ) {
        const pref = getPreferences();
        const looking = visible.current === event.caseId && document.hasFocus();
        if (!looking && pref.notifications)
          void studio.notify(event.caseId, pref.sound).catch(fail);
        if (looking && event.type === "run_finished")
          void studio.markRead(event.caseId).catch(fail);
      }
      if (event.type === "run_chunk") {
        liveStreamSeenRef.current.add(event.runId);
        pendingChunks[event.runId] =
          (pendingChunks[event.runId] || "") + event.delta;
        (pendingSegEvents[event.runId] ??= []).push({
          kind: "text",
          delta: event.delta,
        });
        pendingActivity[event.runId] = { kind: "streaming", at: Date.now() };
        scheduleFlush();
      } else if (event.type === "run_thought") {
        liveStreamSeenRef.current.add(event.runId);
        pendingThoughts[event.runId] =
          (pendingThoughts[event.runId] || "") + event.delta;
        (pendingSegEvents[event.runId] ??= []).push({
          kind: "thought",
          delta: event.delta,
        });
        pendingActivity[event.runId] = { kind: "thinking", at: Date.now() };
        scheduleFlush();
      } else if (event.type === "run_plan") {
        setLivePlans((prev) => ({
          ...prev,
          [event.caseId]: { ...prev[event.caseId], [event.runId]: event.plan },
        }));
      } else if (event.type === "run_tool_call") {
        liveStreamSeenRef.current.add(event.runId);
        let map = pendingTools[event.runId];
        if (!map) {
          map = new Map();
          pendingTools[event.runId] = map;
        }
        map.set(event.toolCall.id, event.toolCall);
        if (event.toolCall?.id) {
          (pendingSegEvents[event.runId] ??= []).push({
            kind: "tool",
            toolId: event.toolCall.id,
          });
        }
        const toolBusy =
          event.toolCall.status === "pending" ||
          event.toolCall.status === "in_progress";
        pendingActivity[event.runId] = {
          kind: toolBusy ? "tool" : "thinking",
          at: Date.now(),
        };
        scheduleFlush();
      } else if (event.type === "permission_request") {
        flushStream();
        setPendingPermissions((prev) => {
          const list = (prev[event.caseId] || []).filter(
            (p) => p.requestId !== event.request.requestId,
          );
          return { ...prev, [event.caseId]: [...list, event.request] };
        });
      } else if (event.type === "permission_resolved") {
        flushStream();
        setPendingPermissions((prev) => ({
          ...prev,
          [event.caseId]: (prev[event.caseId] || []).filter(
            (p) => p.requestId !== event.requestId,
          ),
        }));
      } else if (
        event.type === "case_updated" ||
        event.type === "run_finished"
      ) {
        let tailChunk = "";
        let tailThought = "";
        if (event.type === "run_finished") {
          tailChunk = pendingChunks[event.runId] || "";
          tailThought = pendingThoughts[event.runId] || "";
          delete pendingChunks[event.runId];
          delete pendingThoughts[event.runId];
          delete pendingTools[event.runId];
          delete pendingSegEvents[event.runId];
          delete pendingActivity[event.runId];
          liveStreamSeenRef.current.delete(event.runId);
        }
        flushStream();

        setBoot((prev) => {
          if (!prev) return prev;
          const idx = prev.cases.findIndex((c) => c.id === event.summary.id);
          const nextCases =
            idx >= 0
              ? prev.cases.map((c) =>
                  c.id === event.summary.id ? event.summary : c,
                )
              : [event.summary, ...prev.cases];
          nextCases.sort(
            (a, b) =>
              Number(!!b.pinned) - Number(!!a.pinned) ||
              b.updatedAt.localeCompare(a.updatedAt),
          );
          return { ...prev, cases: nextCases };
        });
        if (event.type === "run_finished") {
          setActiveCase((prev) => {
            if (!prev || prev.id !== event.caseId) return prev;
            const settled = event.run;
            return {
              ...prev,
              runs: prev.runs.map((r) =>
                r.id === event.runId
                  ? settled
                    ? { ...r, ...settled }
                    : {
                        ...r,
                        status: "completed",
                        answer: r.answer + tailChunk,
                        thinking: (r.thinking || "") + tailThought,
                      }
                  : r,
              ),
            };
          });
          setLiveChunks((prev) => {
            if (!(event.runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[event.runId];
            return copy;
          });
          setLiveThoughts((prev) => {
            if (!(event.runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[event.runId];
            return copy;
          });
          setLivePlans((prev) => {
            if (!prev[event.caseId]?.[event.runId]) return prev;
            const next = { ...prev };
            const runs = { ...prev[event.caseId] };
            delete runs[event.runId];
            if (Object.keys(runs).length) next[event.caseId] = runs;
            else delete next[event.caseId];
            return next;
          });
          setLiveTools((prev) => {
            if (!(event.runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[event.runId];
            return copy;
          });
          setLiveSegments((prev) => {
            if (!(event.runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[event.runId];
            return copy;
          });
          setLiveActivity((prev) => {
            if (!(event.runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[event.runId];
            return copy;
          });
          setPendingPermissions((prev) => ({
            ...prev,
            [event.caseId]: (prev[event.caseId] || []).filter(
              (p) => p.runId !== event.runId,
            ),
          }));
        }
        if (activeCaseIdRef.current === event.caseId) {
          void reloadCurrent(event.caseId).catch(fail);
        }
      }
    });
    return () => {
      if (frameId) cancelAnimationFrame(frameId);
      unwatch();
    };
  }, [reloadCurrent]);

  useEffect(() => {
    function onResize() {
      setWidth(innerWidth);
      if (innerWidth < 840) setRail(false);
      if (innerWidth < 840) setDetails(false);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const showRail = () => {
    if (narrow || width - railWidth < 806) setDetails(false);
    setRail(true);
  };

  const openNewSession = (
    projectId?: string | null,
    mode?: Mode,
    preset?: SetupDraft,
  ) => {
    if (!boot) return;
    ++openSeq.current;
    show(null);
    const chosenProject =
      projectId !== undefined
        ? projectId || ""
        : filter.projectId !== ALL_FILTER.projectId &&
            filter.projectId !== "UNASSIGNED"
          ? filter.projectId
          : activeCase?.projectId || "";
    const chosenMode =
      mode || (filter.mode !== "All" ? filter.mode : activeCase?.mode || "Red");

    setSetupDraft(
      preset ||
        makeInitialSetupDraft({
          projects: boot.projects,
          profiles: boot.profiles,
          connectors: boot.connectors,
          mode: chosenMode,
          projectId: chosenProject,
        }),
    );
    setViewMode("setup");
    setDialog(null);
    if (narrow) setRail(false);
    if (overlay) setDetails(false);
  };

  async function openCase(caseId: string, runId?: string) {
    const seq = ++openSeq.current;
    ++dataSeq.current;
    try {
      const doc = await studio.visit(caseId);
      if (!doc || seq !== openSeq.current) return;
      if (activeCaseIdRef.current !== doc.id) {
        page("source");
        pick({});
      }
      activeCaseIdRef.current = doc.id;
      seedLiveBuffers(doc);
      setActiveCase(doc);
      remember(doc.id);
      setPendingPermissions((prev) => ({
        ...prev,
        [doc.id]: doc.pendingPermissions || [],
      }));
      setViewMode("case");
      setDialog(null);
      show(null);
      if (window.innerWidth < 840) setRail(false);
      if (overlay) setDetails(false);
      // Commit the destination and jump together. A timer can run before the
      // destination transcript mounts, or after the user has switched away.
      setJump(runId ? { caseId, runId, seq } : undefined);
      void studio
        .listCases()
        .then((cases) => {
          if (seq === openSeq.current)
            setBoot((prev) => (prev ? { ...prev, cases } : prev));
        })
        .catch(fail);
    } catch (err) {
      fail(err);
    }
  }
  const move = (step: number) => {
    const n = nav.current;
    let i = n.index + step;
    while (i >= 0 && i < n.entries.length) {
      if (boot?.cases.some((c) => c.id === n.entries[i] && !c.archived)) {
        n.index = i;
        void openCase(n.entries[i]);
        break;
      }
      i += step;
    }
  };
  const hideTab = (id: string) => {
    closed.current.push(id);
    const keep = tabs.filter(
      (t) => t !== id && boot?.cases.some((c) => c.id === t && !c.archived),
    );
    setTabs(keep);
    if (activeCase?.id === id) {
      const next = keep.at(-1);
      if (next) void openCase(next);
      else openNewSession();
    }
  };
  const transfer = async (action: string, id?: string) => {
    try {
      const result = await studio.transfer(action, id);
      if (result) {
        tell(result);
        await refreshWorkspace();
      }
    } catch (e) {
      fail(e);
    }
  };
  const branch = async (id: string, kind: string, runId?: string) => {
    try {
      const seq = openSeq.current;
      const d = await studio.branch(id, kind, runId);
      if (seq === openSeq.current) await openCase(d.id);
    } catch (e) {
      fail(e);
    }
  };
  const handleAction = (id: string, action: string) => {
    if (action === "export") void transfer("export", id);
    else if (action === "retitle")
      void studio.updateCase(id, { retitle: true }).catch(fail);
    else if (action === "compare")
      void openCase(id).then(() => {
        if (activeCaseIdRef.current === id) show("compare");
      });
    else void branch(id, action);
  };
  const command = (cmd: string) => {
    if (cmd === "settings") openSettings();
    else if (cmd === "search") show("search");
    else if (activeCase && viewMode === "case") {
      if (cmd === "skills") show("catalog");
      else if (cmd === "review") openReview();
      else if (cmd === "compare") show("compare");
      else if (cmd === "fresh") show("reset");
      else if (["branch", "thread", "export"].includes(cmd))
        handleAction(activeCase.id, cmd);
    }
  };
  const openSettings = (tab: SettingsTab = "models") => {
    ++openSeq.current;
    show(null);
    setSettingsTab(tab);
    setViewMode("settings");
    setDialog(null);
    if (narrow) setRail(false);
  };

  const nextUnread = () => {
    const c = boot?.cases.find(
      (c) =>
        !c.archived && c.id !== activeCase?.id && (c.unread || c.needsApproval),
    );
    if (c) void openCase(c.id);
    else tell("No other conversations need attention.");
  };
  const actions: Record<string, () => void> = {
    new: () => openNewSession(),
    sidebar: () => (rail ? setRail(false) : showRail()),
    details: () => {
      if (fileDockOpen && activeCase) {
        closeFileDock(activeCase.id);
        setDetails(true);
        return;
      }
      if (details) setDetails(false);
      else if (viewMode === "setup") setDetails(true);
      else openDock(dockPage);
    },
    activity: () => openDock("activity"),
    source: () => openDock("source"),
    focus: toggleFocus,
    reopen: () => {
      let id: string | undefined;
      while ((id = closed.current.pop())) {
        if (boot?.cases.some((c) => c.id === id && !c.archived)) {
          void openCase(id);
          return;
        }
      }
      tell("No closed tabs to reopen.");
    },
    settings: () => openSettings(),
    search: () => show("search"),
    back: () => move(-1),
    forward: () => move(1),
    unread: nextUnread,
    review: () => command("review"),
    stop: () => {
      if (activeCase && viewMode === "case")
        void studio.stopRun(activeCase.id).catch(fail);
    },
  };
  const commands = [
    {
      title: "Project settings · New session defaults",
      run: () => show("projects"),
    },
    { title: "New session", run: actions.new },
    { title: "Pending approvals & unread replies", run: () => show("inbox") },
    { title: "Next unread conversation", run: nextUnread },
    { title: "Back", run: actions.back },
    { title: "Forward", run: actions.forward },
    {
      title: "Reopen closed tab",
      run: actions.reopen,
    },
    { title: "Settings · Models, agents and shortcuts", run: actions.settings },
    {
      title: "Settings · Execution machines (OpenSSH & remote VMs)",
      run: () => openSettings("machines"),
    },
    { title: "Browse archive", run: () => show("archive") },
    ...(activeCase && viewMode === "case" && !activeCase.archived
      ? [
          {
            title: "New independent conversation on this evidence",
            run: () => command("thread"),
          },
          {
            title: "Branch conversation with history",
            run: () => command("branch"),
          },
          { title: "Start fresh agent context", run: () => show("reset") },
          {
            title: "Skills, tools and agent capabilities",
            run: () => show("catalog"),
          },
          { title: "Switch agent runtime", run: () => show("agents") },
          {
            title:
              activeCase.mode === "Coding" || activeCase.mode === "Red"
                ? "Review workspace files and changes"
                : "Review evidence and findings",
            run: actions.review,
          },
          { title: "Compare replies", run: () => show("compare") },
          { title: "Stop active run", run: actions.stop },
          {
            title: "Export conversation as Markdown",
            run: () => command("export"),
          },
          { title: "Open session details", run: () => openDock("session") },
          { title: "Session log", run: () => setDialog({ kind: "log" }) },
          { title: "Agent activity and plan", run: actions.activity },
          {
            title:
              activeCase.mode === "Coding" || activeCase.mode === "Red"
                ? "Workspace inspector"
                : "Evidence inspector",
            run: actions.source,
          },
          {
            title: focusLayout ? "Exit focus mode" : "Focus conversation",
            run: actions.focus,
          },
          ...(activeCase.mode === "Coding" || activeCase.mode === "Red"
            ? []
            : [
                {
                  title: "Findings · Review accepted findings",
                  run: () => openReview({ tab: "Findings" }),
                },
                {
                  title: "Reports · Write or export",
                  run: () => openReview({ tab: "Reports" }),
                },
              ]),
          {
            title: "Archive conversation",
            run: () =>
              void studio
                .updateCase(activeCase.id, { archived: true })
                .catch(fail),
          },
          {
            title: activeCase.muted
              ? "Unmute notifications"
              : "Mute notifications",
            run: () =>
              void studio
                .updateCase(activeCase.id, { muted: !activeCase.muted })
                .catch(fail),
          },
          ...(activeCase.mode === "Coding"
            ? [{ title: "Locate workspace folder", run: () => show("locate") }]
            : []),
        ]
      : []),
  ];
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        dialog ||
        surface ||
        document.querySelector("dialog[open]")
      )
        return;
      const key = shortcutForEvent(e);
      const action =
        key &&
        Object.entries(getPreferences().shortcuts).find(
          ([, s]) => s === key,
        )?.[0];
      if (action && actions[action]) {
        e.preventDefault();
        actions[action]();
      } else if (e.key === "Escape") {
        if (overlay && details && viewMode === "case") setDetails(false);
        else if (narrow && rail) setRail(false);
        else if (focusLayout && viewMode === "case") toggleFocus();
        else if (filter.query) setFilter({ ...filter, query: "" });
        else if (
          viewMode === "settings" ||
          (viewMode === "setup" && activeCase)
        )
          setViewMode(activeCase ? "case" : "setup");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (bootError) {
    return (
      <div className="boot-screen">
        <p role="alert">{bootError}</p>
      </div>
    );
  }
  if (!boot) {
    return <div className="boot-screen" />;
  }

  const viewSeq = openSeq.current;
  const dim = boot.ui.theme === "graphite";
  const hasLiveProvider =
    boot.providers.studioProfiles.length > 0 ||
    boot.providers.tessProfiles.some((p) => p.selectable);

  const currentProjectName =
    viewMode === "setup" && setupDraft
      ? boot.projects.find((p) => p.id === setupDraft.projectId)?.name || ""
      : activeCase?.projectName || "";

  return (
    <div
      className={`app ${dim ? "graphite" : ""} ${mac ? "mac" : ""} ${overlay ? "overlay" : ""} ${narrow ? "narrow" : ""} ${rail ? "rail-open" : ""}`}
      style={{ "--rail": railWidth + "px" } as React.CSSProperties}
    >
      <div
        aria-hidden="true"
        ref={brandProbeRef}
        className="rail-brand-probe"
      >
        <span className="probe-trigger" />
        <Logo />
        <span className="probe-history" />
      </div>
      {rail && (
        <>
          <Sidebar
            onPalette={() => show("search")}
            onRefresh={refreshWorkspace}
            onAction={handleAction}
            onPatch={async (id, patch) => {
              await studio.updateCase(id, patch);
            }}
            projects={boot.projects}
            cases={boot.cases}
            activeCaseId={activeCase?.id || null}
            onSettingsPage={viewMode === "settings"}
            creatingNew={viewMode === "setup"}
            selectCase={(id) => void openCase(id)}
            newSession={(projId, mode) => openNewSession(projId, mode)}
            createProject={async (name) => {
              await studio.createProject(name);
              await refreshWorkspace();
            }}
            filter={filter}
            setFilter={setFilter}
            openFilterModal={() => setDialog({ kind: "filters" })}
            openSettings={() => openSettings("models")}
            openUsage={() => openSettings("usage")}
            hasLiveProvider={hasLiveProvider}
            version={boot.version}
            searchRef={searchRef}
            hide={() => setRail(false)}
            canBack={nav.current.index > 0}
            canForward={nav.current.index < nav.current.entries.length - 1}
            onBack={actions.back}
            onForward={actions.forward}
          />
          {narrow ? (
            <button
              type="button"
              className="shade"
              aria-label="Dismiss sidebar"
              onClick={() => setRail(false)}
            />
          ) : (
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              aria-valuemin={railMin}
              aria-valuemax={railMax}
              aria-valuenow={railWidth}
              className="handle"
              onPointerDown={(e) =>
                e.currentTarget.setPointerCapture(e.pointerId)
              }
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                if (e.clientX < RAIL_COLLAPSE_THRESHOLD) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                  setRail(false);
                } else {
                  setStoredRailWidth(clampRail(e.clientX));
                }
              }}
              onDoubleClick={() => setStoredRailWidth(BASE_RAIL_DEFAULT)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight")
                  setStoredRailWidth(clampRail(railWidth + 12));
                if (e.key === "ArrowLeft")
                  setStoredRailWidth(clampRail(railWidth - 12));
              }}
            />
          )}
        </>
      )}

      {viewMode === "settings" ? (
        <SettingsPage
          cases={boot.cases}
          onArchive={() => show("archive")}
          onBackup={() => void transfer("backup")}
          onRestore={() => void transfer("restore")}
          tab={settingsTab}
          onTab={setSettingsTab}
          onBack={() => {
            if (activeCase) {
              setViewMode("case");
            } else {
              if (!setupDraft) {
                setSetupDraft(
                  makeInitialSetupDraft({
                    projects: boot.projects,
                    profiles: boot.profiles,
                    connectors: boot.connectors,
                  }),
                );
              }
              setViewMode("setup");
            }
          }}
          rail={rail}
          toggleRail={() => (rail ? setRail(false) : showRail())}
          version={boot.version}
          theme={boot.ui.theme}
          onThemeChange={async (theme) => {
            await studio.updateUi({ theme });
            setBoot((prev) =>
              prev ? { ...prev, ui: { ...prev.ui, theme } } : prev,
            );
          }}
          runtimeStatus={boot.runtime}
          machines={boot.machines}
          providers={boot.providers}
          credentials={boot.credentials}
          profiles={boot.profiles}
          runtimes={boot.runtimes}
          capabilities={boot.capabilities}
          connectors={boot.connectors}
          onRefreshWorkspace={refreshWorkspace}
        />
      ) : (
        <div className="work">
          <header className="top">
            {(!rail || narrow) && (
              <IconButton
                label="Show sidebar"
                icon={PanelLeft}
                action={showRail}
              />
            )}

            {(!rail || narrow) && viewMode === "case" && (
              <div className="fw-history">
                <IconButton
                  icon={ArrowLeft}
                  label="Back"
                  disabled={nav.current.index <= 0}
                  action={actions.back}
                />
                <IconButton
                  icon={ArrowRight}
                  label="Forward"
                  disabled={nav.current.index >= nav.current.entries.length - 1}
                  action={actions.forward}
                />
              </div>
            )}
            {(() => {
              const scopeTitle =
                currentProjectName ||
                (viewMode === "setup" &&
                setupDraft?.mode === "Coding" &&
                setupDraft?.workspacePath
                  ? setupDraft.workspacePath
                      .replace(/[/\\]+$/, "")
                      .split(/[/\\:]/)
                      .pop() || ""
                  : viewMode === "case" && activeCase?.mode === "Coding"
                    ? (
                        activeCase.config.workspacePath ||
                        activeCase.sourceLabel
                      )
                        .replace(/[/\\]+$/, "")
                        .split(/[/\\:]/)
                        .pop() || ""
                    : "");
              return scopeTitle ? (
                <>
                  <button
                    type="button"
                    className="path"
                    onClick={() => {
                      if (viewMode === "case" && activeCase) {
                        setDialog({ kind: "project" });
                      }
                    }}
                  >
                    <Tile name={scopeTitle} />
                    <span className="truncate">{scopeTitle}</span>
                  </button>
                  <span className="slash">/</span>
                </>
              ) : null;
            })()}
            <button
              type="button"
              className="heading"
              onClick={() => {
                if (viewMode === "case" && activeCase) {
                  setDialog({ kind: "rename" });
                }
              }}
            >
              <span className="truncate">
                {viewMode === "setup" ? "New thread" : activeCase?.title}
              </span>
              {viewMode === "case" && <ChevronDown size={12} />}
            </button>

            {activeCase && viewMode === "case" && (
              <>
                <button
                  className={`fw-mode fw-mode-${activeCase.mode.toLowerCase()}`}
                  title="Session details"
                  onClick={() => openDock("session")}
                >
                  <DrostModeMark mode={activeCase.mode} size={11} />
                  {activeCase.mode} ·{" "}
                  {activeCase.mode === "Coding"
                    ? "Workspace"
                    : activeCase.mode === "Red"
                      ? activeCase.subject
                      : `E${activeCase.currentRevision}`}
                </button>
                {(() => {
                  const runningTurn = activeCase.runs.findLast(
                    (r) => r.status === "running",
                  );
                  return runningTurn ? (
                    <HeaderWorkingBadge
                      startedAt={runningTurn.startedAt}
                      onClick={() =>
                        setJump({
                          caseId: activeCase.id,
                          runId: runningTurn.id,
                          seq: openSeq.current,
                        })
                      }
                    />
                  ) : null;
                })()}
              </>
            )}
            <div className="grow" />
            <div className="actions">
              {boot.cases.some(
                (c) => !c.archived && (c.unread || c.needsApproval),
              ) && (
                <IconButton
                  label="Inbox and approvals"
                  icon={Bell}
                  active
                  action={() => show("inbox")}
                />
              )}
              {(!rail || narrow) && (
                <>
                  <IconButton
                    icon={SquarePen}
                    label="New session"
                    action={() =>
                      openNewSession(activeCase?.projectId, activeCase?.mode)
                    }
                  />
                  <IconButton
                    icon={Settings}
                    label="Settings"
                    action={() => openSettings("models")}
                  />
                </>
              )}
              {viewMode === "case" && activeCase ? (
                <>
                  {focusLayout && (
                    <IconButton
                      label="Exit focus mode"
                      icon={Minimize2}
                      active
                      action={actions.focus}
                    />
                  )}
                  {!activeCase.archived && (
                    <IconButton
                      label={
                        activeCase.mode === "Coding" ||
                        activeCase.mode === "Red"
                          ? "Workspace files"
                          : "Review evidence"
                      }
                      icon={FileText}
                      action={() => openReview()}
                    />
                  )}
                  <IconButton
                    label="Agent activity"
                    icon={PanelBottom}
                    active={details && dockPage === "activity"}
                    action={actions.activity}
                  />
                  <IconButton
                    icon={PanelRight}
                    label={
                      details ? "Hide session details" : "Show session details"
                    }
                    action={actions.details}
                    active={details}
                  />
                </>
              ) : viewMode === "setup" ? (
                <IconButton
                  icon={PanelRight}
                  label={
                    details ? "Hide session details" : "Show session details"
                  }
                  action={actions.details}
                  active={details}
                />
              ) : null}
            </div>
          </header>

          {viewMode === "case" && !focusLayout && tabs.length > 1 && (
            <nav
              ref={tabBar}
              className="ws-tabs"
              aria-label="Open conversations"
            >
              {tabs.map((id) => {
                const row = boot.cases.find((c) => c.id === id);
                return row && !row.archived ? (
                  <div
                    className={
                      "ws-tab " + (id === activeCase?.id ? "active" : "")
                    }
                    key={id}
                  >
                    {row.running ? (
                      <i className="ws-spinner" aria-label="Working" />
                    ) : (row.needsApproval || row.unread) ? (
                      <i className="ws-flag" />
                    ) : null}
                    <button
                      title={row.title}
                      aria-current={id === activeCase?.id ? "page" : undefined}
                      onClick={() => void openCase(id)}
                    >
                      {row.title}
                    </button>
                    <button
                      aria-label={"Close tab " + row.title}
                      onClick={() => hideTab(id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : null;
              })}
            </nav>
          )}
          <div
            className="stage"
            style={
              {
                "--chat-inset-end": `${chatInsetEnd}px`,
              } as React.CSSProperties
            }
          >
            <main
              inert={viewMode === "case" && overlay && details && !!activeCase}
            >
              <div
                className="timeline"
                key={viewMode === "setup" ? "setup" : `case-${activeCase?.id}`}
              >
                {viewMode === "setup" || !activeCase ? (
                  <Setup
                    draft={
                      setupDraft ||
                      makeInitialSetupDraft({
                        projects: boot.projects,
                        profiles: boot.profiles,
                        connectors: boot.connectors,
                      })
                    }
                    onChange={(patch) =>
                      setSetupDraft((cur) => {
                        const base =
                          cur ||
                          makeInitialSetupDraft({
                            projects: boot.projects,
                            profiles: boot.profiles,
                            connectors: boot.connectors,
                          });
                        return { ...base, ...patch };
                      })
                    }
                    projects={boot.projects}
                    machines={boot.machines}
                    profiles={boot.profiles}
                    runtimes={boot.runtimes}
                    providers={boot.providers}
                    connectors={boot.connectors}
                    constants={boot.constants}
                    canCancel={Boolean(activeCase)}
                    onCancel={() => {
                      if (activeCase) setViewMode("case");
                    }}
                    onCreated={async (caseId) => {
                      if (viewSeq !== openSeq.current) {
                        await refreshWorkspace();
                        return;
                      }
                      await openCase(caseId);
                      await refreshWorkspace();
                    }}
                    onCreateProject={async (name) => {
                      const p = await studio.createProject(name);
                      await refreshWorkspace();
                      return p;
                    }}
                    onOpenSettings={(tab) => openSettings(tab || "models")}
                    onRefreshProviders={refreshWorkspace}
                  />
                ) : (
                  <Thread
                    key={activeCase.id}
                    jump={
                      jump?.caseId === activeCase.id && jump.seq === viewSeq
                        ? jump
                        : undefined
                    }
                    onBranch={(runId, edit) =>
                      void branch(
                        activeCase.id,
                        edit ? "edit" : "branch",
                        runId,
                      )
                    }
                    c={activeCase}
                    liveChunks={liveChunks}
                    liveThoughts={liveThoughts}
                    liveTools={liveTools}
                    liveSegments={liveSegments}
                    liveActivity={liveActivity}
                    pendingPermissions={
                      pendingPermissions[activeCase.id] ||
                      activeCase.pendingPermissions ||
                      []
                    }
                    openDialog={openDialog}
                    onOpenFileLink={(target, opts) =>
                      handleOpenFileLink(activeCase.id, target, opts)
                    }
                    onStopRun={async (runId) => {
                      await studio.stopRun(activeCase.id, runId);
                    }}
                    onRetryRun={async (run: CaseRun) => {
                      if (
                        run.status === "interrupted" &&
                        !window.confirm(
                          "An interrupted turn may already have affected its workspace. Check before retrying. Send the original request again?",
                        )
                      )
                        return;
                      if (run.attachments?.length && !run.sourceFiles?.length)
                        throw Error(
                          "Original files unavailable. Reattach them in a new message.",
                        );
                      if (
                        !["second_opinion", "handoff"].includes(run.kind) &&
                        (run.revision !== activeCase.currentRevision ||
                          run.runtimeId !== activeCase.defaultRuntimeId ||
                          run.providerId !== activeCase.defaultProviderId ||
                          run.model !== activeCase.defaultModel ||
                          run.routeVersion !== activeCase.routeVersion)
                      )
                        throw Error(
                          "This turn used a different destination or evidence revision. Use Edit in branch to review it before sending.",
                        );
                      const updated = await studio.startRun(activeCase.id, {
                        routeVersion: run.routeVersion,
                        attachments: run.sourceFiles || [],
                        handoffRunId: run.handoffFromRunId,
                        kind: run.kind,
                        revision: run.revision,
                        runtimeId: run.runtimeId,
                        providerId: run.providerId,
                        model: run.model,
                        question: run.question,
                      });
                      applyDoc(updated);
                    }}
                    onRespondPermission={async (requestId, optionId) => {
                      await studio.respondPermission(
                        activeCase.id,
                        requestId,
                        optionId,
                      );
                    }}
                    onToggleSettled={async () => {
                      const nextStatus =
                        activeCase.status === "Settled" ? "Active" : "Settled";
                      const updated = await studio.updateCase(activeCase.id, {
                        status: nextStatus,
                      });
                      applyDoc(updated);
                      await refreshWorkspace();
                    }}
                  />
                )}
              </div>

              {viewMode === "case" && activeCase?.archived && (
                <div className="ws-archive">
                  Archived · sending disabled
                  <button
                    className="s-btn"
                    onClick={() =>
                      void studio
                        .updateCase(activeCase.id, { archived: false })
                        .catch(fail)
                    }
                  >
                    Restore session
                  </button>
                </div>
              )}
              {viewMode === "case" && activeCase && !activeCase.archived && (
                <Composer
                  external={
                    boot.runtimes.find(
                      (rt) =>
                        rt.id === activeCase.defaultRuntimeId &&
                        !rt.bundled &&
                        !rt.useStudioProviders,
                    )?.name
                  }
                  onQueue={async (op, id, text) => {
                    await studio.queue(activeCase.id, op, id, text);
                  }}
                  onCommand={command}
                  key={`composer-${activeCase.id}-${activeCase.defaultRuntimeId}`}
                  c={activeCase}
                  providers={boot.providers}
                  onSendFollowup={async (
                    message: string,
                    files: SourceFile[],
                    selection: SelectedModel | null,
                    operationId: string,
                  ) => {
                    const previous = activeCase.runs
                      .slice(activeCase.contextStart || 0)
                      .findLast(
                        (r) =>
                          r.status === "completed" &&
                          !["second_opinion", "handoff"].includes(r.kind) &&
                          r.revision === activeCase.currentRevision,
                      );
                    const dest =
                      selection?.providerId || activeCase.defaultProviderId;
                    if (
                      previous &&
                      dest &&
                      (previous.providerId !== dest ||
                        previous.routeVersion !== selection?.routeVersion ||
                        previous.model !==
                          (selection?.model || activeCase.defaultModel)) &&
                      !window.confirm(
                        `Send to ${dest} · ${selection?.model || activeCase.defaultModel}? A new agent receives the current message and attachments, the scoped evidence and a bounded selection of prior questions and replies. Isolated opinions and previous attachments are excluded. Cancel and use Fresh context to exclude history.`,
                      )
                    )
                      throw Error("Not sent. Your draft is still here.");
                    await studio.submit(activeCase.id, {
                      operationId,
                      routeVersion: selection?.routeVersion,
                      kind: "followup",
                      revision: activeCase.currentRevision,
                      question: message,
                      attachments: files,
                      providerId:
                        selection?.providerId || activeCase.defaultProviderId,
                      model: selection?.model || activeCase.defaultModel,
                      consent: selection?.consent ?? false,
                    });
                  }}
                  onStopActive={async () => {
                    await studio.stopRun(activeCase.id);
                  }}
                  onChangeModel={async (selection) => {
                    await studio.updateCase(activeCase.id, {
                      defaultProviderId: selection.providerId,
                      routeVersion: selection.routeVersion,
                      defaultModel: selection.model,
                    });
                  }}
                  onChangePermissionMode={async (mode: PermissionModeId) => {
                    const updated = await studio.setPermissionMode(
                      activeCase.id,
                      mode,
                    );
                    applyDoc(updated);
                  }}
                  onOpenProfile={() => setDialog({ kind: "profile" })}
                  onOpenProvidersSettings={() => openSettings("models")}
                  onRefreshProviders={refreshWorkspace}
                />
              )}
            </main>

            {viewMode === "setup" && details && !overlay && (() => {
              const effDraft =
                setupDraft ||
                makeInitialSetupDraft({
                  projects: boot.projects,
                  profiles: boot.profiles,
                  connectors: boot.connectors,
                });
              const curMachine =
                boot.machines.machines.find(
                  (m) => m.id === (effDraft.machineId || "local"),
                ) || boot.machines.machines[0];
              const remote = curMachine?.kind === "ssh";
              const folderLabel =
                effDraft.mode === "Red"
                  ? "~/.drost-studio/engagements"
                  : (effDraft.mode === "Coding"
                      ? effDraft.workspacePath
                      : effDraft.fieldWorkspacePath
                    )
                      .replace(/[/\\]+$/, "")
                      .split(/[/\\]/)
                      .pop() || "Current checkout";
              return (
                <aside
                  className="fd setup-env-card"
                  aria-label="Environment overview"
                >
                  <div className="setup-env-list">
                    <button
                      type="button"
                      className="setup-env-row"
                      onClick={() => openSettings("machines")}
                    >
                      {remote ? <Server size={15} /> : <Laptop size={15} />}
                      <span className="truncate">
                        {curMachine?.label || "Local Machine"}
                        {boot.cases.length ? ` (${boot.cases.length})` : ""}
                      </span>
                    </button>
                    <div className="setup-env-row">
                      <FolderOpen size={15} />
                      <span className="truncate">{folderLabel}</span>
                    </div>
                    <div className="setup-env-row">
                      <Lock size={15} />
                      <span className="truncate">
                        {effDraft.permissionMode === "bypassPermissions"
                          ? "Full autonomy"
                          : effDraft.permissionMode === "acceptEdits"
                            ? "Auto-accept edits"
                            : "Supervised"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="setup-env-row"
                      onClick={() => openSettings("machines")}
                    >
                      <Plus size={15} />
                      <span className="truncate">Manage SSH machines</span>
                    </button>
                    <div className="setup-env-sep" />
                    <div className="setup-env-row">
                      <DrostModeMark mode={effDraft.mode} size={14} />
                      <span className="truncate">{effDraft.mode} Agent</span>
                      <small>ACP v1</small>
                    </div>
                    <p className="setup-env-caption">
                      Workspace &amp; evidence details appear here once this
                      thread starts.
                    </p>
                  </div>
                </aside>
              );
            })()}

            {viewMode === "case" &&
              activeCase &&
              fileDockOpen &&
              activeFilePanel && (
                <>
                  {fileDockOverlay && (
                    <button
                      type="button"
                      className="shade"
                      aria-label="Dismiss file panel"
                      onClick={() => closeFileDock(activeCase.id)}
                    />
                  )}
                  <FilePreviewDock
                    c={activeCase}
                    tabs={activeFilePanel.tabs}
                    activeTabId={activeFilePanel.activeTabId}
                    width={shownFilePanelWidth}
                    overlay={fileDockOverlay}
                    explorerOpen={activeFilePanel.explorerOpen}
                    onToggleExplorer={() =>
                      setFilePanelsByCase((prev) => {
                        const cur = prev[activeCase.id];
                        if (!cur) return prev;
                        return {
                          ...prev,
                          [activeCase.id]: {
                            ...cur,
                            explorerOpen: !cur.explorerOpen,
                          },
                        };
                      })
                    }
                    onResize={(next) =>
                      setFilePanelWidth(
                        Math.max(
                          340,
                          Math.min(Math.floor(available * 0.65), Math.round(next)),
                        ),
                      )
                    }
                    onSelectTab={(tabId) =>
                      setFilePanelsByCase((prev) => {
                        const cur = prev[activeCase.id];
                        if (!cur) return prev;
                        return {
                          ...prev,
                          [activeCase.id]: { ...cur, activeTabId: tabId },
                        };
                      })
                    }
                    onCloseTab={(tabId) =>
                      setFilePanelsByCase((prev) => {
                        const cur = prev[activeCase.id];
                        if (!cur) return prev;
                        const idx = cur.tabs.findIndex((t) => t.id === tabId);
                        const tabs = cur.tabs.filter((t) => t.id !== tabId);
                        if (tabs.length === 0) {
                          return {
                            ...prev,
                            [activeCase.id]: {
                              ...cur,
                              open: false,
                              tabs: [],
                              activeTabId: "",
                            },
                          };
                        }
                        const nextActive =
                          cur.activeTabId === tabId
                            ? tabs[Math.min(idx, tabs.length - 1)].id
                            : cur.activeTabId;
                        return {
                          ...prev,
                          [activeCase.id]: {
                            ...cur,
                            tabs,
                            activeTabId: nextActive,
                          },
                        };
                      })
                    }
                    onCloseDock={() => closeFileDock(activeCase.id)}
                    onPopOutModal={(req) => {
                      closeFileDock(activeCase.id);
                      setFileModal({ caseId: activeCase.id, req });
                    }}
                    onNavigateTarget={(target, opts) => {
                      openFileInPanel(
                        activeCase.id,
                        {
                          target,
                          baseDir: opts?.baseDir,
                          requestId: Date.now(),
                        },
                        target === "." || target.endsWith("/"),
                      );
                    }}
                    onOpenFolder={(dirRel) => {
                      openFileInPanel(
                        activeCase.id,
                        {
                          target: dirRel ? `${dirRel}/` : ".",
                          baseDir: "",
                          requestId: Date.now(),
                        },
                        true,
                      );
                    }}
                    onOpenWorkspaceReview={() => openReview()}
                    onNotice={tell}
                  />
                </>
              )}

            {viewMode === "case" && activeCase && details && !fileDockOpen && (
              <>
                {overlay && (
                  <button
                    type="button"
                    className="shade"
                    aria-label="Dismiss details"
                    onClick={() => setDetails(false)}
                  />
                )}
                <FieldDock
                  key={activeCase.id}
                  c={activeCase}
                  page={dockPage}
                  change={page}
                  request={source}
                  inspect={inspect}
                  width={shownWidth}
                  resize={resizeDock}
                  overlay={overlay}
                  close={() => setDetails(false)}
                  plans={livePlans}
                  tools={liveTools}
                  permissions={
                    pendingPermissions[activeCase.id] ??
                    activeCase.pendingPermissions ??
                    []
                  }
                  review={openReview}
                  files={(view) => {
                    targetFile(view);
                    show("review");
                  }}
                  second={(revision) =>
                    setDialog({ kind: "compare", revision })
                  }
                  jump={(runId) => {
                    if (overlay) setDetails(false);
                    setJump({
                      caseId: activeCase.id,
                      runId,
                      seq: openSeq.current,
                    });
                  }}
                >
                  <Inspector
                    c={activeCase}
                    runtimes={boot.runtimes}
                    openDialog={openDialog}
                    onTogglePin={async () => {
                      const updated = await studio.updateCase(activeCase.id, {
                        pinned: !activeCase.pinned,
                      });
                      applyDoc(updated);
                      await refreshWorkspace();
                    }}
                    onToggleSettled={async () => {
                      const nextStatus =
                        activeCase.status === "Settled" ? "Active" : "Settled";
                      const updated = await studio.updateCase(activeCase.id, {
                        status: nextStatus,
                      });
                      applyDoc(updated);
                      await refreshWorkspace();
                    }}
                    onReuseSetup={() => {
                      const cfg = activeCase.config;
                      openNewSession(activeCase.projectId, activeCase.mode, {
                        projectId: activeCase.projectId || "",
                        mode: activeCase.mode,
                        subject:
                          cfg.subject === "Events" ||
                          cfg.subject === "Workspace"
                            ? "Web App"
                            : (cfg.subject as RedSubject),
                        machineId: cfg.machineId || "local",
                        workspacePath:
                          activeCase.mode === "Coding"
                            ? cfg.workspacePath || ""
                            : "",
                        fieldWorkspacePath: "",
                        permissionMode: activeCase.permissionMode || "default",
                        target: cfg.target,
                        loginLabel: cfg.loginLabel,
                        redAuth: makeDefaultRedAuth(cfg.redAuth),
                        includeSubdomains: cfg.includeSubdomains,
                        probeHttp: false,
                        notes: cfg.notes,
                        sourceType:
                          cfg.sourceType === "local_workspace" ||
                          cfg.sourceType === "remote_workspace"
                            ? "sample_stream"
                            : cfg.sourceType,
                        streamIndex: cfg.streamIndex,
                        rangeIndex: cfg.rangeIndex,
                        query: cfg.query,
                        rawText: "",
                        title: "",
                        question: "",
                        profileId: activeCase.profile.id,
                        runtimeId: activeCase.defaultRuntimeId,
                        files: [],
                      });
                    }}
                    onRemoveFinding={async (findingId) => {
                      const updated = await studio.removeFinding(
                        activeCase.id,
                        findingId,
                      );
                      applyDoc(updated);
                      await refreshWorkspace();
                    }}
                  />
                </FieldDock>
              </>
            )}
          </div>
        </div>
      )}

      {note && (
        <div role="status" className="ws-alert">
          {note}
          <button aria-label="Dismiss message" onClick={() => tell("")}>
            <X size={15} />
          </button>
        </div>
      )}
      {surface === "catalog" && activeCase && (
        <Catalog c={activeCase} boot={boot} onClose={() => show(null)} />
      )}
      {surface === "projects" && (
        <ProjectSettings
          boot={boot}
          initialId={
            viewMode === "setup" ? setupDraft?.projectId : activeCase?.projectId
          }
          onClose={() => show(null)}
        />
      )}
      {surface === "search" && (
        <Palette
          cases={boot.cases.filter((c) => !c.archived)}
          commands={commands}
          onOpen={(id, runId) => void openCase(id, runId)}
          onClose={() => show(null)}
        />
      )}
      {surface === "review" &&
        (activeCase?.mode === "Coding" || activeCase?.mode === "Red") && (
          <Files initial={fileView} c={activeCase} onClose={() => show(null)} />
        )}
      {(surface === "compare" ||
        (surface === "review" &&
          activeCase?.mode !== "Coding" &&
          activeCase?.mode !== "Red")) &&
        activeCase && (
          <Review
            target={surface === "review" ? reviewTarget : undefined}
            compare={surface === "compare"}
            c={activeCase}
            siblings={boot.cases.filter(
              (c) =>
                c.familyId === activeCase.familyId && c.id !== activeCase.id,
            )}
            onClose={() => show(null)}
            onRefresh={refreshWorkspace}
          />
        )}
      {(surface === "inbox" || surface === "archive") && (
        <Modal
          title={surface === "archive" ? "Archive" : "Inbox & approvals"}
          close={() => show(null)}
        >
          <div className="ws-list">
            {(() => {
              const rows = boot.cases.filter((c) =>
                surface === "archive"
                  ? c.archived
                  : !c.archived &&
                    (c.needsApproval ||
                      c.unread ||
                      c.lastStatus === "interrupted" ||
                      c.lastStatus === "failed"),
              );
              return !rows.length ? (
                <p>
                  {surface === "archive"
                    ? "No archived conversations."
                    : "You’re caught up."}
                </p>
              ) : (
                rows.map((c) => (
                  <button key={c.id} onClick={() => void openCase(c.id)}>
                    {c.title}
                    <small>
                      {c.projectName || c.mode} ·{" "}
                      {c.archived
                        ? "View archived session"
                        : c.needsApproval
                          ? "Needs approval"
                          : c.lastStatus || "Unread"}
                    </small>
                  </button>
                ))
              );
            })()}
          </div>
        </Modal>
      )}
      {surface === "agents" && activeCase && (
        <Modal title="Choose a runtime" close={() => show(null)}>
          <div className="ws-list">
            <p>
              Changing runtimes starts fresh context with supervised
              permissions. Existing history remains visible. Review the
              destination before sending.
            </p>
            {boot.runtimes
              .filter((r) => !r.referenceOnly)
              .map((r) => (
                <button
                  key={r.id}
                  disabled={
                    !r.available || activeCase.defaultRuntimeId === r.id
                  }
                  onClick={() =>
                    void studio
                      .updateCase(activeCase.id, { defaultRuntimeId: r.id })
                      .then(() => show(null))
                      .catch(fail)
                  }
                >
                  {r.name}
                  <small>
                    {!r.available
                      ? "Unavailable"
                      : r.id === activeCase.defaultRuntimeId
                        ? "Current"
                        : r.bundled || r.useStudioProviders
                          ? "Studio providers"
                          : "Uses its own provider"}
                  </small>
                </button>
              ))}
          </div>
        </Modal>
      )}
      {surface === "locate" &&
      activeCase &&
      activeCase.config.machineId &&
      activeCase.config.machineId !== "local" ? (
        <FolderBrowserModal
          machine={
            boot.machines.machines.find(
              (m) => m.id === activeCase.config.machineId,
            ) || {
              id: activeCase.config.machineId,
              kind: "ssh",
              label: activeCase.config.machineLabel || activeCase.config.machineId,
              host: activeCase.config.machineLabel || "",
              user: "",
              port: 22,
              identityFile: "",
              proxyJump: "",
              knownHostsPolicy: "accept-new",
              remoteRuntimePath: "",
              defaultWorkspacePath: activeCase.config.workspacePath || "",
              hasPassword: false,
              status: "connected",
              platform: null,
              remoteHome: "",
            }
          }
          initialPath={activeCase.config.workspacePath || ""}
          onSelect={(chosenPath) => {
            void studio
              .relocate(activeCase.id, chosenPath, activeCase.config.machineId)
              .then((result) => {
                show(null);
                if (!result) return;
                applyDoc(result);
                tell("Remote folder rebound and context reset.");
              })
              .catch(fail);
          }}
          onClose={() => show(null)}
        />
      ) : (
        (surface === "reset" || surface === "locate") &&
        activeCase && (
          <Modal title="Start fresh context?" close={() => show(null)}>
            <div className="ws-confirm">
              This keeps your transcript and draft. Earlier replies will no
              longer go to the agent. Permissions return to supervised.{" "}
              {surface === "locate"
                ? "Choose a new folder; no files are moved."
                : "The current evidence stays pinned."}
              <div>
                <button className="s-btn" onClick={() => show(null)}>
                  Cancel
                </button>
                <button
                  className="primary"
                  onClick={() =>
                    void (
                      surface === "locate" ? studio.relocate : studio.fresh
                    )(activeCase.id)
                      .then((result) => {
                        show(null);
                        if (!result) return;
                        tell("Context reset. Existing replies retained.");
                      })
                      .catch(fail)
                  }
                >
                  Continue
                </button>
              </div>
            </div>
          </Modal>
        )
      )}
      {fileModal && activeCase && fileModal.caseId === activeCase.id && (
        <FilePreviewModal
          c={activeCase}
          initialRequest={fileModal.req}
          onClose={() => setFileModal(null)}
          onOpenInPanel={(req) => openFileInPanel(activeCase.id, req)}
          onOpenWorkspaceReview={() => openReview()}
          onNotice={tell}
        />
      )}
      {dialog !== null && (
        <Dialogs
          topic={dialog}
          close={() => setDialog(null)}
          activeCase={activeCase}
          projects={boot.projects}
          runtimes={boot.runtimes}
          providers={boot.providers}
          filter={filter}
          setFilter={setFilter}
          onUpdatedCase={(next) => {
            applyDoc(next);
            void refreshWorkspace();
          }}
          onDeletedCase={async (caseId) => {
            const res = await studio.deleteCase(caseId);
            await refreshWorkspace();
            if (
              viewSeq !== openSeq.current ||
              activeCaseIdRef.current !== caseId
            )
              return;
            if (res.cases.length > 0) {
              await openCase(res.cases[0].id);
            } else {
              setActiveCase(null);
              openNewSession();
            }
          }}
          onOpenSettings={(tab) => openSettings(tab || "models")}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
