# Drost Studio

Universal desktop workspace for **Red**, **Blue**, and **Coding** cybersecurity agents — powered by **Drost Core (`drost-core`)** over **ACP v1** across your local machine and remote **OpenSSH** VMs.

![Drost Studio running an autonomous web application engagement with structured fingerprinting and exploitation report.](docs/drost-studio-engagement.png)

## Highlights (`0.1.0-alpha`)

- **1-Click Autonomous Red Agent · Web App Engagements**
  - Built-in offensive web penetration testing methodology with automatic `Target URL` scoping, session auto-titling, and structured authentication onboarding (`Unauthenticated`, `Username & Password`, `Bearer / API Token`, `JWT / JSON Token`, `Session Cookies`, `Custom Headers`, and staged `./auth/*` credential files).
  - **Per-Engagement Sandboxed Workspaces:** Every Red engagement runs inside its own isolated `0700` directory under `~/.drost-studio/engagements/<target>-<id>/` (locally or on a remote SSH VM) so downloaded client bundles, parsers, and exploit artifacts never contaminate across engagements.
- **Zero-Secret Remote OpenSSH Execution**
  - Connect to any remote offensive or analysis VM using system `/usr/bin/ssh` with ControlMaster multiplexing, `~/.ssh/config` host import, Ed25519/RSA identity keys, `ProxyJump` bastions, and vault-encrypted passphrases.
  - **Multi-Arch `drost-core` Auto-Provisioning:** Bundles `darwin-arm64`, `linux-x64` (static musl), and `linux-arm64` (static musl) binaries inside the app and automatically uploads + SHA-256-verifies `~/.drost-studio/bin/drost-core-<sha12>` over OpenSSH.
  - **Zero-Secret `ssh -R` Loopback LLM Relay:** Remote VMs stream reasoning, prose, and tool calls back through an ephemeral `ssh -R 127.0.0.1` tunnel authenticated with a single-session 256-bit token. Your LLM API keys never touch the remote machine—even air-gapped VMs without outbound internet get full real-time streaming.
- **Coding Agent & Universal Tool Autonomy**
  - Open any local or remote SSH repository with `Read`, `Glob`, `Grep`, `Edit`, `Write`, foreground & background `Bash`, `TaskOutput`, `TaskStop`, chronological work-trace folds, and docked file previews.
  - Switch between **`Supervised`** (explicit approval per command/edit), **`Auto-accept edits`**, and **`Full autonomy`** at launch or live mid-session.
- **Alpha Roadmap (`0.1.x`)**
  - `Red Agent · Network` & `Appliance` profiles and `Blue Agent` defensive telemetry workflows are marked **Alpha** for upcoming `0.1.x` releases.

---

## Installation

### Option 1: macOS Installer (`.dmg`, Apple Silicon)

1. Download **`Drost-Studio-0.1.0-alpha-arm64.dmg`** from [GitHub Releases](https://github.com/drost-ai/drost-studio/releases).
2. Open the `.dmg` and drag **Drost Studio.app** into **`/Applications`**.
3. Clear macOS Gatekeeper quarantine once before first launch *(required for `0.1.0-alpha` ad-hoc signed builds prior to Apple Developer ID notarization)*:
   ```sh
   xattr -cr "/Applications/Drost Studio.app"
   ```
4. Launch **Drost Studio** from `/Applications` or Spotlight. No external Node, Python, or Rust installation is required—all multi-arch `drost-core` binaries are packaged inside the app.

### Option 2: Build & Run from Source

Requires **macOS (Apple Silicon)** or **Linux** and **Node.js ≥ 24.9.0** (uses built-in `node:sqlite`).

```sh
git clone https://github.com/drost-ai/drost-studio.git
cd drost-studio
npm install
npm start
```

> **Ubuntu 24.04+ note:** If Ubuntu's AppArmor user-namespace policy prompts on first launch, run the one-time `chrome-sandbox` permission command printed by `npm start`, then re-run `npm start`.
>
> `npm run build` / `npm start` automatically runs `scripts/sync-runtime.mjs`, which downloads the prebuilt multi-arch `drost-core` binaries from GitHub Releases and verifies their exact pinned SHA-256 digests against [`runtime/manifest.json`](runtime/manifest.json).

---

## Quickstart: Adding Model Providers & API Keys

Drost Studio is **bring-your-own-key (BYOK)** and supports frontier cloud APIs, OpenAI-compatible gateways, and local keyless model servers.

### 1. Choose Your Credential Vault (Optional)
Open **Settings** (click the gear icon in the bottom-left sidebar or press **`⌘ ,`**) → **Keys**:
- **Studio Private Vault *(Default)*:** AES-256-GCM encrypted vault stored in `~/Library/Application Support/Drost Studio 0.1` (`0700`).
- **Passphrase-locked Vault:** AES-256-GCM vault derived from a 12+ character passphrase that you can lock on demand.
- **macOS Keychain:** OS-managed login keychain encryption via Electron `safeStorage`.

> API keys are stored strictly in the encrypted vault—never in plaintext `providers.json` and never copied to remote SSH machines.

### 2. Add a Model Provider
Go to **Settings → Models → Add a provider**:

1. **Type:** Choose your provider protocol:
   - **OpenAI API key** — OpenAI Responses or Chat Completions API (e.g. `gpt-5.4`)
   - **Anthropic API key** — Anthropic Messages API (e.g. `claude-sonnet-4-6`, `claude-opus-4-6`)
   - **Google Gemini API key** — Gemini API (e.g. `gemini-2.5-pro`)
   - **OpenAI-compatible server** — Moonshot / Kimi, OpenRouter, Fireworks, DeepSeek, Together, LiteLLM, or any `/v1` gateway
   - **Local server, no key** — Ollama (`http://localhost:11434/v1`), vLLM, or LM Studio
2. **Name:** Short profile label (e.g. `kimi`, `anthropic`, `openrouter`, `ollama`).
3. **Base URL** *(for OpenAI-compatible or Local servers)*: e.g. `https://api.moonshot.ai/v1` or `https://openrouter.ai/api/v1`.
4. **API key:** Paste your provider secret key *(omitted for keyless local servers)*.
5. Click **Detect models** to query `/models` at zero token cost and pick a model from the detected catalog (or type any model ID directly).
6. *(Optional)* Tune **Context window** (`128K`, `200K`, `256K`, `1M`), **Max output tokens** (`16K`, `32K`, `64K`, `128K`), and **Compaction threshold** (defaults to **80% of context window** so reasoning + tool calls keep full output headroom)—or edit them anytime via **Limits** on an existing provider. Click **Add provider**.
7. *(Optional)* Under **Model roles**, set default profiles for **Workspace default**, **Red investigations**, and **Coding agent**—or pick any model per session from the model selector.

---

## Starting Your First Session

### Autonomous Red Agent Engagement (`Web App`)
1. Click **New session** (`⌘ N`) and select **Red Agent → Web App**.
2. Enter your authorized **Target URL** (e.g. `https://staging.example.com` or `http://10.10.14.25:8080`).
3. Select a **Login profile** (`Unauthenticated`, `Username & Password`, `Bearer / API Token`, `JWT / JSON Token`, `Session Cookies`, or `Custom Headers / Auth File`) and attach any token/cookie files if testing authenticated surfaces.
4. Add optional scope boundaries or notes, pick your execution host (**Local Machine** or **SSH VM**) and autonomy level (**Supervised** vs. **Full autonomy**), choose your model, and click **Start Engagement**.
5. Inspect downloaded artifacts, scripts, and notes anytime from the right-hand **Workspace** panel (`~/.drost-studio/engagements/<target>-<id>/`).

### Running on a Remote OpenSSH VM
1. From **New session**, click **`+ Connect SSH VM…`** (or open **Settings → Machines (SSH)**).
2. Click any discovered `~/.ssh/config` host chip to prefill, or enter the host/IP, SSH user, port, identity key (`~/.ssh/id_ed25519`), optional passphrase, or `ProxyJump` bastion.
3. Click **Test, provision & connect**. Studio verifies SSH connectivity, detects the remote architecture, uploads & SHA-256-verifies `drost-core`, and activates the **Zero-Secret Relay** badge automatically.

---

## Keyboard Shortcuts

| Default macOS shortcut | Action |
| --- | --- |
| `⌘ N` | New session |
| `⌘ K` | Command palette & full-text transcript search (`>` for commands) |
| `⌘ ,` | Studio Settings (Models, Keys, SSH Machines, Runtimes) |
| `⌘ B` / `⌘ I` | Toggle left sidebar / right workspace inspector |
| `⌘ [` / `⌘ ]` | Navigate back / forward across sessions |
| `⌘ ⇧ U` | Jump to next unread or approval-needed session |
| `⌘ ⇧ D` | Browse workspace files & changes |
| `⌘ ⇧ E` / `⌘ ⇧ A` | Open Workspace inspector / Agent activity & plan |
| `⌘ ⇧ F` | Toggle focus mode |
| `⌘ .` | Stop active run |

---

## Development, Testing & Packaging

```sh
npm run build                  # sync/verify drost-core, tsc --noEmit, and vite build
node --test tests/*.test.mjs   # 74 unit + loopback sshd + SHA-256 runtime sync tests
node tests/studio.e2e.mjs      # full Red / Blue / Coding Electron E2E suite
node tests/workspace.e2e.mjs   # multi-session, search, encrypted backup & recovery E2E
node tests/activity.e2e.mjs    # live ACP plans & activity inspector E2E
node tests/ssh-ui.e2e.mjs      # OpenSSH Machine Switcher, Folder Browser & Remote Red E2E
npm run package:mac            # build .app bundle, arm64 .dmg, and release/v<version>/ assets
```

## License

Copyright © 2026 Drost AI. Released under the [MIT License](LICENSE).
