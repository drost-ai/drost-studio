# Decision register

25 December 2026 · Record of product intent and engineering choices. A design decision is not evidence that the corresponding capability ships.

## Agreed product direction

- D01 · Universal, local-first desktop experience. People can use independently developed agents without adopting Agent Core. A hosted account is not the starting point.
- D02 · Option C. Distribute one first-party Rust-based agent with independently versioned profiles. Do not ship Edge unchanged or distribute the private TypeScript product. Shipping a binary does not determine its source licence.
- D03 · Portable profiles. First-party and community profiles use the same rules across compatible runtimes. A connection belongs to the workspace, not the profile. Agent and connector development are separate contribution paths.
- D04 · Thread-first UI. Keep Red and Blue distinct, include Web App, Network and Appliance, and show Blue data sources. Match both words in the Drost mark. Document first, then ship the UI preview only.

## Architecture recommendations

- D05 · Use ACP for agent communication. The existing Rust bridge is a different protocol and needs an integration layer. Use capability checks and explicit refusal instead of vendor-specific assumptions. Consider MCP for narrowly mediated data access.
- D06 · Electron, React and TypeScript for this preview. Own the case model. Separate evidence refresh from agent changes and distinguish a handoff from an independent opinion.
- D07 · Build Drost Studio as a 100% first-party, offline-capable codebase. Own the thread, evidence, SSH execution, and zero-secret relay architecture end-to-end so one investigation case can hold independent sessions without inheriting transcript or authority.

## Still open

Public licences for Studio, profiles and distributable components; runtime packaging and updates; profile governance and compatibility tests; isolation per OS; retention and redaction policy; model destinations; production persistence; and the upstream strategy. Review notices, branding and redistribution rights before publication. None of these is settled by the prototype.
