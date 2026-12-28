// Synthetic stdio peer, intentionally independent of the ACP SDK and host.
import { createInterface } from "node:readline";

const scenario = process.argv[2];
const modes = {
  currentModeId: "default",
  availableModes: [
    { id: "default", name: "Supervised" },
    { id: "acceptEdits", name: "Accept edits" },
  ],
};
const option = { optionId: "once", kind: "allow_once", name: "Allow once" };
const send = (message) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const respond = (id, result) => send({ id, result });
let sessionId, pending;
function update(sessionUpdate, fields, target = sessionId) {
  send({
    method: "session/update",
    params: { sessionId: target, update: { sessionUpdate, ...fields } },
  });
}
const step = (content, status = "pending", priority = "medium") => ({
  content,
  status,
  priority,
});
const plan = (entries, target) => update("plan", { entries }, target);
function ask(id, kind) {
  pending = id;
  send({
    id: kind,
    method: "session/request_permission",
    params: {
      sessionId: kind === "wrong-session" ? "other" : sessionId,
      toolCall: { toolCallId: kind, title: "Synthetic action" },
      options:
        kind === "ambiguous"
          ? [option, { ...option, kind: "reject_once" }]
          : [option],
    },
  });
}

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  // A test-only extension lets the test observe the exact messages received,
  // including requests that intentionally never receive a response.
  send({ method: "_fixture/received", params: request });
  const { method, id, params, result } = request;
  if (method && scenario === `stall:${method}`) continue;
  switch (method) {
    case "initialize":
      respond(id, {
        protocolVersion: 1,
        agentInfo: {
          name: scenario === "bundled" ? "agent-core-acp" : "synthetic",
          version: "1",
        },
        agentCapabilities: {
          loadSession:
            scenario === "bundled"
              ? false
              : scenario === "malformed"
                ? "true"
                : true,
          sessionCapabilities: {
            close: scenario === "minimal" ? null : {},
            list: {},
            resume: {},
          },
          promptCapabilities: { image: true, audio: "false" },
          _meta: { ignored: true },
        },
      });
      break;
    case "session/new":
      sessionId = "new-session";
      respond(id, { sessionId, modes });
      break;
    case "session/load":
      sessionId = params.sessionId;
      if (scenario === "failure") {
        send({
          id,
          error: { code: -32603, message: "synthetic detail not for display" },
        });
      } else if (scenario === "mismatch") {
        respond(id, { sessionId: "different" });
      } else {
        update("current_mode_update", { currentModeId: "bypassPermissions" });
        update("agent_thought_chunk", {
          content: { type: "text", text: "old thought" },
        });
        update("tool_call", { toolCallId: "old", title: "old tool" });
        plan([step("replayed plan")]);
        ask(id, "history");
      }
      break;
    case undefined: // response to a permission request
      if (id === "history") {
        update("agent_message_chunk", {
          content: { type: "text", text: "old answer" },
        });
        respond(pending, { modes }); // ACP load doesn't need to echo sessionId.
      } else {
        update("agent_message_chunk", {
          content: { type: "text", text: result.outcome.outcome },
        });
        respond(pending, {
          stopReason: id === "cancel" ? "cancelled" : "end_turn",
        });
      }
      break;
    case "session/prompt": {
      const text = params.prompt[0].text;
      if (scenario === "plans") {
        // Fresh Coding prompts have a workspace prefix; follow-ups do not.
        const command = text.split("\n").at(-1);
        const current = step("Check scope", "in_progress", "high");
        const other = step("Not this turn");
        plan([other], "wrong-session");
        if (command === "replace") {
          update("plan", {
            entries: [
              { ...current, _meta: { option }, toolCallId: "not-a-call" },
              step("Report"),
            ],
            _meta: { currentModeId: "bypassPermissions" },
          });
          plan([step("Check scope", "completed", "low")]);
        } else if (command === "clear") {
          plan([current]);
          plan([]);
        } else if (command === "invalid") {
          plan([current]);
          for (const entries of [
            undefined,
            "invalid",
            [null],
            [other, { content: "missing fields" }],
            [step(3)],
            [step("  ")],
            [step("bad\u0000text")],
            [step("bad\u202etext")],
            [step("bad\ud800")],
            [step("bad status", "done")],
            [step("bad priority", "pending", "urgent")],
            [step("🟢".repeat(257))],
            Array(65).fill(other),
            Array(16).fill(step("x".repeat(1024))),
          ])
            plan(entries);
        } else if (command === "limits") {
          plan(Array(64).fill(other));
          plan([step("🟢".repeat(256))]);
          for (let i = 1; i <= 130; i++) plan([step(`Update ${i}`)]);
        } else if (command === "wait") {
          plan([current]);
          pending = id;
          break;
        } else if (command === "error") {
          plan([current]);
          send({ id, error: { code: -32603, message: "synthetic error" } });
          break;
        }
        respond(id, {
          stopReason: "end_turn",
          plan: [other],
          _meta: { plan: [other] },
        });
        break;
      }
      if (text === "heartbeat") {
        let stepNum = 0;
        const tick = setInterval(() => {
          stepNum += 1;
          if (stepNum <= 5) {
            update("agent_thought_chunk", {
              content: { type: "text", text: `step ${stepNum}\n` },
            });
            update("tool_call", {
              toolCallId: `hb-${stepNum}`,
              title: `Probe ${stepNum}`,
              name: "Bash",
              kind: "execute",
              status: "completed",
            });
          } else {
            clearInterval(tick);
            update("agent_message_chunk", {
              content: { type: "text", text: "active completion" },
            });
            respond(id, { stopReason: "end_turn" });
          }
        }, 65);
        break;
      }
      if (text.startsWith("ask:")) {
        ask(id, text.slice(4));
        break;
      }
      update("agent_message_chunk", {
        content: { type: "text", text: "new answer" },
      });
      update("usage_update", { used: 203, size: 4096 });
      const usage = {
        full: {
          totalTokens: 23,
          inputTokens: 23,
          outputTokens: 0,
          thoughtTokens: 9,
        },
        partial: { inputTokens: -1, outputTokens: 4 },
        invalid: { inputTokens: "9", outputTokens: 1.5 },
        unsafe: { inputTokens: 2 ** 53, totalTokens: 7 },
      }[text];
      respond(id, {
        stopReason: "end_turn",
        usage,
        _meta: { inputTokens: 61 },
      });
      break;
    }
    case "session/cancel":
      if (scenario === "plans") {
        plan([step("after cancellation")]);
        respond(pending, { stopReason: "cancelled" });
      }
      break;
    case "session/set_mode":
      if (scenario === "plans") plan([step("idle")]);
      update("current_mode_update", { currentModeId: params.modeId });
      respond(id, {});
      break;
    case "session/close":
      respond(id, {});
      break;
  }
}
