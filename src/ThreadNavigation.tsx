import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ChevronDown,
  ChevronUp,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { IconButton } from "./Controls";
import type { CaseRun } from "./api";
import { visibleSettledRunAnswer } from "./turnFold";

// No message content goes to browser storage. A null position follows the tail.
const positions = new Map<string, number | null>();
type Lane = RefObject<HTMLDivElement | null>;

export function useThreadScroll(
  id: string,
  permissionRun?: string,
  jump?: { runId: string; seq: number },
  runCount = 0,
) {
  const lane = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const prevRunCountRef = useRef(runCount);
  const [away, setAway] = useState(false);
  const [target, setTarget] = useState("");

  useLayoutEffect(() => {
    const content = lane.current!;
    const viewport = content.parentElement!;
    const saved = positions.get(id);
    followingRef.current = saved == null;
    prevRunCountRef.current = runCount;
    let programmatic = false;
    let lastTop = saved ?? viewport.scrollHeight;

    const syncAway = () => {
      const dist =
        viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
      if (dist <= 32) {
        followingRef.current = true;
      }
      setAway(!followingRef.current && dist > 32);
    };

    const track = () => {
      const curTop = viewport.scrollTop;
      if (!programmatic) {
        const dist =
          viewport.scrollHeight - viewport.clientHeight - curTop;
        if (curTop < lastTop - 2 && dist > 16) {
          followingRef.current = false;
        } else if (dist <= 32) {
          followingRef.current = true;
        }
      }
      lastTop = curTop;
      setAway(
        !followingRef.current &&
          viewport.scrollHeight - viewport.clientHeight - curTop > 16,
      );
    };

    const follow = () => {
      if (followingRef.current) {
        programmatic = true;
        viewport.scrollTop = viewport.scrollHeight;
        lastTop = viewport.scrollTop;
        programmatic = false;
        setAway(false);
      } else {
        syncAway();
      }
    };

    programmatic = true;
    viewport.scrollTop = saved ?? viewport.scrollHeight;
    lastTop = viewport.scrollTop;
    programmatic = false;
    syncAway();

    viewport.addEventListener("scroll", track, { passive: true });
    // Observe both: output/permission cards grow the lane, drafts resize its viewport.
    const observer = new ResizeObserver(follow);
    observer.observe(viewport);
    observer.observe(content);
    return () => {
      positions.set(id, followingRef.current ? null : viewport.scrollTop);
      viewport.removeEventListener("scroll", track);
      observer.disconnect();
    };
  }, [id]);

  useLayoutEffect(() => {
    if (runCount > prevRunCountRef.current) {
      followingRef.current = true;
      const viewport = lane.current?.parentElement;
      if (viewport) {
        viewport.scrollTop = viewport.scrollHeight;
      }
      setAway(false);
    }
    prevRunCountRef.current = runCount;
  }, [runCount]);

  useLayoutEffect(() => {
    setTarget("");
    if (!jump) return;
    const run = Array.from(
      lane.current!.querySelectorAll<HTMLElement>("[data-run-id]"),
    ).find((el) => el.dataset.runId === jump.runId);
    if (!run) return;
    followingRef.current = false;
    run.scrollIntoView({ block: "start" });
    // Update tail-follow immediately, before the resize observer's first callback.
    run.closest(".lane")?.parentElement?.dispatchEvent(new Event("scroll"));
    setTarget(jump.runId);
    const timer = window.setTimeout(() => setTarget(""), 2200);
    return () => window.clearTimeout(timer);
  }, [id, jump]);

  const latest = away && (
    <div className="dc-latest">
      <button
        type="button"
        onClick={() => {
          const viewport = lane.current!.parentElement!;
          const permission =
            permissionRun && lane.current?.querySelector(".perm-card");
          if (permission) {
            permission.scrollIntoView({ block: "center" });
          } else {
            followingRef.current = true;
            viewport.scrollTop = viewport.scrollHeight;
            setAway(false);
          }
        }}
      >
        {permissionRun ? (
          <>
            <ShieldAlert size={13.5} /> Permission required
          </>
        ) : (
          <>
            <ChevronDown size={13.5} /> Scroll to end
          </>
        )}
      </button>
    </div>
  );
  return { lane, target, latest };
}

// Search rendered text, not hidden markup. CSS highlights don't mutate React's
// DOM, disrupt selection, or turn untrusted strings into selectors/HTML.
function findRanges(lane: HTMLElement, query: string) {
  const results: Range[] = [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(literal, "giu");
  for (const root of lane.querySelectorAll(".question, .draft")) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (
        node.parentElement?.closest(
          ".copy-text, .dc-actions, .byline, .perm-card-actions, .snippet .split, .md-table-actions, [data-thread-find-ignore]",
        )
      )
        continue;
      for (const match of (node.nodeValue || "").matchAll(regex)) {
        const range = new Range();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        results.push(range);
        if (results.length >= 2000) return results;
      }
    }
  }
  return results;
}

export function ThreadFind({ lane }: { lane: Lane }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [count, setCount] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);

  function close() {
    setOpen(false);
    previous.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || e.isComposing) return;
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f"
      ) {
        e.preventDefault();
        if (!open) previous.current = document.activeElement as HTMLElement;
        setOpen(true);
        input.current?.select();
      } else if (open && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open]);
  useLayoutEffect(() => {
    if (open) input.current?.select();
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !query) return;
    const root = lane.current!;
    function paint(jump: boolean) {
      const ranges = findRanges(root, query);
      setCount(ranges.length);
      const current = ranges[index] || ranges[0];
      if (index && !ranges[index]) setIndex(0);
      CSS.highlights.set("drost-results", new Highlight(...ranges));
      CSS.highlights.delete("drost-current");
      if (!current) return;
      CSS.highlights.set("drost-current", new Highlight(current));
      if (jump) {
        const el = current.startContainer.parentElement!;
        const viewport = root.parentElement!;
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        viewport.scrollTop +=
          current.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top -
          viewport.clientHeight * 0.45;
      }
    }
    paint(true);
    let frame = 0;
    const observer = new MutationObserver((records) => {
      if (
        !frame &&
        records.some((r) =>
          r.target.parentElement?.closest(".run-block,.question"),
        )
      ) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          paint(false);
        });
      }
    });
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      CSS.highlights.delete("drost-results");
      CSS.highlights.delete("drost-current");
    };
  }, [open, query, index, lane]);

  if (!open) return null;
  const move = (step: number) => {
    if (count) setIndex((index + step + count) % count);
  };
  return (
    <div className="dc-find" role="search" aria-label="Find in thread">
      <div>
        <Search size={14} />
        <input
          ref={input}
          type="text"
          aria-label="Find in thread"
          placeholder="Find in thread"
          maxLength={256}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              move(e.shiftKey ? -1 : 1);
            }
          }}
        />
        <span aria-live="polite">
          {query &&
            (count
              ? `${index + 1}/${count}${count === 2000 ? "+" : ""}`
              : "No matches")}
        </span>
        <IconButton
          icon={ChevronUp}
          label="Previous match"
          disabled={!count || !query}
          action={() => move(-1)}
        />
        <IconButton
          icon={ChevronDown}
          label="Next match"
          disabled={!count || !query}
          action={() => move(1)}
        />
        <IconButton icon={X} label="Close find" action={close} />
      </div>
    </div>
  );
}

function stripMarkdownPreview(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[#>*+-]+\s+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

export function TurnScrubber({
  runs,
  lane,
  liveChunks,
}: {
  runs: CaseRun[];
  lane: Lane;
  liveChunks: Record<string, string>;
}) {
  const [activeId, setActiveId] = useState<string>(runs[0]?.id || "");
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    const root = lane.current;
    const viewport = root?.parentElement;
    if (!root || !viewport || !runs.length) return;

    const updateActive = () => {
      const blocks = Array.from(
        root.querySelectorAll<HTMLElement>("[data-run-id]"),
      );
      if (!blocks.length) return;
      const threshold = viewport.getBoundingClientRect().top + 140;
      let chosen = blocks[0].dataset.runId || "";
      for (const el of blocks) {
        if (el.getBoundingClientRect().top <= threshold) {
          chosen = el.dataset.runId || chosen;
        } else {
          break;
        }
      }
      setActiveId(chosen);
    };

    updateActive();
    viewport.addEventListener("scroll", updateActive, { passive: true });
    window.addEventListener("resize", updateActive);
    return () => {
      viewport.removeEventListener("scroll", updateActive);
      window.removeEventListener("resize", updateActive);
    };
  }, [lane, runs]);

  if (!runs.length) return null;

  const jumpToRun = (runId: string) => {
    const el = lane.current?.querySelector<HTMLElement>(
      `[data-run-id="${CSS.escape(runId)}"]`,
    );
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveId(runId);
    }
  };

  const hoveredIdx = hoveredId
    ? runs.findIndex((r) => r.id === hoveredId)
    : -1;

  return (
    <nav
      className="turn-scrubber"
      aria-label="Conversation prompts"
      onMouseLeave={() => setHoveredId(null)}
    >
      {runs.map((run, idx) => {
        const isCurrent = run.id === activeId;
        const isHovered = run.id === hoveredId;
        const dist =
          hoveredIdx < 0 ? undefined : String(Math.min(3, Math.abs(idx - hoveredIdx)));
        const promptTitle =
          run.question?.trim() || `Turn ${idx + 1}`;
        const rawAnswer =
          run.status === "running"
            ? (liveChunks[run.id] ?? run.answer)
            : visibleSettledRunAnswer(run);
        const answerSnippet = rawAnswer
          ? stripMarkdownPreview(rawAnswer)
          : run.status === "running"
            ? "Working…"
            : "";

        return (
          <div key={run.id} className="turn-scrub-item">
            <button
              type="button"
              className={`turn-scrub-tick ${isCurrent ? "active" : ""}`}
              data-in-view={isCurrent ? "true" : undefined}
              data-dist={dist}
              aria-label={`Jump to prompt ${idx + 1}: ${promptTitle.slice(0, 60)}`}
              aria-current={isCurrent ? "step" : undefined}
              onMouseEnter={() => setHoveredId(run.id)}
              onFocus={() => setHoveredId(run.id)}
              onBlur={() =>
                setHoveredId((cur) => (cur === run.id ? null : cur))
              }
              onClick={() => jumpToRun(run.id)}
            >
              <i />
            </button>

            {isHovered && (
              <div
                className="turn-scrub-card"
                role="tooltip"
                onClick={() => jumpToRun(run.id)}
              >
                <strong>{promptTitle}</strong>
                {answerSnippet && <p>{answerSnippet}</p>}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
