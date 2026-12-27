import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronRight,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  Laptop,
  RefreshCw,
  Search,
  Server,
} from "lucide-react";
import {
  describeError,
  studio,
  type DirectoryBrowseResult,
  type ExecutionMachine,
} from "./api";
import { Modal } from "./Controls";

export function FolderBrowserModal({
  machine,
  initialPath = "",
  onSelect,
  onClose,
}: {
  machine: ExecutionMachine;
  initialPath?: string;
  onSelect: (selectedPath: string) => void;
  onClose: () => void;
}) {
  const [listing, setListing] = useState<DirectoryBrowseResult | null>(null);
  const [pathInput, setPathInput] = useState(initialPath || "");
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingBusy, setCreatingBusy] = useState(false);

  const loadDir = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError("");
      try {
        const res = await studio.browseDirectory(machine.id, targetPath);
        setListing(res);
        setPathInput(res.path);
        setFilter("");
      } catch (err) {
        setError(describeError(err));
      } finally {
        setLoading(false);
      }
    },
    [machine.id],
  );

  useEffect(() => {
    void loadDir(initialPath || machine.defaultWorkspacePath || "");
  }, [initialPath, loadDir, machine.defaultWorkspacePath]);

  const segments = useMemo(() => {
    const current = listing?.path || "";
    if (!current.startsWith("/")) return [];
    const parts = current.split("/").filter(Boolean);
    const out: { label: string; fullPath: string }[] = [
      { label: "/", fullPath: "/" },
    ];
    let acc = "";
    for (const part of parts) {
      acc += "/" + part;
      out.push({ label: part, fullPath: acc });
    }
    return out;
  }, [listing?.path]);

  const visibleEntries = useMemo(() => {
    const entries = listing?.entries || [];
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [filter, listing?.entries]);

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name || !listing || creatingBusy) return;
    setCreatingBusy(true);
    setError("");
    try {
      const created = await studio.createDirectory(
        machine.id,
        listing.path,
        name,
      );
      setNewFolderName("");
      setCreatingFolder(false);
      await loadDir(created.path);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setCreatingBusy(false);
    }
  };

  const isRemote = machine.kind === "ssh";

  return (
    <Modal
      wide
      title={
        isRemote
          ? `Browse remote VM folder · ${machine.label}`
          : "Browse local workspace folder"
      }
      close={onClose}
    >
      <div className="fb-modal">
        <div className="fb-host-bar">
          <span className="fb-host-badge">
            {isRemote ? (
              <Server size={13} className="teal" />
            ) : (
              <Laptop size={13} className="teal" />
            )}
            <strong>{machine.label}</strong>
            {isRemote && (
              <span className="code muted">
                {machine.user ? `${machine.user}@${machine.host}` : machine.host}
                {machine.port && machine.port !== 22 ? `:${machine.port}` : ""}
              </span>
            )}
            {machine.platform && (
              <span className="fb-arch-tag code">{machine.platform}</span>
            )}
          </span>
          <div className="fb-quick-nav">
            <button
              type="button"
              className="s-btn"
              disabled={loading || !listing?.parent}
              onClick={() => listing?.parent && void loadDir(listing.parent)}
              title="Parent folder"
            >
              <ArrowUp size={13} /> Up
            </button>
            <button
              type="button"
              className="s-btn"
              disabled={loading}
              onClick={() => void loadDir(listing?.home || "~")}
              title="Home directory"
            >
              <Home size={13} /> Home
            </button>
            <button
              type="button"
              className="s-btn"
              disabled={loading}
              onClick={() => void loadDir("/")}
              title="Filesystem root"
            >
              <HardDrive size={13} /> /
            </button>
            <button
              type="button"
              className="s-btn"
              disabled={loading}
              onClick={() => void loadDir(listing?.path || pathInput)}
              title="Refresh folder"
              aria-label="Refresh folder"
            >
              <RefreshCw size={13} className={loading ? "spin" : ""} />
            </button>
            <button
              type="button"
              className="s-btn"
              disabled={loading || !listing}
              onClick={() => setCreatingFolder((v) => !v)}
            >
              <FolderPlus size={13} /> New folder
            </button>
          </div>
        </div>

        <form
          className="fb-path-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (pathInput.trim()) void loadDir(pathInput.trim());
          }}
        >
          <input
            type="text"
            className="code"
            aria-label="Folder path"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            placeholder={isRemote ? "/home/operator/engagement" : "/Users/you/project"}
          />
          <button
            type="submit"
            className="s-btn"
            disabled={loading || !pathInput.trim()}
          >
            Go
          </button>
        </form>

        {segments.length > 0 && (
          <nav className="fb-crumbs" aria-label="Directory breadcrumbs">
            {segments.map((seg, idx) => (
              <span key={seg.fullPath} className="fb-crumb-item">
                {idx > 0 && <ChevronRight size={12} className="muted" />}
                <button
                  type="button"
                  className={idx === segments.length - 1 ? "active" : ""}
                  onClick={() => void loadDir(seg.fullPath)}
                >
                  {seg.label}
                </button>
              </span>
            ))}
          </nav>
        )}

        {creatingFolder && (
          <form
            className="fb-mkdir-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreateFolder();
            }}
          >
            <FolderPlus size={14} className="teal" />
            <input
              autoFocus
              type="text"
              aria-label="New folder name"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New folder name (e.g. engagement-01)"
            />
            <button
              type="submit"
              className="primary small-btn"
              disabled={creatingBusy || !newFolderName.trim()}
            >
              {creatingBusy ? "Creating…" : "Create & open"}
            </button>
            <button
              type="button"
              className="s-btn"
              onClick={() => {
                setCreatingFolder(false);
                setNewFolderName("");
              }}
            >
              Cancel
            </button>
          </form>
        )}

        <div className="fb-search-row">
          <Search size={13} className="muted" />
          <input
            type="text"
            aria-label="Filter directories"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={`Filter ${listing?.entries.length ?? 0} folders in ${listing?.path || "current directory"}…`}
          />
        </div>

        {error && (
          <div role="alert" className="code-error">
            {error}
          </div>
        )}

        <div className="fb-list" role="listbox" aria-label="Subdirectories">
          {loading ? (
            <div className="fb-empty muted">
              {isRemote
                ? `Listing directories on ${machine.label} over OpenSSH…`
                : "Listing local directories…"}
            </div>
          ) : visibleEntries.length === 0 ? (
            <div className="fb-empty muted">
              {filter
                ? "No matching subdirectories."
                : "No subdirectories inside this folder. Click “Select this folder” below to use it."}
            </div>
          ) : (
            visibleEntries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className="fb-row"
                onClick={() => void loadDir(entry.path)}
              >
                <Folder size={15} className="teal" />
                <span className="code truncate grow">{entry.name}</span>
                <span className="caption muted">Open</span>
                <ChevronRight size={13} className="muted" />
              </button>
            ))
          )}
        </div>

        <footer className="fb-footer">
          <div className="fb-selected-meta truncate">
            <span className="muted">Selected:</span>{" "}
            <code className="teal">{listing?.path || pathInput || "—"}</code>
          </div>
          <div className="inline-actions">
            <button type="button" className="s-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              disabled={loading || !(listing?.path || pathInput.trim())}
              onClick={() => {
                const chosen = (listing?.path || pathInput).trim();
                if (chosen) {
                  onSelect(chosen);
                  onClose();
                }
              }}
            >
              <Check size={14} /> Select this folder
            </button>
          </div>
        </footer>
      </div>
    </Modal>
  );
}
