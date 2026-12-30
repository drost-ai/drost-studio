import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  ListOrdered,
  Pause,
  Pencil,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { describeError, type CaseDetail, type SourceFile } from "./api";
import { CopyText, IconButton, Modal } from "./Controls";

type Option = [value: string, label: string];
const commands: Option[] = [
  ["fresh", "Fresh context"],
  ["resume", "Resume paused queue"],
  ["thread", "New thread"],
  ["branch", "Branch this thread"],
  ["search", "Search workspace"],
  ["settings", "Open settings"],
  ["compare", "Compare drafts"],
  ["review", "Review changes"],
  ["templates", "Prompt templates"],
  ["stash", "Stashed prompts"],
  ["skills", "Browse skills"],
  ["history", "Prompt history"],
];

type Completion = {
  kind: "command" | "reference" | "skill";
  start: number;
  end: number;
  label: string;
  options: Option[];
  note?: string;
};

// Suggestions are a view of the frozen snapshot, not a file search. The two
// columns stay separate: only the literal ref can be inserted into a draft.
export function getCompletions(
  c: CaseDetail,
  text: string,
  end: number,
  revision: number,
): Completion | null {
  if (end === text.length && /^\/[a-z]*$/i.test(text)) {
    const options = commands.filter(([name]) =>
      name.startsWith(text.slice(1).toLowerCase()),
    );
    return options.length
      ? { kind: "command", start: 0, end, label: "Slash commands", options }
      : null;
  }
  // Don't capture addresses, mid-word edits or ordinary $variables / prices.
  if (end < text.length && !/[\s),.;!?]/.test(text[end])) return null;
  const token = text.slice(0, end).match(/(?:^|[\s(])([@$])([^\s@$()[\]]*)$/);
  if (!token) return null;
  const query = token[2].toLowerCase();
  const start = end - token[2].length - 1;
  if (token[1] === "$") {
    if (!"skills".startsWith(query)) return null;
    return {
      kind: "skill",
      start,
      end,
      label: "Skills",
      options: [["skills", "Browse skills"]],
    };
  }

  if (c.mode === "Coding" || c.mode === "Red") return null;

  const snapshot = c.revisions.find((s) => s.revision === c.currentRevision);
  // Prefer ID hits: a matching actor or filename must not push an exact
  // reference below the visible result limit.
  const byId: Option[] = [];
  const byLabel: Option[] = [];
  if (snapshot && revision === snapshot.revision) {
    const add = (ref: string, label: string) => {
      if (!ref.startsWith(`E${revision}#`)) return;
      if (ref.toLowerCase().includes(query)) byId.push([ref, label]);
      else if (!query.includes("#") && label.toLowerCase().includes(query))
        byLabel.push([ref, label]);
    };
    for (const row of snapshot.rows) {
      if (typeof row.ref === "string" && /^E\d+#\d{1,4}$/.test(row.ref))
        add(
          row.ref,
          [row.actor, row.action, row.outcome].filter(Boolean).join(" · "),
        );
    }
    for (const file of snapshot.artifacts) {
      if (typeof file.ref === "string" && /^E\d+#file-\d+$/.test(file.ref))
        add(file.ref, file.name);
    }
  }
  const matches = byId.concat(byLabel);
  const limit = 24;
  return {
    kind: "reference",
    start,
    end,
    label: `Evidence references · E${c.currentRevision}`,
    options: matches.slice(0, limit),
    note:
      revision !== c.currentRevision
        ? "Revision changed. Type again to search."
        : !snapshot
          ? "Snapshot unavailable"
          : matches.length === 0
            ? "No matching references"
            : matches.length > limit
              ? `ID only · ${limit} of ${matches.length} · Filter by typing`
              : "Insert ID only",
  };
}

export function CompletionList({
  menu,
  index,
  pick,
}: {
  menu: Completion;
  index: number;
  pick: (value: string) => void;
}) {
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [index, menu.options[index]?.[0]]);
  return (
    <div className="dc-commands">
      <div className="dc-command-head split" role="status">
        <strong>{menu.label}</strong>
        {menu.note && <span>{menu.note}</span>}
      </div>
      <div role="listbox" aria-label={menu.label} id="dc-commands">
        {menu.options.map(([value, label], i) => (
          <button
            type="button"
            key={value}
            className="dc-command"
            id={`dc-command-${i}`}
            role="option"
            tabIndex={-1}
            ref={index === i ? selected : undefined}
            aria-selected={index === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(value)}
          >
            <span className="code">
              {menu.kind === "command"
                ? `/${value}`
                : menu.kind === "skill"
                  ? "$"
                  : value}
            </span>
            <span className="truncate grow" title={label}>
              {label}
            </span>
            {index === i && <kbd aria-hidden="true">↵</kbd>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Attachment({
  file,
  remove,
}: {
  file: SourceFile;
  remove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const bytes = new TextEncoder().encode(file.text).byteLength;
  return (
    <>
      <span className="file-chip">
        <button
          type="button"
          aria-label={`Preview ${file.name}`}
          title={`${file.name} · ${bytes.toLocaleString()} bytes`}
          onClick={() => setOpen(true)}
        >
          <FileCode2 size={13} />
          <span className="truncate">{file.name}</span>
        </button>
        {remove && (
          <button
            type="button"
            aria-label={`Remove ${file.name}`}
            onClick={remove}
          >
            <X size={12} />
          </button>
        )}
      </span>
      {open && (
        <Modal wide title="Attachment preview" close={() => setOpen(false)}>
          <div className="dc-file-preview">
            <div className="split">
              <strong>{file.name}</strong>
              <CopyText label="Copy file" text={file.text} />
            </div>
            <span className="caption">
              UTF-8 · {bytes.toLocaleString()} bytes
            </span>
            <pre>{file.text}</pre>
          </div>
        </Modal>
      )}
    </>
  );
}

export type QueueAction = (
  op: "cancel" | "edit" | "up" | "down" | "resume" | "pause",
  itemId?: string,
  text?: string,
) => Promise<void>;

export function QueueList({
  c,
  onQueue,
}: {
  c: CaseDetail;
  onQueue: QueueAction;
}) {
  const [folded, setFolded] = useState(false);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = c.queue || [];
  const paused = c.queuePaused;
  const missing = edit && !list.some((item) => item.id === edit.id);
  if (!list.length && !paused && !edit && !c.queueError && !error) return null;

  async function act(...args: Parameters<QueueAction>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onQueue(...args);
      if (args[0] === "edit") setEdit(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Message queue" className="dc-queue">
      <div className="split">
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
        >
          {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <ListOrdered size={14} className="teal" />
          <span aria-live="polite">
            {list.length} queued
            {paused && <span className="perm-warn"> · Queue paused</span>}
          </span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void act(paused ? "resume" : "pause")}
        >
          {paused ? (
            <>
              <Play size={12} />
              Resume queue
            </>
          ) : (
            <>
              <Pause size={12} />
              Pause queue
            </>
          )}
        </button>
      </div>
      {(error || c.queueError) && (
        <div className="dc-warning" role="alert">
          Queue: {error || c.queueError}
        </div>
      )}
      {!folded && (
        <div className="dc-queue-items">
          {missing && (
            <div className="dc-queue-row">
              No longer queued.
              <CopyText text={edit.text} label="Copy edits" />
              <IconButton
                label="Discard edits"
                icon={X}
                action={() => setEdit(null)}
              />
            </div>
          )}
          {list.map((item, i) => (
            <div key={item.id} className="dc-queue-row">
              <span className="code">{i + 1}</span>
              {edit?.id === item.id ? (
                <>
                  <div className="grow">
                    <textarea
                      rows={2}
                      autoFocus
                      aria-label="Edit queued message"
                      aria-keyshortcuts="Control+Enter Meta+Enter Escape"
                      aria-describedby="dc-queue-help"
                      value={edit.text}
                      disabled={busy}
                      maxLength={12000}
                      onChange={(e) =>
                        setEdit({ ...edit, text: e.target.value })
                      }
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setEdit(null);
                        }
                        if (
                          e.key === "Enter" &&
                          (e.metaKey || e.ctrlKey) &&
                          edit.text.trim()
                        ) {
                          e.preventDefault();
                          void act("edit", item.id, edit.text.trim());
                        }
                      }}
                    />
                    <div id="dc-queue-help" className="caption">
                      {!paused && (
                        <span className="perm-warn">
                          Pause to prevent this turn from starting.{" "}
                        </span>
                      )}
                      Ctrl/⌘ Enter saves · Esc cancels
                    </div>
                  </div>
                  <IconButton
                    label="Save queued message"
                    icon={Check}
                    disabled={busy || !edit.text.trim()}
                    action={() => void act("edit", item.id, edit.text.trim())}
                  />
                  <IconButton
                    label="Discard edits"
                    icon={X}
                    disabled={busy}
                    action={() => setEdit(null)}
                  />
                </>
              ) : (
                <>
                  <div className="grow">
                    <div className="truncate" title={item.text}>
                      {item.text}
                    </div>
                    {(item.model || item.files.length > 0) && (
                      <div
                        className="truncate caption"
                        title={item.files.map((f) => f.name).join(", ")}
                      >
                        {[item.model, ...item.files.map((f) => f.name)]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    )}
                  </div>
                  <IconButton
                    label="Edit queued message"
                    icon={Pencil}
                    disabled={busy || !!edit}
                    action={() => setEdit({ id: item.id, text: item.text })}
                  />
                  <IconButton
                    label="Move up"
                    icon={ArrowUp}
                    disabled={busy || i === 0}
                    action={() => void act("up", item.id)}
                  />
                  <IconButton
                    label="Move down"
                    icon={ArrowDown}
                    disabled={busy || i === list.length - 1}
                    action={() => void act("down", item.id)}
                  />
                  <IconButton
                    label="Remove queued message"
                    icon={X}
                    disabled={busy}
                    action={() => void act("cancel", item.id)}
                  />
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const tabs = ["Templates", "Stash", "History"] as const;
export type LibraryTab = (typeof tabs)[number];
type Prompt = { title: string; text: string };
const storageKey = "drost.studio.prompts.v1";
const starters: Prompt[] = [
  {
    title: "Plan first",
    text: "Outline a plan and the risks. Ask any clarifying questions before making changes.",
  },
  {
    title: "Check the evidence",
    text: "Separate verified facts from assumptions. Cite the evidence for each conclusion and list remaining gaps.",
  },
  {
    title: "Handoff",
    text: "Summarize the objective, decisions, work completed, and remaining steps for the next reviewer.",
  },
];

function readLibrary(): { Templates: Prompt[]; Stash: Prompt[] } | null {
  try {
    const data = JSON.parse(
      localStorage.getItem(storageKey) ?? '{"Templates":[],"Stash":[]}',
    );
    const valid = (items: unknown): items is Prompt[] =>
      Array.isArray(items) &&
      items.every(
        (item) =>
          item &&
          typeof item.title === "string" &&
          typeof item.text === "string" &&
          item.text.length <= 12000,
      );
    if (valid(data.Templates) && valid(data.Stash))
      return { Templates: data.Templates, Stash: data.Stash };
  } catch {
    /* Unavailable storage must never clear a draft. */
  }
  return null;
}

export function PromptLibrary({
  initial,
  text,
  history,
  insert,
  stash,
  close,
}: {
  initial: LibraryTab;
  text: string;
  history: string[];
  insert: (value: string) => boolean;
  stash: () => void;
  close: () => void;
}) {
  const [tab, setTab] = useState(initial);
  const [library, setLibrary] = useState(readLibrary);
  const [title, setTitle] = useState("");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const saved = tab === "History" ? [] : library?.[tab] || [];
  const items =
    tab === "History"
      ? history.map((text, i) => ({
          title: `Prompt ${history.length - i}`,
          text,
        }))
      : [...saved, ...(tab === "Templates" ? starters : [])];
  function commit(next: Prompt[]) {
    if (tab === "History" || !library) return false;
    const updated = { ...library, [tab]: next };
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
      setLibrary(updated);
      setError("");
      return true;
    } catch {
      setError("Could not update local storage. Your draft is unchanged.");
      return false;
    }
  }
  function save() {
    if (!text.trim()) return;
    const name =
      tab === "Templates"
        ? title.trim() || text.trim().slice(0, 48)
        : new Date().toLocaleString();
    if (commit([{ title: name, text }, ...saved])) {
      setTitle("");
      setFilter("");
      if (tab === "Stash") {
        stash();
        close();
      }
    }
  }
  const matches = items
    .map((item, i) => ({ item, i }))
    .filter(({ item }) =>
      `${item.title} ${item.text}`.toLowerCase().includes(filter.toLowerCase()),
    );
  return (
    <Modal wide title="Prompt library" close={close}>
      <div className="dc-library">
        <div className="dc-tabs">
          {tabs.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={name === tab}
              onClick={() => {
                setTab(name);
                setError("");
                setFilter("");
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <p>
          {tab === "History"
            ? "Prompts from this thread. Insert text only, without reattaching files."
            : "Saved on this device across threads. Text only; attachments stay in the composer."}
        </p>
        {tab !== "History" && (
          <div className="split">
            {tab === "Templates" ? (
              <input
                aria-label="Template name"
                placeholder="Template name"
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            ) : (
              <span className="caption">
                Stash the current text and clear it from this draft.
              </span>
            )}
            <button
              type="button"
              className="s-btn"
              disabled={!text.trim() || !library}
              onClick={save}
            >
              {tab === "Templates" ? "Save as template" : "Stash draft"}
            </button>
          </div>
        )}
        {(!library || error) && (
          <div className="dc-warning" role="alert">
            {error || "Local storage is unavailable. Saving is disabled."}
          </div>
        )}
        <input
          type="search"
          placeholder={`Filter ${tab.toLowerCase()}…`}
          aria-label="Filter prompts"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="dc-saved">
          {matches.map(({ item, i }) => (
            <div key={i} className="split">
              <button
                type="button"
                title={item.text}
                className="grow"
                onClick={() => {
                  if (insert(item.text)) close();
                  else
                    setError("This would exceed the 12,000 character limit.");
                }}
              >
                <strong className="truncate">{item.title}</strong>
                <span>{item.text}</span>
              </button>
              {i < saved.length && (
                <IconButton
                  label={`Delete ${item.title}`}
                  icon={Trash2}
                  action={() => commit(saved.filter((_, j) => i !== j))}
                />
              )}
            </div>
          ))}
          {!matches.length && (
            <p>{filter ? "No matching prompts." : "No prompts here yet."}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
