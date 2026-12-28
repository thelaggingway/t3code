import * as DateTime from "effect/DateTime";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";

export interface TurnTelemetryRow {
  readonly providerTurnId: string;
  readonly displayIndex: number;
  readonly ordinal: number;
  readonly status: OrchestrationV2ProviderTurn["status"];
  readonly model: string | null;
  readonly startedAtMs: number | null;
  readonly completedAtMs: number | null;
  readonly durationMs: number | null;
  readonly firstOutputAtMs: number | null;
  readonly ttftMs: number | null;
  readonly ttftSuppressed: boolean;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly avgTps: number | null;
  readonly postTtftTps: number | null;
  readonly isRunning: boolean;
}

export interface ThreadPerformanceSummary {
  /** Root turns sorted newest-first for display. */
  readonly turns: ReadonlyArray<TurnTelemetryRow>;
  readonly totalTurnCount: number;
  readonly completedTurnCount: number;
  readonly tpsEligibleTurnCount: number;
  readonly ttftEligibleTurnCount: number;
  readonly medianTtftMs: number | null;
  readonly medianDurationMs: number | null;
  /** Weighted across completed turns with complete usage: sum(outputTokens) / sum(durationSec). */
  readonly weightedAvgTps: number | null;
  readonly latestCompletedTurn: TurnTelemetryRow | null;
  readonly activeRunningTurn: TurnTelemetryRow | null;
}

type TelemetryProjectionInput = Pick<
  OrchestrationV2ThreadProjection,
  "providerTurns" | "turnItems" | "nodes" | "attempts"
>;

const FIRST_OUTPUT_ITEM_TYPES = new Set<string>([
  "assistant_message",
  "reasoning",
  "proposed_plan",
]);

function toEpochMs(value: DateTime.Utc | string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const ms = DateTime.toEpochMillis(value);
  return Number.isFinite(ms) ? ms : null;
}

function median(values: ReadonlyArray<number>): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

interface FirstOutputCandidate {
  startedAtMs: number;
  ordinal: number;
}

interface DeferredMarker {
  minOrdinal: number;
  deferredTurn: boolean;
}

/**
 * Computes root-turn timing and throughput telemetry from an OrchestrationV2ThreadProjection
 * in a single O(items + turns) pass, without mutating or touching backend contracts.
 */
export function computeThreadPerformance(
  projection: TelemetryProjectionInput | null | undefined,
): ThreadPerformanceSummary {
  if (!projection || projection.providerTurns.length === 0) {
    return {
      turns: [],
      totalTurnCount: 0,
      completedTurnCount: 0,
      tpsEligibleTurnCount: 0,
      ttftEligibleTurnCount: 0,
      medianTtftMs: null,
      medianDurationMs: null,
      weightedAvgTps: null,
      latestCompletedTurn: null,
      activeRunningTurn: null,
    };
  }

  // 1. Resolve root nodes & attempts so nested subagent/child turns are excluded.
  const rootNodeIds = new Set<string>();
  const attemptRunById = new Map<string, string>();
  const rootAttemptTurnIds = new Set<string>();

  for (const node of projection.nodes) {
    if (node.kind === "root_turn" || node.parentNodeId === null) {
      rootNodeIds.add(node.id);
    }
  }
  for (const attempt of projection.attempts) {
    rootNodeIds.add(attempt.rootNodeId);
    attemptRunById.set(attempt.id, attempt.runId);
    if (attempt.providerTurnId != null) {
      rootAttemptTurnIds.add(attempt.providerTurnId);
    }
  }

  const hasGraphMetadata = projection.nodes.length > 0 || projection.attempts.length > 0;

  // 2. Single O(items) pass: earliest output item startedAt per providerTurnId + deferred markers.
  const firstOutputByTurnId = new Map<string, FirstOutputCandidate>();
  const deferredByTurnId = new Map<string, DeferredMarker>();
  const deferredByRunId = new Map<string, DeferredMarker>();

  for (const item of projection.turnItems) {
    if (item.deferredWork != null) {
      const deferredTurn = item.deferredWork.deferredTurn === true;
      if (item.providerTurnId != null) {
        const prev = deferredByTurnId.get(item.providerTurnId);
        if (!prev) {
          deferredByTurnId.set(item.providerTurnId, {
            minOrdinal: item.ordinal,
            deferredTurn,
          });
        } else {
          if (item.ordinal < prev.minOrdinal) prev.minOrdinal = item.ordinal;
          if (deferredTurn) prev.deferredTurn = true;
        }
      } else if (item.runId != null) {
        const prev = deferredByRunId.get(item.runId);
        if (!prev) {
          deferredByRunId.set(item.runId, {
            minOrdinal: item.ordinal,
            deferredTurn,
          });
        } else {
          if (item.ordinal < prev.minOrdinal) prev.minOrdinal = item.ordinal;
          if (deferredTurn) prev.deferredTurn = true;
        }
      }
    }

    if (
      item.providerTurnId != null &&
      FIRST_OUTPUT_ITEM_TYPES.has(item.type) &&
      item.startedAt != null
    ) {
      const startedAtMs = toEpochMs(item.startedAt);
      if (startedAtMs != null) {
        const prev = firstOutputByTurnId.get(item.providerTurnId);
        if (
          !prev ||
          startedAtMs < prev.startedAtMs ||
          (startedAtMs === prev.startedAtMs && item.ordinal < prev.ordinal)
        ) {
          firstOutputByTurnId.set(item.providerTurnId, {
            startedAtMs,
            ordinal: item.ordinal,
          });
        }
      }
    }
  }

  // 3. Filter to delivered root turns and order chronologically.
  const rootTurns: Array<{ turn: OrchestrationV2ProviderTurn; sortTs: number; seq: number }> = [];
  for (let i = 0; i < projection.providerTurns.length; i++) {
    const turn = projection.providerTurns[i]!;
    if (turn.promptDropped === true) continue;
    if (hasGraphMetadata && !rootNodeIds.has(turn.nodeId) && !rootAttemptTurnIds.has(turn.id)) {
      continue;
    }
    const sortTs =
      toEpochMs(turn.startedAt) ?? toEpochMs(turn.completedAt) ?? Number.MAX_SAFE_INTEGER;
    rootTurns.push({ turn, sortTs, seq: i });
  }

  rootTurns.sort((a, b) => {
    if (a.sortTs !== b.sortTs) return a.sortTs - b.sortTs;
    if (a.turn.ordinal !== b.turn.ordinal) return a.turn.ordinal - b.turn.ordinal;
    return a.seq - b.seq;
  });

  // 4. Build per-turn telemetry rows and thread-level aggregates.
  const chronologicalRows: TurnTelemetryRow[] = [];
  const ttftValues: number[] = [];
  const durationValues: number[] = [];
  let weightedOutputSum = 0;
  let weightedDurationSecSum = 0;
  let completedTurnCount = 0;
  let tpsEligibleTurnCount = 0;
  let latestCompletedTurn: TurnTelemetryRow | null = null;
  let activeRunningTurn: TurnTelemetryRow | null = null;

  for (let i = 0; i < rootTurns.length; i++) {
    const { turn } = rootTurns[i]!;
    const startedAtMs = toEpochMs(turn.startedAt);
    const completedAtMs = toEpochMs(turn.completedAt);
    const isCompleted = turn.status === "completed";
    const isRunning = turn.status === "running" || turn.status === "pending";

    const rawDurationMs =
      isCompleted && startedAtMs != null && completedAtMs != null
        ? completedAtMs - startedAtMs
        : null;
    const durationMs = rawDurationMs != null && rawDurationMs > 0 ? rawDurationMs : null;

    // Check whether folded/deferred history could hide an earlier output item for this turn.
    const firstOut = firstOutputByTurnId.get(turn.id) ?? null;
    const turnDeferred = deferredByTurnId.get(turn.id) ?? null;
    const runId = turn.runAttemptId != null ? attemptRunById.get(turn.runAttemptId) : undefined;
    const runDeferred = runId != null ? (deferredByRunId.get(runId) ?? null) : null;

    const checkDeferredUncertain = (marker: DeferredMarker | null): boolean => {
      if (!marker) return false;
      if (marker.deferredTurn) return true;
      // If a deferred placeholder appears at or before the earliest observed output item
      // (or no output item is visible), an earlier output item may have been folded.
      return firstOut == null || marker.minOrdinal <= firstOut.ordinal;
    };

    const ttftSuppressed =
      checkDeferredUncertain(turnDeferred) || checkDeferredUncertain(runDeferred);

    let firstOutputAtMs: number | null = null;
    let ttftMs: number | null = null;
    if (!ttftSuppressed && firstOut != null && startedAtMs != null) {
      const candidateTtft = firstOut.startedAtMs - startedAtMs;
      const beforeOrAtComplete = completedAtMs == null || firstOut.startedAtMs <= completedAtMs;
      if (candidateTtft >= 0 && beforeOrAtComplete) {
        firstOutputAtMs = firstOut.startedAtMs;
        ttftMs = candidateTtft;
      }
    }

    // Strict per-turn generation usage: only complete turnTokenUsage for non-local commands.
    // Never fall back to turn.tokenUsage (which is context-window / last-message accounting).
    const ttu = turn.turnTokenUsage;
    const hasCompleteUsage =
      ttu != null &&
      ttu.usageStatus === "complete" &&
      ttu.localCommand !== true &&
      Number.isFinite(ttu.outputTokens);

    const outputTokens = hasCompleteUsage ? ttu.outputTokens : null;
    const reasoningTokens =
      hasCompleteUsage && ttu.reasoningTokens != null && Number.isFinite(ttu.reasoningTokens)
        ? ttu.reasoningTokens
        : null;

    const avgTps =
      isCompleted && durationMs != null && durationMs > 0 && outputTokens != null
        ? outputTokens / (durationMs / 1000)
        : null;

    const postTtftMs =
      isCompleted && firstOutputAtMs != null && completedAtMs != null
        ? completedAtMs - firstOutputAtMs
        : null;
    const postTtftTps =
      postTtftMs != null && postTtftMs > 0 && outputTokens != null
        ? outputTokens / (postTtftMs / 1000)
        : null;

    const row: TurnTelemetryRow = {
      providerTurnId: turn.id,
      displayIndex: i + 1,
      ordinal: turn.ordinal,
      status: turn.status,
      model: turn.model ?? null,
      startedAtMs,
      completedAtMs,
      durationMs,
      firstOutputAtMs,
      ttftMs,
      ttftSuppressed,
      outputTokens,
      reasoningTokens,
      avgTps,
      postTtftTps,
      isRunning,
    };

    chronologicalRows.push(row);

    if (isCompleted) {
      completedTurnCount += 1;
      latestCompletedTurn = row;
      if (durationMs != null) {
        durationValues.push(durationMs);
      }
      if (ttftMs != null) {
        ttftValues.push(ttftMs);
      }
      if (durationMs != null && outputTokens != null) {
        tpsEligibleTurnCount += 1;
        weightedOutputSum += outputTokens;
        weightedDurationSecSum += durationMs / 1000;
      }
    } else if (isRunning && startedAtMs != null) {
      activeRunningTurn = row;
    }
  }

  return {
    turns: chronologicalRows.reverse(),
    totalTurnCount: chronologicalRows.length,
    completedTurnCount,
    tpsEligibleTurnCount,
    ttftEligibleTurnCount: ttftValues.length,
    medianTtftMs: median(ttftValues),
    medianDurationMs: median(durationValues),
    weightedAvgTps: weightedDurationSecSum > 0 ? weightedOutputSum / weightedDurationSecSum : null,
    latestCompletedTurn,
    activeRunningTurn,
  };
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const remSec = Math.floor(totalSec % 60);
  return `${mins}m ${String(remSec).padStart(2, "0")}s`;
}

export function formatTtftMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatTps(tps: number | null | undefined): string {
  if (tps == null || !Number.isFinite(tps) || tps < 0) return "—";
  return tps >= 100 ? tps.toFixed(0) : tps.toFixed(1);
}
