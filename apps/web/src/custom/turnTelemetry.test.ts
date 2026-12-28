import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  computeThreadPerformance,
  formatDurationMs,
  formatTps,
  formatTtftMs,
} from "./turnTelemetry";

const utc = (iso: string) => DateTime.makeUnsafe(iso);

function makeTurn(overrides: Record<string, unknown> = {}) {
  return {
    id: "turn-1",
    providerThreadId: "pt-1",
    nodeId: "node-root-1",
    runAttemptId: "attempt-1",
    nativeTurnRef: null,
    ordinal: 1,
    status: "completed" as const,
    startedAt: utc("2026-12-28T00:00:00.000Z"),
    completedAt: utc("2026-12-28T00:00:10.000Z"),
    ...overrides,
  };
}

function makeItem(overrides: Record<string, unknown> = {}) {
  return {
    id: "item-1",
    threadId: "thread-1",
    runId: "run-1",
    nodeId: "node-root-1",
    providerThreadId: "pt-1",
    providerTurnId: "turn-1",
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed" as const,
    title: null,
    type: "assistant_message" as const,
    startedAt: utc("2026-12-28T00:00:02.000Z"),
    completedAt: utc("2026-12-28T00:00:10.000Z"),
    updatedAt: utc("2026-12-28T00:00:10.000Z"),
    ...overrides,
  };
}

describe("computeThreadPerformance", () => {
  it("computes duration, ≈TTFT, avg TPS, and weighted thread summary across turns", () => {
    const summary = computeThreadPerformance({
      nodes: [
        { id: "node-root-1", kind: "root_turn", parentNodeId: null } as never,
        { id: "node-root-2", kind: "root_turn", parentNodeId: null } as never,
      ],
      attempts: [
        {
          id: "attempt-1",
          runId: "run-1",
          rootNodeId: "node-root-1",
          providerTurnId: "turn-1",
        } as never,
        {
          id: "attempt-2",
          runId: "run-2",
          rootNodeId: "node-root-2",
          providerTurnId: "turn-2",
        } as never,
      ],
      providerTurns: [
        makeTurn({
          id: "turn-1",
          nodeId: "node-root-1",
          runAttemptId: "attempt-1",
          ordinal: 1,
          startedAt: utc("2026-12-28T00:00:00.000Z"),
          completedAt: utc("2026-12-28T00:00:10.000Z"),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 5000,
            outputTokens: 1000,
            reasoningTokens: 400,
            hasSubagents: false,
          },
        }) as never,
        makeTurn({
          id: "turn-2",
          nodeId: "node-root-2",
          runAttemptId: "attempt-2",
          ordinal: 2,
          startedAt: utc("2026-12-28T00:01:00.000Z"),
          completedAt: utc("2026-12-28T00:01:30.000Z"),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 8000,
            outputTokens: 600,
            hasSubagents: false,
          },
        }) as never,
      ],
      turnItems: [
        makeItem({
          id: "item-r1",
          providerTurnId: "turn-1",
          type: "reasoning",
          ordinal: 1,
          startedAt: utc("2026-12-28T00:00:01.500Z"),
        }) as never,
        makeItem({
          id: "item-a1",
          providerTurnId: "turn-1",
          type: "assistant_message",
          ordinal: 2,
          startedAt: utc("2026-12-28T00:00:03.000Z"),
        }) as never,
        makeItem({
          id: "item-a2",
          providerTurnId: "turn-2",
          type: "assistant_message",
          ordinal: 3,
          startedAt: utc("2026-12-28T00:01:02.500Z"),
        }) as never,
      ],
    });

    expect(summary.completedTurnCount).toBe(2);
    expect(summary.tpsEligibleTurnCount).toBe(2);
    expect(summary.ttftEligibleTurnCount).toBe(2);
    // Newest-first display order
    expect(summary.turns.map((t) => t.providerTurnId)).toEqual(["turn-2", "turn-1"]);
    expect(summary.turns[0]?.displayIndex).toBe(2);
    expect(summary.turns[0]?.durationMs).toBe(30_000);
    expect(summary.turns[0]?.ttftMs).toBe(2_500);
    expect(summary.turns[0]?.avgTps).toBeCloseTo(20, 4);

    // Turn 1 uses reasoning item (1.5s) rather than later assistant_message (3.0s)
    // and does NOT double-count reasoningTokens on top of outputTokens.
    expect(summary.turns[1]?.ttftMs).toBe(1_500);
    expect(summary.turns[1]?.outputTokens).toBe(1000);
    expect(summary.turns[1]?.avgTps).toBeCloseTo(100, 4);

    // Weighted TPS = (1000 + 600) / (10 + 30) = 40 tok/s
    expect(summary.weightedAvgTps).toBeCloseTo(40, 4);
    expect(summary.medianTtftMs).toBe(2_000);
    expect(summary.medianDurationMs).toBe(20_000);
  });

  it("never falls back to turn.tokenUsage and ignores partial or localCommand usage", () => {
    const summary = computeThreadPerformance({
      nodes: [{ id: "node-root-1", kind: "root_turn", parentNodeId: null } as never],
      attempts: [],
      providerTurns: [
        makeTurn({
          id: "turn-tokenUsage-only",
          ordinal: 1,
          tokenUsage: {
            usedTokens: 12000,
            outputTokens: 900,
            updatedAt: "2026-12-28T00:00:10.000Z",
          },
        }) as never,
        makeTurn({
          id: "turn-partial",
          ordinal: 2,
          startedAt: utc("2026-12-28T00:01:00.000Z"),
          completedAt: utc("2026-12-28T00:01:10.000Z"),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "partial",
            outputTokens: 500,
            hasSubagents: false,
          },
        }) as never,
        makeTurn({
          id: "turn-local-cmd",
          ordinal: 3,
          startedAt: utc("2026-12-28T00:02:00.000Z"),
          completedAt: utc("2026-12-28T00:02:05.000Z"),
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 100,
            outputTokens: 50,
            localCommand: true,
            hasSubagents: false,
          },
        }) as never,
      ],
      turnItems: [],
    });

    expect(summary.completedTurnCount).toBe(3);
    expect(summary.tpsEligibleTurnCount).toBe(0);
    expect(summary.weightedAvgTps).toBeNull();
    for (const row of summary.turns) {
      expect(row.outputTokens).toBeNull();
      expect(row.avgTps).toBeNull();
      expect(row.durationMs).not.toBeNull();
    }
  });

  it("suppresses ≈TTFT when deferredWork may hide earlier output and never uses updatedAt", () => {
    const summary = computeThreadPerformance({
      nodes: [{ id: "node-root-1", kind: "root_turn", parentNodeId: null } as never],
      attempts: [
        {
          id: "attempt-1",
          runId: "run-1",
          rootNodeId: "node-root-1",
          providerTurnId: "turn-1",
        } as never,
        {
          id: "attempt-2",
          runId: "run-2",
          rootNodeId: "node-root-1",
          providerTurnId: "turn-2",
        } as never,
      ],
      providerTurns: [
        makeTurn({
          id: "turn-1",
          runAttemptId: "attempt-1",
          ordinal: 1,
        }) as never,
        makeTurn({
          id: "turn-2",
          runAttemptId: "attempt-2",
          ordinal: 2,
          startedAt: utc("2026-12-28T00:01:00.000Z"),
          completedAt: utc("2026-12-28T00:01:10.000Z"),
        }) as never,
      ],
      turnItems: [
        // Deferred placeholder before observed assistant message in turn-1
        makeItem({
          id: "item-def",
          providerTurnId: "turn-1",
          type: "command_execution",
          ordinal: 1,
          deferredWork: { cursor: "c1", itemCount: 5, lastOrdinal: 4 },
        }) as never,
        makeItem({
          id: "item-a1",
          providerTurnId: "turn-1",
          type: "assistant_message",
          ordinal: 5,
          startedAt: utc("2026-12-28T00:00:04.000Z"),
        }) as never,
        // Turn 2 has null startedAt (only updatedAt) -> must yield null TTFT
        makeItem({
          id: "item-a2",
          providerTurnId: "turn-2",
          type: "assistant_message",
          ordinal: 6,
          startedAt: null,
          updatedAt: utc("2026-12-28T00:01:03.000Z"),
        }) as never,
      ],
    });

    const t1 = summary.turns.find((t) => t.providerTurnId === "turn-1")!;
    const t2 = summary.turns.find((t) => t.providerTurnId === "turn-2")!;
    expect(t1.ttftSuppressed).toBe(true);
    expect(t1.ttftMs).toBeNull();
    expect(t2.ttftMs).toBeNull();
  });

  it("excludes nested subagent turns and tracks active running turns separately", () => {
    const summary = computeThreadPerformance({
      nodes: [
        { id: "node-root-1", kind: "root_turn", parentNodeId: null } as never,
        { id: "node-sub-1", kind: "subagent", parentNodeId: "node-root-1" } as never,
      ],
      attempts: [],
      providerTurns: [
        makeTurn({
          id: "turn-sub",
          nodeId: "node-sub-1",
          ordinal: 1,
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 1000,
            outputTokens: 5000,
            hasSubagents: false,
          },
        }) as never,
        makeTurn({
          id: "turn-running",
          nodeId: "node-root-1",
          ordinal: 2,
          status: "running",
          startedAt: utc("2026-12-28T00:05:00.000Z"),
          completedAt: null,
        }) as never,
      ],
      turnItems: [],
    });

    expect(summary.totalTurnCount).toBe(1);
    expect(summary.completedTurnCount).toBe(0);
    expect(summary.activeRunningTurn?.providerTurnId).toBe("turn-running");
    expect(summary.turns[0]?.isRunning).toBe(true);
    expect(summary.turns[0]?.avgTps).toBeNull();
  });
});

describe("turnTelemetry formatters", () => {
  it("formats durations, TTFT, and TPS cleanly", () => {
    expect(formatDurationMs(420)).toBe("420ms");
    expect(formatDurationMs(38_400)).toBe("38.4s");
    expect(formatDurationMs(64_000)).toBe("1m 04s");
    expect(formatDurationMs(null)).toBe("—");

    expect(formatTtftMs(850)).toBe("850ms");
    expect(formatTtftMs(1_250)).toBe("1.3s");
    expect(formatTtftMs(-10)).toBe("—");

    expect(formatTps(24.34)).toBe("24.3");
    expect(formatTps(135.2)).toBe("135");
    expect(formatTps(null)).toBe("—");
  });
});
