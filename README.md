# Drost Studio 0.1.0-alpha

Universal workspace for **Red**, **Blue**, and **Coding** cybersecurity agents — powered by **Drost Core (`drost-core`)** over **ACP v1** across your local machine and remote **OpenSSH** VMs.

Launch autonomous **Red Agent · Web App** offensive engagements in one click — each isolated inside its own `0700` working directory under `~/.drost-studio/engagements/` — or run **Coding Agent** across local checkouts and remote SSH hosts without ever copying LLM API keys onto the remote machine.

![Two replies cite a rejected sign-in. The Evidence inspector shows the original event, both replies and the linked finding.](docs/fieldwork-investigation.png)

## Open the packaged macOS build

```sh
open "$HOME/drost/studio-fresh/release/Drost Studio 0.1.0-alpha.app"
```

Or mount the standalone installer image:

```sh
open "$HOME/drost/studio-fresh/release/Drost-Studio-0.1.0-alpha-arm64.dmg"
```

This Apple Silicon build owns an isolated `Drost Studio 0.1` profile (`~/Library/Application Support/Drost Studio 0.1`, Chromium partition `persist:studio-01`) so it runs cleanly alongside earlier installations without mutating their databases. No external Node or Rust installation is needed to run the packaged app.

## What’s in Drost Studio 0.1.0-alpha

- **1-Click Autonomous Red Agent · Web App Engagements:**
  - Built-in offensive web engagement methodology with automatic `Target URL` scoping, session auto-titling, and structured authentication onboarding (`Unauthenticated`, `Username & Password`, `Bearer / API Token`, `JWT / JSON Token`, `Session Cookies`, `Custom Headers`, and staged `./auth/*` token files).
  - **Per-Engagement Sandboxed Folders (`~/.drost-studio/engagements/<target>-<id>`):** Every Red engagement gets its own isolated `0700` workspace locally or on a remote SSH VM so downloaded JS bundles, parsers, and exploit artifacts never contaminate across targets.
  - **Alpha Roadmap Previews:** `Network` & `Appliance` offensive profiles and `Blue Agent` defensive telemetry workflows are marked `Alpha` for upcoming `0.1.x` drops.

- **100% First-Party Drost Architecture:** Built natively on `node:sqlite`, React 19, Electron, and the packaged **Drost Core** runtime over **ACP v1** (`@agentclientprotocol/sdk`).
- **Local & Remote OpenSSH Execution Across All Disciplines (`Red`, `Blue`, `Coding`):**
  - Connect to any remote offensive or analysis VM using system `/usr/bin/ssh` with ControlMaster multiplexing, `~/.ssh/config` host discovery, Ed25519/RSA identity keys, `ProxyJump` bastions, and encrypted vault passphrases (`SSH_ASKPASS`).
  - **Interactive Folder Browser Modal:** Browse local or remote SSH directories, navigate breadcrumbs, filter folders, and create new engagement directories (`mkdir`) right from **New Session** or **Settings → Machines (SSH)**.
  - **Multi-Arch Static `drost-core` Provisioning:** Bundles `darwin-arm64`, `linux-x64` (`x86_64-unknown-linux-musl`), and `linux-arm64` (`aarch64-unknown-linux-musl`) binaries and automatically uploads + SHA-256-verifies `~/.drost-studio/bin/drost-core-<sha12>` over OpenSSH.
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

Requires **Node ≥ 24.9.0** (`node:sqlite`). Multi-arch `drost-core` binaries are staged under `runtime/{darwin-arm64,linux-x64,linux-arm64}/drost-core` (automatically fetched and SHA-256 verified against `runtime/manifest.json` from GitHub Releases by `npm run sync:runtime` when cloning fresh).

```sh
npm run build                  # check staged runtime, tsc --noEmit, and vite build
node --test tests/*.test.mjs   # 72 unit + real loopback sshd integration tests
node tests/studio.e2e.mjs      # full Red/Blue/Coding Electron E2E journey
node tests/workspace.e2e.mjs   # multi-session, search, backup/restore & crash recovery E2E
node tests/activity.e2e.mjs    # live ACP plans & activity dock E2E
node tests/ssh-ui.e2e.mjs      # full OpenSSH Machine Switcher, Folder Browser & Remote Red E2E
npm run package:mac            # build ad-hoc codesigned .app bundle + compressed arm64 .dmg
```

## License

Copyright © 2026 Drost AI. Released under the [MIT License](LICENSE).
