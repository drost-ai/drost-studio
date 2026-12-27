# A portable profile, not a binary

A profile describes the work in terms of inputs and results. The runtime implements it. Studio checks the match. Two engines need not use the same prompts internally or reach the same conclusion to satisfy the contract.

## Illustrative draft · not a ratified wire format

```json
{
  "spec": "studio.profile/0.1",
  "id": "drost.blue.event-review",
  "version": "1.0.0",
  "instructions": "Summarize outcomes. Cite evidence and note gaps.",
  "requires": ["events.view.v1", "draft.cited.v1"],
  "optional": ["timeline.v1"],
  "inputs": {"view": "events.view.v1"},
  "output": "draft.cited.v1",
  "display": {"group": "Blue", "label": "Event review"},
  "evaluations": ["counts", "partial-window", "missing-reference"]
}
```

## Matching is not authorization

Match versioned requirements against a verified adapter and host, not a provider’s brand. Each adapter translates the same profile into supported native controls. If a required capability is missing, block the selection and name the gap. If only timeline rendering is missing, a cited text draft is still valid. A positive match grants no access.

## Authoring and upgrades

Keep profile data declarative: no executable hooks, embedded secrets, vendor CLI flags or private SDK imports. UI hints describe fields; Studio renders allowlisted controls. Pin a content digest and version per run. A changed profile cannot reinterpret historical runs. Show changes to access requests before upgrade. Confirm origin separately from permissions.

## Conformance example

Give two adapters a synthetic view with 120 completions and 8 rejections. Both must account for 128 events, cite only supplied references and disclose missing coverage on a truncated input. Reject invented references. Check a runtime missing cited drafts is unavailable. Neither provider’s ACP handshake alone establishes compliance.
