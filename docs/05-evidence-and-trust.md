# Change the analyst or change the data

A second query for the same fifteen minutes can produce a different answer because events arrive late. When the question is whether two agents agree, hold the evidence fixed.

## A Blue case in Atlas

- Capture E7. The trusted host checks the user’s rights, minimizes the fields and records the exact interval, source, filter, capture time, row count and coverage. Preserve the authorized view, not an unbounded raw feed.
- Ask another agent. The new run requests access to E7 only. Show the intended destination. Send the selected question and approved view, not the prior conclusion, prior grant or a live connection. Record the resulting draft separately.
- Refresh from Splunk. A distinct authorized read creates E8. The late event belongs to E8. Keep both prior drafts cited to E7. If policy has expired E7, mark it unavailable; never call a new query the old snapshot.

## Boundaries to enforce before handling real data

Store credentials in a protected host-side store. Use least-privilege, time-limited access scoped to user, case, run, worker channel, operations, destination and view. Recheck access on delivery, including delayed results. A view ID, session ID or profile signature is not a credential. Distinguish denied, empty, partial and unavailable results.

An ACP permission dialog is not a sandbox. Do not give an untrusted local worker ambient home-directory, keychain, shell or outbound access to sensitive cases. A local executable may still use a remote model. If isolation and the intended data destination cannot be established, do not release sensitive data. Revocation cannot recall bytes already sent.

## Evidence is not instruction

Treat source text and returned drafts as untrusted. Validate references against rows actually supplied. A correct citation proves provenance, not truth. Require human review to accept a finding. Apply retention rules to derived artifacts as well as inputs. Keep audit records of decisions without recording credentials or full event payloads.
