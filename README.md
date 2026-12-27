# Drost Studio 0.7.0

Universal workspace for **Red**, **Blue**, and **Coding** cybersecurity agents — powered by **Agent Core Rust (`agent-core-acp`)** over **ACP v1** across your local machine and remote **OpenSSH** VMs.

Trace an agent’s answer back to the exact evidence record it cited. Ask an independent second agent about the same frozen `E<n>` snapshot, execute authorized offensive or defensive workflows on remote VMs without ever copying LLM API keys onto the remote host, and export versioned findings and reports.

![Two replies cite a rejected sign-in. The Evidence inspector shows the original event, both replies and the linked finding.](docs/fieldwork-investigation.png)

## Open the packaged macOS build

```sh
open "$HOME/drost/studio-fresh/release/Drost Studio 0.7.0.app"
```

Or mount the standalone installer image:

```sh
open "$HOME/drost/studio-fresh/release/Drost-Studio-0.7.0-arm64.dmg"
```

This Apple Silicon build owns an isolated `Drost Studio 0.7` profile (`~/Library/Application Support/Drost Studio 0.7`, Chromium partition `persist:studio-07`) so it runs cleanly alongside earlier installations without mutating their databases. No external Node or Rust installation is needed to run the packaged app.

## What’s in Drost Studio 0.7.0

- **100% First-Party Drost Architecture:** Built natively on `node:sqlite`, React 19, Electron, and the packaged **Agent Core Rust** kernel over **ACP v1** (`@agentclientprotocol/sdk`).
- **Local & Remote OpenSSH Execution Across All Disciplines (`Red`, `Blue`, `Coding`):**
  - Connect to any remote offensive or analysis VM using system `/usr/bin/ssh` with ControlMaster multiplexing, `~/.ssh/config` host discovery, Ed25519/RSA identity keys, `ProxyJump` bastions, and encrypted vault passphrases (`SSH_ASKPASS`).
  - **Interactive Folder Browser Modal:** Browse local or remote SSH directories, navigate breadcrumbs, filter folders, and create new engagement directories (`mkdir`) right from **New Session** or **Settings → Machines (SSH)**.
  - **Multi-Arch Static `agent-core-acp` Provisioning:** Bundles `darwin-arm64`, `linux-x64` (`x86_64-unknown-linux-musl`), and `linux-arm64` (`aarch64-unknown-linux-musl`) binaries and automatically uploads + SHA-256-verifies `~/.drost/bin/agent-core-acp-<sha12>` over OpenSSH.
  - **Zero-Secret `ssh -R` Loopback LLM Relay:** Remote VMs stream LLM reasoning, prose, and tool calls back through an ephemeral `ssh -R 127.0.0.1` tunnel authenticated with a single-session 256-bit token. Neither Studio vault keys nor local `~/.tess/settings.json` secrets ever touch the remote machine — even air-gapped VMs without outbound internet get full real-time SSE streaming.
- **Universal Tool Autonomy (`Supervised`, `Auto-accept edits`, `Full autonomy`):**
  - Select your desired autonomy level (`default`, `acceptEdits`, or `bypassPermissions`) at session launch or switch live mid-session in the Composer across **Red**, **Blue**, and **Coding** sessions.
- **Evidence-Grounded Investigations & Provenance:**
  - Frozen, content-addressed `E1..En` snapshots (`sha256` canonical digests), verified `[E1#015]` citations, independent Second Opinions, explicit Handoffs, Accepted Findings, and redacted Markdown/PDF report exports.
- **Host-Side Encrypted Vault (`Settings → Keys` & `Settings → Models`):**
  - Configure OpenAI, Anthropic, Google Gemini, custom OpenAI-compatible gateways, local keyless servers (Ollama, vLLM, LM Studio), or discovered `~/.tess/settings.json` profiles, encrypted via AES-256-GCM Studio Vault, Passphrase Vault, or macOS Keychain.

## Keyboard Shortcuts

| Default Mac shortcut | Action |
| --- | --- |
| `⌘ N` | New session |
| `⌘ K` | Command palette & full-text search (`>` for commands) |
| `⌘ B` / `⌘ I` | Toggle sidebar / inspector details |
| `⌘ [` / `⌘ ]` | Back / forward |
| `⌘ ⇧ U` | Next unread or approval-needed session |
| `⌘ ⇧ D` | Review evidence or workspace files |
| `⌘ ⇧ E` / `⌘ ⇧ A` | Evidence / Workspace inspector / Agent activity |
| `⌘ ⇧ F` | Toggle focus mode |
| `⌘ .` | Stop active run |
| `⌘ ,` | Studio Settings |

## Development, Testing & Packaging

Requires **Node ≥ 24.9.0** (`node:sqlite`). Multi-arch `agent-core-acp` binaries are staged under `runtime/{darwin-arm64,linux-x64,linux-arm64}/agent-core-acp`.

```sh
npm run build                  # check staged runtime, tsc --noEmit, and vite build
node --test tests/*.test.mjs   # 64 unit + real loopback sshd integration tests
node tests/studio.e2e.mjs      # full Red/Blue/Coding Electron E2E journey
node tests/workspace.e2e.mjs   # multi-session, search, backup/restore & crash recovery E2E
node tests/activity.e2e.mjs    # live ACP plans & activity dock E2E
node tests/ssh-ui.e2e.mjs      # full OpenSSH Machine Switcher, Folder Browser & Remote Red E2E
npm run package:mac            # build ad-hoc codesigned .app bundle + compressed arm64 .dmg
```

## License

Copyright © 2026 Drost AI. Released under the [MIT License](LICENSE).
