# Architecture and ownership

There are two designs to keep distinct. The review build renders synthetic cases in memory. The target product adds a trusted local host and independent workers. These future services are not embedded in the preview.

## Now · UI only

Electron opens bundled React and TypeScript assets. The renderer is sandboxed, has no Node access and receives no privileged bridge. Package fonts and icons locally. Fixture selections change presentation state only; reopening starts from the example workspace. No daemon, model, shell, agent discovery, database, live connector or network listener is required.

## Target · local product

```
Desktop renderer    Projects / sessions / evidence / drafts
        |           narrow, validated requests and events
Studio host         Policy / case store / profile resolver / audit
        |-- Connectors     Secret references -> approved views
        |-- Agent adapter  ACP -> first-party Rust-based agent
        |-- Agent adapter  ACP -> independent agent
```

The host owns case identity, a local store, retention, approvals and connector access. A worker owns its private working state. The renderer must not get filesystem, secret or process APIs. Start with local IPC and stdio; no public port is implied. An optional, mediated MCP interface can expose selected tools or data. MCP is not required to review a snapshot.

## The record that survives an agent

Project → case → evidence revisions and runs. Each run records profile ID, version and digest, runtime build, destination, selected input revisions, outcome and draft references. Keep a separate mapping to a provider instance and its native session ID. A finding references a reviewed draft and its evidence. A report references accepted findings.

## Lifecycle and recovery

Check compatibility, then authorization, before creating the worker session. Record intent separately from completion. Stop or disconnect closes future access; late events must not mutate a different run. Reopen the case from Studio’s records. Resume native state only if supported and authorized. Otherwise offer a new run with explicitly chosen context, never a silent transcript replay.
