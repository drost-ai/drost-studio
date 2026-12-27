import { useState } from "react";
import {
  Check,
  KeyRound,
  Lock,
  PlugZap,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import {
  describeError,
  studio,
  type ExecutionMachine,
  type SshConfigHost,
} from "./api";
import { Modal } from "./Controls";

export function SshMachineModal({
  existing = null,
  sshConfigHosts = [],
  onSaved,
  onClose,
}: {
  existing?: ExecutionMachine | null;
  sshConfigHosts?: SshConfigHost[];
  onSaved: (machine: ExecutionMachine) => Promise<void> | void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(existing?.label || "");
  const [host, setHost] = useState(existing?.host || "");
  const [user, setUser] = useState(existing?.user || "");
  const [port, setPort] = useState(
    existing?.port ? String(existing.port) : "22",
  );
  const [identityFile, setIdentityFile] = useState(
    existing?.identityFile || "",
  );
  const [proxyJump, setProxyJump] = useState(existing?.proxyJump || "");
  const [defaultWorkspacePath, setDefaultWorkspacePath] = useState(
    existing?.defaultWorkspacePath || "",
  );
  const [remoteRuntimePath, setRemoteRuntimePath] = useState(
    existing?.remoteRuntimePath || "",
  );
  const [knownHostsPolicy, setKnownHostsPolicy] = useState<
    "accept-new" | "strict"
  >(existing?.knownHostsPolicy || "accept-new");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);

  const [busy, setBusy] = useState<"" | "save" | "test">("");
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");

  const applyConfigHost = (preset: SshConfigHost) => {
    setLabel(preset.alias);
    setHost(preset.alias);
    setUser(preset.user || "");
    setPort(String(preset.port || 22));
    setIdentityFile(preset.identityFile || "");
    setProxyJump(preset.proxyJump || "");
    setError("");
  };

  const persistAndOptionallyTest = async (testAndProvision: boolean) => {
    if (!host.trim() || busy) return;
    setBusy(testAndProvision ? "test" : "save");
    setError("");
    setStatusNote(
      testAndProvision
        ? "Connecting via OpenSSH, detecting OS/arch, and staging Agent Core Rust…"
        : "",
    );
    try {
      const payload: Record<string, unknown> = {
        label: label.trim(),
        host: host.trim(),
        user: user.trim(),
        port: Number(port) || 22,
        identityFile: identityFile.trim(),
        proxyJump: proxyJump.trim(),
        defaultWorkspacePath: defaultWorkspacePath.trim(),
        remoteRuntimePath: remoteRuntimePath.trim(),
        knownHostsPolicy,
      };
      if (password) {
        payload.password = password;
      } else if (clearPassword) {
        payload.clearPassword = true;
      }

      let saved = existing
        ? await studio.updateMachine(existing.id, payload)
        : await studio.addMachine(payload);

      if (testAndProvision) {
        saved = await studio.testMachine(saved.id, { provision: true });
      }
      await onSaved(saved);
      onClose();
    } catch (err) {
      setStatusNote("");
      setError(describeError(err));
    } finally {
      setBusy("");
    }
  };

  return (
    <Modal
      wide
      title={existing ? `Edit SSH machine · ${existing.label}` : "Connect SSH machine"}
      close={onClose}
    >
      <div className="ssh-modal">
        <div className="ssh-relay-callout">
          <Lock size={14} className="teal" />
          <span>
            <strong>Zero-Secret SSH Execution:</strong> Agent Core Rust runs
            natively on the remote VM while LLM traffic tunnels back through{" "}
            <code>ssh -R 127.0.0.1</code> — your API keys never touch the remote
            machine.
          </span>
        </div>

        {!existing && sshConfigHosts.length > 0 && (
          <div className="ssh-presets">
            <span className="caption muted">
              <Terminal size={12} /> Import from <code>~/.ssh/config</code>:
            </span>
            <div className="ssh-preset-chips">
              {sshConfigHosts.slice(0, 12).map((h) => (
                <button
                  key={h.alias}
                  type="button"
                  className="s-btn ssh-chip"
                  onClick={() => applyConfigHost(h)}
                >
                  <Server size={12} />
                  <span>{h.alias}</span>
                  {h.user && <small className="muted">{h.user}</small>}
                </button>
              ))}
            </div>
          </div>
        )}

        <form
          className="modal-fields ssh-grid"
          onSubmit={(e) => {
            e.preventDefault();
            void persistAndOptionallyTest(true);
          }}
        >
          <label>
            <span>Host / IP or SSH alias *</span>
            <input
              autoFocus
              required
              type="text"
              className="code"
              aria-label="SSH host"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="10.10.14.22 or kali-red-vm"
            />
          </label>

          <label>
            <span>Display label</span>
            <input
              type="text"
              aria-label="Machine display label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Offensive Kali VM · EU-West"
            />
          </label>

          <label>
            <span>SSH username</span>
            <input
              type="text"
              className="code"
              aria-label="SSH username"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              placeholder="kali / ubuntu / root (or from ~/.ssh/config)"
            />
          </label>

          <label>
            <span>SSH port</span>
            <input
              type="number"
              min={1}
              max={65535}
              className="code"
              aria-label="SSH port"
              value={port}
              onChange={(e) => setPort(e.target.value)}
            />
          </label>

          <label>
            <span>
              <KeyRound size={12} /> Identity key file{" "}
              <small className="muted">(optional — uses ssh-agent / defaults if blank)</small>
            </span>
            <input
              type="text"
              className="code"
              aria-label="SSH identity key file"
              value={identityFile}
              onChange={(e) => setIdentityFile(e.target.value)}
              placeholder="~/.ssh/id_ed25519"
            />
          </label>

          <label>
            <span>
              Password or key passphrase{" "}
              <small className="muted">(optional · encrypted in Studio Vault)</small>
            </span>
            <input
              type="password"
              aria-label="SSH password or passphrase"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (e.target.value) setClearPassword(false);
              }}
              placeholder={
                existing?.hasPassword && !clearPassword
                  ? "Stored in encrypted vault (enter new to replace)"
                  : "Leave blank for SSH key / ssh-agent auth"
              }
            />
            {existing?.hasPassword && !clearPassword && (
              <button
                type="button"
                className="launch-link muted"
                onClick={() => setClearPassword(true)}
              >
                Remove stored password
              </button>
            )}
          </label>

          <label>
            <span>
              ProxyJump bastion <small className="muted">(optional)</small>
            </span>
            <input
              type="text"
              className="code"
              aria-label="SSH ProxyJump"
              value={proxyJump}
              onChange={(e) => setProxyJump(e.target.value)}
              placeholder="ops@bastion.internal:22"
            />
          </label>

          <label>
            <span>Host key verification</span>
            <select
              aria-label="Host key verification"
              value={knownHostsPolicy}
              onChange={(e) =>
                setKnownHostsPolicy(
                  e.target.value === "strict" ? "strict" : "accept-new",
                )
              }
            >
              <option value="accept-new">
                Accept new (pin on first connect, reject changes)
              </option>
              <option value="strict">
                Strict (require pre-existing ~/.ssh/known_hosts entry)
              </option>
            </select>
          </label>

          <label className="ssh-full">
            <span>
              Default remote folder <small className="muted">(optional)</small>
            </span>
            <input
              type="text"
              className="code"
              aria-label="Default remote folder"
              value={defaultWorkspacePath}
              onChange={(e) => setDefaultWorkspacePath(e.target.value)}
              placeholder="~/engagements (defaults to remote $HOME)"
            />
          </label>

          <label className="ssh-full">
            <span>
              Custom remote ACP path{" "}
              <small className="muted">
                (optional — leave blank to auto-upload bundled multi-arch Agent Core Rust)
              </small>
            </span>
            <input
              type="text"
              className="code"
              aria-label="Custom remote ACP path"
              value={remoteRuntimePath}
              onChange={(e) => setRemoteRuntimePath(e.target.value)}
              placeholder="Auto-provisioned into ~/.drost/bin/agent-core-acp"
            />
          </label>

          {statusNote && (
            <div className="ssh-status-note ssh-full">
              <ShieldCheck size={14} className="teal" />
              <span>{statusNote}</span>
            </div>
          )}

          {error && (
            <div role="alert" className="code-error ssh-full">
              {error}
            </div>
          )}

          <div className="ssh-modal-actions ssh-full">
            <button
              type="button"
              className="s-btn"
              disabled={!!busy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="s-btn"
              disabled={!!busy || !host.trim()}
              onClick={() => void persistAndOptionallyTest(false)}
            >
              <Check size={13} />
              {busy === "save" ? "Saving…" : "Save only"}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!!busy || !host.trim()}
            >
              <PlugZap size={14} />
              {busy === "test"
                ? "Testing & provisioning…"
                : "Test, provision & connect"}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
