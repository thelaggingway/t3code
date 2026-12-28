import { useEffect, useMemo, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ActivityIcon,
  CpuIcon,
  GaugeIcon,
  RefreshCwIcon,
  SparklesIcon,
  TimerIcon,
  XIcon,
} from "lucide-react";

import { useThreadProjection } from "../state/entities";
import { cn } from "../lib/utils";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useCustomWorkspaceStore } from "./workspaceStore";
import { routeSegments } from "./threadRoute";
import {
  computeThreadPerformance,
  formatDurationMs,
  formatTps,
  formatTtftMs,
  type ThreadPerformanceSummary,
} from "./turnTelemetry";

interface NormalizedTokenStats {
  threadTitle: string;
  environmentLabel: string;
  branch: string | null;
  usedTokens: number;
  maxTokens: number | null;
  totalProcessedTokens: number | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  uncachedInputTokens: number | null;
  cacheHitPct: number | null;
  outputTokens: number | null;
  reasoningOutputTokens: number | null;
  lastUsedTokens: number | null;
  lastInputTokens: number | null;
  lastCachedInputTokens: number | null;
  lastUncachedInputTokens: number | null;
  lastOutputTokens: number | null;
  lastReasoningOutputTokens: number | null;
  toolUses: number | null;
  durationMs: number | null;
  autoCompactThreshold: number | null;
  costLabel: string | null;
  isDemo: boolean;
}

function fmtTokens(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function fmtDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function parseRouteThreadRef(pathname: string) {
  const parts = routeSegments(pathname);
  if (
    parts.length === 2 &&
    parts[0] &&
    parts[1] &&
    parts[0] !== "draft" &&
    parts[0] !== "settings"
  ) {
    return scopeThreadRef(parts[0] as EnvironmentId, parts[1] as ThreadId);
  }
  return null;
}

function RunningTurnElapsed({ startedAtMs }: { startedAtMs: number }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return <span className="text-sky-400">{formatDurationMs(Math.max(0, nowMs - startedAtMs))}</span>;
}

const TPS_TOOLTIP =
  "Reported output tokens (including reasoning) divided by total turn duration (including tools and waits).";

function buildDemoPerformance(seed: number, bump: number): ThreadPerformanceSummary {
  const turns = [
    {
      providerTurnId: "demo-turn-3",
      displayIndex: 3 + bump,
      ordinal: 3 + bump,
      status: "completed" as const,
      model: "demo",
      startedAtMs: 0,
      completedAtMs: 14_200,
      durationMs: 14_200,
      firstOutputAtMs: 1_300,
      ttftMs: 1_300,
      ttftSuppressed: false,
      outputTokens: 980 + (seed % 5) * 180,
      reasoningTokens: 310,
      avgTps: (980 + (seed % 5) * 180) / 14.2,
      postTtftTps: (980 + (seed % 5) * 180) / 12.9,
      isRunning: false,
    },
    {
      providerTurnId: "demo-turn-2",
      displayIndex: 2 + bump,
      ordinal: 2 + bump,
      status: "completed" as const,
      model: "demo",
      startedAtMs: 0,
      completedAtMs: 28_600,
      durationMs: 28_600,
      firstOutputAtMs: 2_100,
      ttftMs: 2_100,
      ttftSuppressed: false,
      outputTokens: 1_420,
      reasoningTokens: 480,
      avgTps: 1_420 / 28.6,
      postTtftTps: 1_420 / 26.5,
      isRunning: false,
    },
    {
      providerTurnId: "demo-turn-1",
      displayIndex: 1 + bump,
      ordinal: 1 + bump,
      status: "completed" as const,
      model: "demo",
      startedAtMs: 0,
      completedAtMs: 9_400,
      durationMs: 9_400,
      firstOutputAtMs: 950,
      ttftMs: 950,
      ttftSuppressed: false,
      outputTokens: 640,
      reasoningTokens: 180,
      avgTps: 640 / 9.4,
      postTtftTps: 640 / 8.45,
      isRunning: false,
    },
  ];
  const totalOut = turns.reduce((acc, t) => acc + (t.outputTokens ?? 0), 0);
  const totalDurSec = turns.reduce((acc, t) => acc + (t.durationMs ?? 0) / 1000, 0);
  return {
    turns,
    totalTurnCount: turns.length,
    completedTurnCount: turns.length,
    tpsEligibleTurnCount: turns.length,
    ttftEligibleTurnCount: turns.length,
    medianTtftMs: 1_300,
    medianDurationMs: 14_200,
    weightedAvgTps: totalDurSec > 0 ? totalOut / totalDurSec : null,
    latestCompletedTurn: turns[0]!,
    activeRunningTurn: null,
  };
}

export function ThreadTokenInspector() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [demoTurnBump, setDemoTurnBump] = useState(0);
  const [previewSample, setPreviewSample] = useState(false);

  const activeTabKey = useCustomWorkspaceStore((s) => s.activeTabKey);
  const selectedDemoThreadKey = useCustomWorkspaceStore((s) => s.selectedDemoThreadKey);
  const { allThreads } = useCustomThreadsData();

  const routeRef = useMemo(() => parseRouteThreadRef(location.pathname), [location.pathname]);
  const projection = useThreadProjection(routeRef);
  const proj = projection?.projection;
  const turnItemsPerfKey = open ? proj?.turnItems : proj?.turnItems.length;
  const livePerformance = useMemo(
    () => computeThreadPerformance(proj),
    // Skip O(turnItems) recomputation on streaming text deltas while the popover is closed.
    [proj?.providerTurns, proj?.nodes, proj?.attempts, turnItemsPerfKey],
  );

  const activeItem = useMemo(() => {
    if (routeRef) {
      const k = `${routeRef.environmentId}:${routeRef.threadId}`;
      const match = allThreads.find((t) => t.key === k);
      if (match) return match;
    }
    const fallbackKey = activeTabKey ?? selectedDemoThreadKey;
    return allThreads.find((t) => t.key === fallbackKey) ?? allThreads[0] ?? null;
  }, [routeRef, allThreads, activeTabKey, selectedDemoThreadKey]);

  const stats: NormalizedTokenStats | null = useMemo(() => {
    if (!activeItem) return null;

    // 1. Real thread projection with live contextUsage (unless user toggled sample preview)
    if (!activeItem.isDemo && !previewSample && projection) {
      const proj = projection.projection;
      const activeProviderThread =
        proj.providerThreads.find((pt) => pt.id === proj.thread.activeProviderThreadId) ??
        proj.providerThreads.at(-1) ??
        null;
      const u = activeProviderThread?.contextUsage ?? null;

      // Always compute turn-level aggregation so partial contextUsage (e.g. ACP reporting only
      // usedTokens/maxTokens) still falls back to turn.tokenUsage when available.
      const turns = proj.providerTurns ?? [];
      let sumIn = 0;
      let sumCached = 0;
      let sumOut = 0;
      let sumReason = 0;
      let turnLastIn: number | null = null;
      let turnLastCached: number | null = null;
      let turnLastOut: number | null = null;
      let turnLastReason: number | null = null;
      let hasAnyTurnUsage = false;
      for (const turn of turns) {
        const tu = turn.tokenUsage;
        if (tu) {
          hasAnyTurnUsage = true;
          sumIn += tu.inputTokens ?? 0;
          sumCached += tu.cachedInputTokens ?? 0;
          sumOut += tu.outputTokens ?? 0;
          sumReason += tu.reasoningOutputTokens ?? 0;
          turnLastIn = tu.inputTokens ?? null;
          turnLastCached = tu.cachedInputTokens ?? null;
          turnLastOut = tu.outputTokens ?? null;
          turnLastReason = tu.reasoningOutputTokens ?? null;
        }
      }

      if (u || hasAnyTurnUsage) {
        const input = u?.inputTokens ?? (hasAnyTurnUsage ? sumIn : null);
        const cached = u?.cachedInputTokens ?? (hasAnyTurnUsage ? sumCached : null);
        const uncached = input != null && cached != null ? Math.max(0, input - cached) : input;
        const cacheHitPct =
          input != null && input > 0 && cached != null ? Math.round((cached / input) * 100) : null;
        const output = u?.outputTokens ?? (hasAnyTurnUsage ? sumOut : null);
        const reasoning =
          u?.reasoningOutputTokens ?? (hasAnyTurnUsage && sumReason > 0 ? sumReason : null);
        const totalProcessed =
          u?.totalProcessedTokens ??
          (input != null || output != null ? (input ?? 0) + (output ?? 0) : null);

        const lastInput = u?.lastInputTokens ?? (hasAnyTurnUsage ? turnLastIn : null);
        const lastCached = u?.lastCachedInputTokens ?? (hasAnyTurnUsage ? turnLastCached : null);
        const lastUncached =
          lastInput != null && lastCached != null ? Math.max(0, lastInput - lastCached) : lastInput;
        const lastOutput = u?.lastOutputTokens ?? (hasAnyTurnUsage ? turnLastOut : null);
        const lastReasoning =
          u?.lastReasoningOutputTokens ?? (hasAnyTurnUsage ? turnLastReason : null);

        return {
          threadTitle: activeItem.title,
          environmentLabel: activeItem.environmentLabel,
          branch: activeItem.branch,
          usedTokens: u?.usedTokens ?? (hasAnyTurnUsage ? sumIn + sumOut : 0),
          maxTokens: u?.maxTokens ?? null,
          totalProcessedTokens: totalProcessed,
          inputTokens: input,
          cachedInputTokens: cached,
          uncachedInputTokens: uncached,
          cacheHitPct,
          outputTokens: output,
          reasoningOutputTokens: reasoning,
          lastUsedTokens:
            u?.lastUsedTokens ??
            (lastInput != null || lastOutput != null ? (lastInput ?? 0) + (lastOutput ?? 0) : null),
          lastInputTokens: lastInput,
          lastCachedInputTokens: lastCached,
          lastUncachedInputTokens: lastUncached,
          lastOutputTokens: lastOutput,
          lastReasoningOutputTokens: lastReasoning,
          toolUses: u?.toolUses ?? null,
          durationMs: u?.durationMs ?? null,
          autoCompactThreshold: u?.autoCompactThreshold ?? null,
          costLabel: u?.cost
            ? `${u.cost.currency === "USD" ? "$" : ""}${u.cost.amount.toFixed(4)}`
            : null,
          isDemo: false,
        };
      }
      return {
        threadTitle: activeItem.title,
        environmentLabel: activeItem.environmentLabel,
        branch: activeItem.branch,
        usedTokens: 0,
        maxTokens: null,
        totalProcessedTokens: null,
        inputTokens: null,
        cachedInputTokens: null,
        uncachedInputTokens: null,
        cacheHitPct: null,
        outputTokens: null,
        reasoningOutputTokens: null,
        lastUsedTokens: null,
        lastInputTokens: null,
        lastCachedInputTokens: null,
        lastUncachedInputTokens: null,
        lastOutputTokens: null,
        lastReasoningOutputTokens: null,
        toolUses: null,
        durationMs: null,
        autoCompactThreshold: null,
        costLabel: null,
        isDemo: false,
      };
    }

    // 2. Demo thread realistic telemetry (refreshes when simulating a turn)
    const seed = activeItem.key.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const bump = demoTurnBump * 6_400;
    const maxTokens = 200_000;
    const usedTokens = Math.min(maxTokens, 28_000 + (seed % 55) * 1_100 + bump);
    const cached = Math.round(usedTokens * 0.83);
    const uncached = Math.max(0, usedTokens - cached);
    const output = 4_200 + (seed % 19) * 320 + demoTurnBump * 1_150;
    const reasoning = Math.round(output * 0.35);
    const totalProcessed = usedTokens + output + demoTurnBump * 12_000;
    const lastCached = 18_400 + (seed % 9) * 900 + demoTurnBump * 2_200;
    const lastUncached = 2_100 + (seed % 7) * 240;
    const lastOutput = 980 + (seed % 5) * 180;
    const lastReasoning = Math.round(lastOutput * 0.32);

    return {
      threadTitle: activeItem.title,
      environmentLabel: activeItem.environmentLabel,
      branch: activeItem.branch,
      usedTokens,
      maxTokens,
      totalProcessedTokens: totalProcessed,
      inputTokens: usedTokens,
      cachedInputTokens: cached,
      uncachedInputTokens: uncached,
      cacheHitPct: Math.round((cached / usedTokens) * 100),
      outputTokens: output,
      reasoningOutputTokens: reasoning,
      lastUsedTokens: lastCached + lastUncached + lastOutput,
      lastInputTokens: lastCached + lastUncached,
      lastCachedInputTokens: lastCached,
      lastUncachedInputTokens: lastUncached,
      lastOutputTokens: lastOutput,
      lastReasoningOutputTokens: lastReasoning,
      toolUses: 4 + (seed % 8) + demoTurnBump * 2,
      durationMs: 3_400 + (seed % 6) * 850,
      autoCompactThreshold: 160_000,
      costLabel: `$${(uncached * 0.000003 + cached * 0.0000003 + output * 0.000015).toFixed(4)}`,
      isDemo: true,
    };
  }, [activeItem, projection, demoTurnBump, previewSample]);

  const performance: ThreadPerformanceSummary = useMemo(() => {
    if (!activeItem) return livePerformance;
    if (activeItem.isDemo || previewSample) {
      const seed = activeItem.key.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
      return buildDemoPerformance(seed, demoTurnBump);
    }
    return livePerformance;
  }, [activeItem, previewSample, demoTurnBump, livePerformance]);

  if (!stats) return null;

  const pct =
    stats.maxTokens && stats.maxTokens > 0
      ? Math.min(100, Math.round((stats.usedTokens / stats.maxTokens) * 100))
      : null;
  const latestAvgTps = performance.latestCompletedTurn?.avgTps ?? null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium whitespace-nowrap transition-colors",
          open
            ? "bg-primary/20 text-primary"
            : "text-foreground/85 hover:bg-accent hover:text-foreground",
        )}
        title="Per-thread token & performance telemetry breakdown"
      >
        <GaugeIcon className="size-3 text-sky-400" />
        <span className="tabular-nums">
          {stats.usedTokens > 0
            ? `${fmtTokens(stats.usedTokens)}${stats.maxTokens ? ` / ${fmtTokens(stats.maxTokens)}` : ""}`
            : "Tokens"}
        </span>
        {stats.cacheHitPct != null ? (
          <span className="hidden text-3xs text-emerald-400 md:inline">
            · {stats.cacheHitPct}% cached
          </span>
        ) : null}
        {latestAvgTps != null ? (
          <span
            className="hidden text-3xs tabular-nums text-sky-400/90 lg:inline"
            title={TPS_TOOLTIP}
          >
            · {formatTps(latestAvgTps)} tok/s
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="fixed right-3 bottom-9 z-50 w-96 max-w-[calc(100vw-1.5rem)] rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-2xl">
          <div className="mb-2 flex items-start justify-between gap-2 border-b border-border pb-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <ActivityIcon className="size-3.5 text-sky-400" />
                <span className="truncate">Thread Token Telemetry</span>
              </div>
              <div className="mt-0.5 truncate text-2xs text-muted-foreground">
                {stats.threadTitle} · {stats.environmentLabel}
                {stats.branch ? ` (${stats.branch})` : ""}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>

          {/* Context window bar */}
          <div className="mb-2.5">
            <div className="mb-1 flex items-center justify-between text-2xs">
              <span className="text-muted-foreground">Context Window</span>
              <span className="font-medium tabular-nums">
                {fmtTokens(stats.usedTokens)}
                {stats.maxTokens ? ` / ${fmtTokens(stats.maxTokens)} (${pct}%)` : ""}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  pct != null && pct >= 80 ? "bg-amber-400" : "bg-sky-400",
                )}
                style={{ width: `${pct ?? 0}%` }}
              />
            </div>
            {stats.autoCompactThreshold ? (
              <div className="mt-1 text-3xs text-muted-foreground">
                Auto-compact threshold: {fmtTokens(stats.autoCompactThreshold)}
              </div>
            ) : null}
          </div>

          {/* Cumulative Thread Totals + Last Turn (or compact notice if provider only reports context window) */}
          {stats.totalProcessedTokens != null ||
          stats.inputTokens != null ||
          stats.outputTokens != null ||
          stats.lastInputTokens != null ||
          stats.lastOutputTokens != null ? (
            <>
              <div className="mb-2.5 rounded-lg border border-border bg-muted/25 p-2">
                <div className="mb-1.5 flex items-center justify-between text-2xs font-medium text-muted-foreground">
                  <span>Thread Totals</span>
                  {stats.costLabel ? (
                    <span className="font-mono text-emerald-500">{stats.costLabel}</span>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Total processed</span>
                    <span className="font-medium">{fmtTokens(stats.totalProcessedTokens)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cache hit</span>
                    <span className="font-medium text-emerald-500">
                      {stats.cacheHitPct != null ? `${stats.cacheHitPct}%` : "—"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Uncached in</span>
                    <span className="font-medium">{fmtTokens(stats.uncachedInputTokens)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cached in</span>
                    <span className="font-medium text-emerald-500">
                      {fmtTokens(stats.cachedInputTokens)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Output</span>
                    <span className="font-medium">{fmtTokens(stats.outputTokens)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Reasoning</span>
                    <span className="font-medium text-violet-500">
                      {fmtTokens(stats.reasoningOutputTokens)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/25 p-2">
                <div className="mb-1.5 flex items-center justify-between text-2xs font-medium text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <CpuIcon className="size-3" />
                    Last Turn
                  </span>
                  <span className="font-normal normal-case text-muted-foreground">
                    {stats.toolUses != null ? `${stats.toolUses} tools` : ""}
                    {stats.toolUses != null && stats.durationMs != null ? " · " : ""}
                    {stats.durationMs != null ? fmtDuration(stats.durationMs) : ""}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Uncached in</span>
                    <span className="font-medium">{fmtTokens(stats.lastUncachedInputTokens)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cached in</span>
                    <span className="font-medium text-emerald-500">
                      {fmtTokens(stats.lastCachedInputTokens)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Output</span>
                    <span className="font-medium">{fmtTokens(stats.lastOutputTokens)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Reasoning</span>
                    <span className="font-medium text-violet-500">
                      {fmtTokens(stats.lastReasoningOutputTokens)}
                    </span>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-border bg-muted/25 px-2.5 py-2 text-2xs text-muted-foreground">
              Detailed input/output/cache breakdown is not reported by this provider (context window
              only).
            </div>
          )}

          {/* Performance (Timing & Turn-Averaged Throughput) */}
          {performance.totalTurnCount > 0 ? (
            <div className="mt-2.5 rounded-lg border border-border bg-muted/25 p-2">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-2xs font-medium text-muted-foreground">
                <span className="inline-flex items-center gap-1" title={TPS_TOOLTIP}>
                  <TimerIcon className="size-3 text-sky-400" />
                  Performance
                </span>
                <span
                  className="font-normal tabular-nums text-muted-foreground"
                  title="Turns with complete provider-reported output tokens out of completed root turns"
                >
                  TPS: {performance.tpsEligibleTurnCount}/{performance.completedTurnCount} turns
                </span>
              </div>

              <div className="mb-2 grid grid-cols-3 gap-1.5 tabular-nums">
                <div
                  className="rounded-md border border-border/60 bg-background/40 px-2 py-1"
                  title="Median approximate time to first output across completed root turns"
                >
                  <div className="text-3xs text-muted-foreground">Med ≈TTFT</div>
                  <div className="font-medium text-foreground">
                    {formatTtftMs(performance.medianTtftMs)}
                  </div>
                </div>
                <div
                  className="rounded-md border border-border/60 bg-background/40 px-2 py-1"
                  title="Median total duration across completed root turns"
                >
                  <div className="text-3xs text-muted-foreground">Med Dur</div>
                  <div className="font-medium text-foreground">
                    {formatDurationMs(performance.medianDurationMs)}
                  </div>
                </div>
                <div
                  className="rounded-md border border-border/60 bg-background/40 px-2 py-1"
                  title={TPS_TOOLTIP}
                >
                  <div className="text-3xs text-muted-foreground">Avg tok/s</div>
                  <div className="font-medium text-sky-400">
                    {formatTps(performance.weightedAvgTps)}
                  </div>
                </div>
              </div>

              <div className="max-h-40 overflow-y-auto rounded-md border border-border/50 bg-background/30">
                <table className="w-full border-collapse text-2xs tabular-nums">
                  <thead className="sticky top-0 bg-popover/95 text-3xs text-muted-foreground">
                    <tr className="border-b border-border/60">
                      <th className="px-1.5 py-1 text-left font-medium">Turn</th>
                      <th
                        className="px-1.5 py-1 text-right font-medium"
                        title="Approximate time to first assistant, reasoning, or plan item"
                      >
                        ≈TTFT
                      </th>
                      <th className="px-1.5 py-1 text-right font-medium">Dur</th>
                      <th className="px-1.5 py-1 text-right font-medium">Out</th>
                      <th className="px-1.5 py-1 text-right font-medium" title={TPS_TOOLTIP}>
                        tok/s
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {performance.turns.map((row) => {
                      const tpsTitle = [
                        row.model ? `Model: ${row.model}` : null,
                        row.postTtftTps != null
                          ? `Post-TTFT: ${formatTps(row.postTtftTps)} tok/s`
                          : null,
                        row.reasoningTokens != null && row.reasoningTokens > 0
                          ? `Includes ${fmtTokens(row.reasoningTokens)} reasoning`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <tr
                          key={row.providerTurnId}
                          className="border-b border-border/30 last:border-b-0 hover:bg-accent/40"
                        >
                          <td className="px-1.5 py-1 text-left text-muted-foreground">
                            #{row.displayIndex}
                            {row.isRunning ? (
                              <span className="ml-1 inline-block size-1.5 rounded-full bg-sky-400 align-middle" />
                            ) : null}
                          </td>
                          <td
                            className="px-1.5 py-1 text-right"
                            title={
                              row.ttftSuppressed
                                ? "Suppressed: earlier output items may be folded in history"
                                : undefined
                            }
                          >
                            {formatTtftMs(row.ttftMs)}
                          </td>
                          <td className="px-1.5 py-1 text-right">
                            {row.isRunning && row.startedAtMs != null ? (
                              <RunningTurnElapsed startedAtMs={row.startedAtMs} />
                            ) : (
                              formatDurationMs(row.durationMs)
                            )}
                          </td>
                          <td className="px-1.5 py-1 text-right">{fmtTokens(row.outputTokens)}</td>
                          <td
                            className={cn(
                              "px-1.5 py-1 text-right font-medium",
                              row.avgTps != null ? "text-sky-400" : "text-muted-foreground",
                            )}
                            title={tpsTitle || undefined}
                          >
                            {row.isRunning ? "…" : formatTps(row.avgTps)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {stats.isDemo ? (
            <div className="mt-2 flex items-center justify-between text-2xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <SparklesIcon className="size-3 text-amber-400" />
                {previewSample ? "Sample preview" : "Demo telemetry"}
              </span>
              <div className="flex items-center gap-1">
                {previewSample ? (
                  <button
                    type="button"
                    onClick={() => setPreviewSample(false)}
                    className="rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    Live
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setDemoTurnBump((n) => n + 1)}
                  className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-foreground hover:bg-accent"
                >
                  <RefreshCwIcon className="size-2.5" />
                  Simulate turn
                </button>
              </div>
            </div>
          ) : stats.usedTokens === 0 ? (
            <div className="mt-2 flex items-center justify-between text-2xs text-muted-foreground">
              <span>No token data (Replay / new thread)</span>
              <button
                type="button"
                onClick={() => setPreviewSample(true)}
                className="rounded border border-border px-1.5 py-0.5 text-foreground hover:bg-accent"
              >
                Preview sample
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
