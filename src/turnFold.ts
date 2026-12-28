import type { CaseRun, ToolCallRecord, TurnSegment } from "./api";

const RICH_STRUCTURE_RE = /(?:^#{1,6}\s+\S|^```|^\|.+\|\s*$)/m;
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+\.)\s+\S/gm;

function isThinSignOffReply(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 260 &&
    !RICH_STRUCTURE_RE.test(trimmed) &&
    (trimmed.match(LIST_ITEM_RE)?.length ?? 0) < 2
  );
}

export interface PartitionedSettledTurn {
  hasChronologicalSegments: boolean;
  foldSegments: TurnSegment[];
  tailSegments: TurnSegment[];
  visibleAnswerText: string;
}

/**
 * Partition a settled turn (`run.status !== "running"`) into:
 * - `foldSegments`: chronological `thought`, interim `text` commentary, and `tool`
 *   steps that collapse inside `Worked for Xs >` (and render in exact order when expanded).
 * - `tailSegments`: the retained terminal deliverable response (plus any short
 *   post-report sign-off or up to 3 trailing unfinished tool steps on interrupted runs)
 *   rendered directly below `Worked for Xs >`.
 * - `visibleAnswerText`: clean retained deliverable prose for Copy and TurnScrubber previews.
 */
export function partitionSettledTurn(input: {
  segments?: TurnSegment[];
  streamedText: string;
  thoughtText: string;
  toolCalls: ToolCallRecord[];
}): PartitionedSettledTurn {
  const { segments, streamedText, toolCalls } = input;
  if (!segments || segments.length === 0) {
    return {
      hasChronologicalSegments: false,
      foldSegments: [],
      tailSegments: [],
      visibleAnswerText: streamedText,
    };
  }

  const knownToolIds = new Set(toolCalls.map((tc) => tc.id));
  const seenToolIds = new Set<string>();
  const list: TurnSegment[] = [];

  for (const seg of segments) {
    if (seg.kind === "thought") {
      if (!seg.text || !seg.text.trim()) continue;
      const last = list[list.length - 1];
      if (last && last.kind === "thought") {
        list[list.length - 1] = { ...last, text: `${last.text}\n${seg.text}` };
      } else {
        list.push({ id: seg.id, kind: "thought", text: seg.text });
      }
      continue;
    }
    if (seg.kind === "text") {
      const cleaned = (seg.text || "").replace(/^\n+/, "");
      if (!cleaned.trim()) continue;
      const last = list[list.length - 1];
      if (last && last.kind === "text") {
        list[list.length - 1] = {
          ...last,
          text: `${last.text.replace(/\n+$/, "")}\n\n${cleaned}`,
        };
      } else {
        list.push({ id: seg.id, kind: "text", text: cleaned });
      }
      continue;
    }
    if (seg.kind === "tool") {
      if (!seg.toolId || seenToolIds.has(seg.toolId)) continue;
      if (knownToolIds.size > 0 && !knownToolIds.has(seg.toolId)) continue;
      seenToolIds.add(seg.toolId);
      list.push({ id: seg.id, kind: "tool", toolId: seg.toolId });
    }
  }

  for (const tc of toolCalls) {
    if (!seenToolIds.has(tc.id)) {
      seenToolIds.add(tc.id);
      list.push({
        id: `fallback-tool-${tc.id}`,
        kind: "tool",
        toolId: tc.id,
      });
    }
  }

  if (
    streamedText &&
    streamedText.trim() &&
    !list.some((s) => s.kind === "text")
  ) {
    list.push({
      id: "fallback-text",
      kind: "text",
      text: streamedText.replace(/^\n+/, ""),
    });
  }

  const hasWork = list.some((s) => s.kind === "thought" || s.kind === "tool");
  if (!hasWork) {
    const visibleAnswerText =
      list
        .filter((s): s is Extract<TurnSegment, { kind: "text" }> => s.kind === "text")
        .map((s) => s.text.trim())
        .filter(Boolean)
        .join("\n\n") || streamedText;
    return {
      hasChronologicalSegments: true,
      foldSegments: [],
      tailSegments: list,
      visibleAnswerText,
    };
  }

  const textIndices: number[] = [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i]!.kind === "text") textIndices.push(i);
  }

  if (textIndices.length === 0) {
    return {
      hasChronologicalSegments: true,
      foldSegments: list,
      tailSegments: [],
      visibleAnswerText: "",
    };
  }

  const terminalIdx = textIndices[textIndices.length - 1]!;
  const trailingTools = list
    .slice(terminalIdx + 1)
    .filter((s) => s.kind === "tool").length;

  if (trailingTools > 3) {
    return {
      hasChronologicalSegments: true,
      foldSegments: list,
      tailSegments: [],
      visibleAnswerText: "",
    };
  }

  let splitIdx = terminalIdx;
  if (trailingTools === 0 && textIndices.length >= 2) {
    const terminalSeg = list[terminalIdx] as Extract<
      TurnSegment,
      { kind: "text" }
    >;
    const terminalTrimmed = terminalSeg.text.trim();
    if (isThinSignOffReply(terminalTrimmed)) {
      let workItems = 0;
      for (let cursor = terminalIdx - 1; cursor >= 0; cursor -= 1) {
        const entry = list[cursor]!;
        if (entry.kind === "thought") continue;
        if (entry.kind === "tool") {
          workItems += 1;
          if (workItems > 1) break;
          continue;
        }
        if (entry.kind === "text") {
          const candidateTrimmed = entry.text.trim();
          if (
            (workItems === 0 || candidateTrimmed.length >= 400) &&
            candidateTrimmed.length >= 180 &&
            candidateTrimmed.length >= terminalTrimmed.length * 1.5
          ) {
            splitIdx = cursor;
          }
          break;
        }
      }
    }
  }

  const foldSegments = list.slice(0, splitIdx);
  const tailSegments = list.slice(splitIdx);
  const visibleAnswerText = tailSegments
    .filter((s): s is Extract<TurnSegment, { kind: "text" }> => s.kind === "text")
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join("\n\n");

  return {
    hasChronologicalSegments: true,
    foldSegments,
    tailSegments,
    visibleAnswerText,
  };
}

export function visibleSettledRunAnswer(run: CaseRun): string {
  if (run.status === "running") return run.answer;
  if (!run.segments || run.segments.length === 0) return run.answer;
  const partitioned = partitionSettledTurn({
    segments: run.segments,
    streamedText: run.answer || "",
    thoughtText: run.thinking || "",
    toolCalls: run.toolCalls || [],
  });
  return partitioned.visibleAnswerText || run.answer || "";
}
