import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Command,
  CornerDownLeft,
  MessageSquare,
  Search,
  TextSearch,
  X,
  type LucideIcon,
} from "lucide-react";
import { formatAge, studio, type CaseSummary } from "./api";
import { IconButton } from "./Controls";

interface Props {
  cases: CaseSummary[];
  commands: { title: string; shortcut?: string; run: () => void }[];
  onOpen: (id: string, runId?: string) => void;
  onClose: () => void;
}

type Result = Props["commands"][number] & {
  section: string;
  icon: LucideIcon;
  detail?: string;
};

type Search = {
  query: string;
  hits: Awaited<ReturnType<typeof studio.searchThreads>>;
  failed?: boolean;
};

function highlight(text: string, query: string) {
  const start = text.toLowerCase().indexOf(query);
  if (!query || start < 0) return text;
  const end = start + query.length;
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

export function Palette({ cases, commands, onOpen, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const [input, setInput] = useState("");
  const [cursor, setCursor] = useState(0);
  const [search, setSearch] = useState<Search>();
  const onlyCommands = input.trimStart().startsWith(">");
  const query = input.trim().replace(/^>\s*/, "");
  const transcriptQuery = onlyCommands ? "" : query;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => el.close();
  }, []);

  useEffect(() => {
    if (!transcriptQuery) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const hits = await studio.searchThreads(transcriptQuery);
        if (!cancelled) setSearch({ query: transcriptQuery, hits });
      } catch {
        if (!cancelled)
          setSearch({ query: transcriptQuery, hits: [], failed: true });
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [transcriptQuery]);

  const needle = query.toLowerCase();
  const words = needle.split(/\s+/);
  function matches(text: string) {
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word));
  }
  const actions: Result[] = commands
    .filter((c) => matches(c.title))
    .map((c) => ({
      ...c,
      section: "Commands",
      icon: Command,
    }));
  const sessions: Result[] = [];
  const transcripts: Result[] = [];
  const reply =
    transcriptQuery && search?.query === transcriptQuery ? search : undefined;
  if (!onlyCommands) {
    const byId = new Map(cases.map((c) => [c.id, c]));
    const local = query
      ? cases.filter((c) =>
          matches(
            [
              c.title,
              c.mode,
              c.projectName,
              c.group,
              c.subject,
              c.sourceLabel,
              c.id,
            ].join(" "),
          ),
        )
      : cases.filter((c) => !c.archived).slice(0, 5);
    for (const c of local) {
      sessions.push({
        section: query ? "Sessions" : "Recent sessions",
        title: c.title,
        detail: [c.projectName, c.mode, c.archived && "Archived"]
          .filter(Boolean)
          .join(" · "),
        shortcut: formatAge(c.updatedAt),
        icon: MessageSquare,
        run: () => onOpen(c.id),
      });
    }
    for (const hit of reply?.hits ?? []) {
      transcripts.push({
        section: "Transcripts",
        title: byId.get(hit.id)?.title || hit.id,
        detail: hit.snippet,
        icon: TextSearch,
        run: () => onOpen(hit.id, hit.runId),
      });
    }
  }
  const results = [...actions, ...sessions, ...transcripts];
  const active = Math.min(cursor, results.length - 1);
  useLayoutEffect(() => {
    document
      .getElementById(`${listId}-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [listId, active, input]);

  function choose(result: Result) {
    onClose();
    result.run();
  }

  return (
    <dialog
      className="nav-palette"
      ref={dialog}
      aria-label="Command palette"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <header>
        <Search size={18} />
        <input
          className="grow"
          aria-label="Search sessions, transcripts and commands"
          placeholder="Search sessions, transcripts and commands…"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            active >= 0 ? `${listId}-${active}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !results.length) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setCursor(
                (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
                  results.length,
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(results[active]);
            }
          }}
        />
        <IconButton icon={X} label="Close palette" action={onClose} />
      </header>
      <div className="nav-results">
        <div role="listbox" id={listId} aria-label="Results">
          {results.map(
            ({ section, title, icon: Icon, detail, shortcut }, i) => (
              <div key={`${section}-${i}`} role="presentation">
                {section !== results[i - 1]?.section && (
                  <div className="rail-subhead" role="presentation">
                    {section}
                  </div>
                )}
                <div
                  role="option"
                  aria-selected={i === active}
                  id={`${listId}-${i}`}
                  onPointerMove={() => {
                    if (i !== active) setCursor(i);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(results[i])}
                >
                  <Icon size={16} />
                  <div className="grow">
                    <div className="truncate">{highlight(title, needle)}</div>
                    {detail && (
                      <small className="truncate" title={detail}>
                        {highlight(detail, needle)}
                      </small>
                    )}
                  </div>
                  {shortcut && <kbd>{shortcut}</kbd>}
                  {active === i && <CornerDownLeft size={14} />}
                </div>
              </div>
            ),
          )}
        </div>
        <div role="status" className="caption">
          {transcriptQuery && !reply
            ? "Searching transcripts…"
            : reply?.failed
              ? "Transcript search unavailable."
              : !results.length
                ? "No results found."
                : null}
        </div>
      </div>
      <footer>
        <span className="grow">
          <kbd>&gt;</kbd> Commands only
        </span>
        <span>
          <kbd>↑ ↓</kbd> Navigate
        </span>
        <span>
          <kbd>↵</kbd> Select
        </span>
      </footer>
    </dialog>
  );
}
