import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ClockIcon,
  CoinsIcon,
  GaugeIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  WalletIcon,
} from "lucide-react";

import { cn } from "../lib/utils";
import {
  type BifrostProviderBalance,
  type BifrostProviderUsageRow,
  type BifrostUsageResponse,
  fetchBifrostUsage,
  triggerBifrostSync,
} from "./projectsApi";
import { useCustomWorkspaceStore } from "./workspaceStore";

type SpendRange = "24h" | "7d" | "30d";
type FilterTab = "all" | "quotas" | "balances" | "alerts";

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return "$0.00";
  if (amount >= 100) return `$${amount.toFixed(2)}`;
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  if (amount === 0) return "$0.00";
  return `$${amount.toFixed(4)}`;
}

function formatBalance(bal: BifrostProviderBalance): string {
  if (bal.unitAmount !== undefined && bal.unitLabel) {
    return `${bal.unitAmount.toLocaleString()} ${bal.unitLabel} (~${formatUsd(bal.amount)})`;
  }
  const cur = bal.currency.toUpperCase();
  if (cur === "USD") return formatUsd(bal.amount);
  return `${bal.amount.toFixed(2)} ${cur}`;
}

function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1e9) return `${(tokens / 1e9).toFixed(2)}B`;
  if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(1)}M`;
  if (tokens >= 1e3) return `${(tokens / 1e3).toFixed(1)}k`;
  return String(Math.round(tokens));
}

function formatResetCountdown(iso?: string): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const diff = ms - Date.now();
  if (diff <= 0) return "resets soon";
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `resets in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) {
    const remM = mins % 60;
    return remM > 0 ? `resets in ${hrs}h ${remM}m` : `resets in ${hrs}h`;
  }
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return remH > 0 ? `resets in ${days}d ${remH}h` : `resets in ${days}d`;
}

function hasProviderAlert(row: BifrostProviderUsageRow): boolean {
  if (row.error || row.warning || row.status === "depleted" || row.status === "error") return true;
  return row.windows.some((w) => w.usedPercent >= 80);
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "active":
    case "ok":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-500";
    case "depleted":
    case "exhausted":
    case "error":
    case "suspended":
      return "border-rose-500/40 bg-rose-500/15 text-rose-400";
    case "unsupported":
      return "border-border bg-secondary/50 text-muted-foreground";
    default:
      return "border-amber-500/30 bg-amber-500/10 text-amber-500";
  }
}

function windowBarColor(usedPercent: number): string {
  if (usedPercent >= 95) return "#f43f5e";
  if (usedPercent >= 80) return "#f59e0b";
  return "#38bdf8";
}

export function CustomBifrostUsageView() {
  const navigate = useNavigate();
  const closeSurface = useCustomWorkspaceStore((s) => s.closeSurface);
  const [data, setData] = useState<BifrostUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [spendRange, setSpendRange] = useState<SpendRange>("7d");
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [query, setQuery] = useState("");

  const load = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading((prev) => (data === null ? true : prev));
    try {
      const res = await fetchBifrostUsage(force);
      setData(res);
      setError(null);
      if (force) setToast("Refreshed Bifrost usage");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Bifrost usage");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [data]);

  useEffect(() => {
    void load(false);
    const id = window.setInterval(() => void load(false), 120_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const handleSyncCatalog = async () => {
    setSyncing(true);
    try {
      await triggerBifrostSync();
      setToast("Synced Bifrost model catalog");
      await load(true);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Catalog sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const summary = useMemo(() => {
    const providers = data?.providers ?? [];
    let totalUsd = 0;
    const seenCoralShared = new Set<string>();
    let windowCount = 0;
    let tightestLeft = 100;
    let alertCount = 0;

    for (const p of providers) {
      if (hasProviderAlert(p)) alertCount += 1;
      for (const w of p.windows) {
        windowCount += 1;
        tightestLeft = Math.min(tightestLeft, Math.max(0, 100 - w.usedPercent));
      }
      if (p.balance && (p.balance.currency.toUpperCase() === "USD" || p.balance.currency.toUpperCase() === "USDC")) {
        // Coral Sub and Coralbricks share the same Coralbricks credit wallet
        const isCoral = p.id === "coral-sub" || p.id === "coralbricks";
        if (isCoral) {
          if (!seenCoralShared.has("coral")) {
            seenCoralShared.add("coral");
            totalUsd += p.balance.amount;
          }
        } else {
          totalUsd += p.balance.amount;
        }
      }
    }

    const activeSpend = data?.gatewayTotals?.[spendRange];
    return {
      totalUsd,
      windowCount,
      tightestLeft: windowCount > 0 ? Math.round(tightestLeft) : null,
      alertCount,
      providerCount: providers.length,
      spendCost: activeSpend?.costUsd ?? 0,
      spendRequests: activeSpend?.requests ?? 0,
      spendTokens: activeSpend?.totalTokens ?? 0,
      spendCached: activeSpend?.cachedReadTokens ?? 0,
    };
  }, [data, spendRange]);

  const filteredProviders = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (data?.providers ?? []).filter((p) => {
      if (filterTab === "quotas" && p.windows.length === 0) return false;
      if (filterTab === "balances" && !p.balance) return false;
      if (filterTab === "alerts" && !hasProviderAlert(p)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.plan ?? "").toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q)
      );
    });
    // Sort: alerts first -> providers with windows -> providers with balance -> alphabetical
    return [...list].sort((a, b) => {
      const aAlert = hasProviderAlert(a) ? 0 : 1;
      const bAlert = hasProviderAlert(b) ? 0 : 1;
      if (aAlert !== bAlert) return aAlert - bAlert;
      const aRank = a.windows.length > 0 ? 0 : a.balance ? 1 : 2;
      const bRank = b.windows.length > 0 ? 0 : b.balance ? 1 : 2;
      if (aRank !== bRank) return aRank - bRank;
      return a.name.localeCompare(b.name);
    });
  }, [data, filterTab, query]);

  const cacheHitPct =
    summary.spendTokens > 0 ? Math.round((summary.spendCached / summary.spendTokens) * 100) : 0;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
            <GaugeIcon className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold">Bifrost Usage &amp; Quotas</h1>
              {data?.virtualKey?.name ? (
                <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 font-mono text-3xs text-muted-foreground">
                  VK: {data.virtualKey.name}
                </span>
              ) : null}
              {data?.stale ? (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-3xs font-medium text-amber-400">
                  Cached (stale)
                </span>
              ) : null}
            </div>
            <p className="text-2xs text-muted-foreground">
              Live upstream provider balances, subscription windows, and VK-scoped gateway spend via{" "}
              <span className="font-mono">pi-roam:9092</span>
              {data?.checkedAt ? ` · Updated ${new Date(data.checkedAt).toLocaleTimeString()}` : ""}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {toast ? (
            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-2xs text-emerald-400">
              {toast}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => void handleSyncCatalog()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
            title="Sync Bifrost models into Pi"
          >
            <SparklesIcon className={cn("size-3.5", syncing && "animate-pulse")} />
            <span>Sync Catalog</span>
          </button>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
          >
            <RefreshCwIcon className={cn("size-3.5", refreshing && "animate-spin")} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              closeSurface();
              void navigate({ to: "/usage" });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Open T3 Code stock Usage & Limits"
          >
            <span>T3 Usage</span>
            <ArrowUpRightIcon className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Main Scroll Area */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [scrollbar-width:thin]">
        {error ? (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            <div className="flex items-center gap-2">
              <AlertTriangleIcon className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void load(true)}
              className="rounded-md border border-rose-500/40 px-2.5 py-1 text-2xs font-medium hover:bg-rose-500/20"
            >
              Retry
            </button>
          </div>
        ) : null}

        {/* Summary KPI Strip */}
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-border bg-card/60 p-3.5">
            <div className="flex items-center justify-between text-2xs text-muted-foreground">
              <span>Prepaid Balances (USD / USDC)</span>
              <WalletIcon className="size-3.5 text-emerald-400" />
            </div>
            <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums">
              {loading && !data ? "—" : formatUsd(summary.totalUsd)}
            </div>
            <div className="mt-0.5 text-3xs text-muted-foreground">
              Across {summary.providerCount} authorized providers (Coral wallet deduplicated)
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card/60 p-3.5">
            <div className="flex items-center justify-between text-2xs text-muted-foreground">
              <span>Active Quota Windows</span>
              <GaugeIcon className="size-3.5 text-sky-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 font-mono text-xl font-semibold tabular-nums">
              <span>{loading && !data ? "—" : summary.windowCount}</span>
              {summary.tightestLeft !== null ? (
                <span className="text-xs font-medium text-muted-foreground">
                  min {summary.tightestLeft}% left
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 text-3xs text-muted-foreground">
              Synced to stock T3 Limits via <span className="font-mono">/api/bifrost/quota</span>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card/60 p-3.5">
            <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
              <span>Gateway Spend (VK)</span>
              <div className="inline-flex rounded-md border border-border bg-background/80 p-0.5">
                {(["24h", "7d", "30d"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSpendRange(r)}
                    className={cn(
                      "rounded px-1.5 py-0.5 font-mono text-3xs transition-colors",
                      spendRange === r
                        ? "bg-primary/15 font-semibold text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 font-mono text-xl font-semibold tabular-nums">
              <span>{loading && !data ? "—" : formatUsd(summary.spendCost)}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {summary.spendRequests.toLocaleString()} reqs
              </span>
            </div>
            <div className="mt-0.5 text-3xs text-muted-foreground">
              {formatTokens(summary.spendTokens)} tokens · {cacheHitPct}% cached read
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card/60 p-3.5">
            <div className="flex items-center justify-between text-2xs text-muted-foreground">
              <span>Provider Health</span>
              {summary.alertCount > 0 ? (
                <AlertTriangleIcon className="size-3.5 text-amber-400" />
              ) : (
                <CheckCircle2Icon className="size-3.5 text-emerald-400" />
              )}
            </div>
            <div className="mt-1.5 font-mono text-xl font-semibold tabular-nums">
              {loading && !data
                ? "—"
                : summary.alertCount === 0
                  ? "All Healthy"
                  : `${summary.alertCount} Alert${summary.alertCount === 1 ? "" : "s"}`}
            </div>
            <div className="mt-0.5 text-3xs text-muted-foreground">
              Flags depleted wallets, errors, or windows ≥80% used
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex rounded-lg border border-border bg-secondary/30 p-0.5">
            {(
              [
                ["all", `All (${data?.providers.length ?? 0})`],
                ["quotas", "Quota Windows"],
                ["balances", "Balances"],
                ["alerts", `Alerts (${summary.alertCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterTab(key)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  filterTab === key
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter providers..."
              className="w-full rounded-lg border border-border bg-background py-1.5 pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none"
            />
          </div>
        </div>

        {/* Provider Grid */}
        {loading && !data ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-40 animate-pulse rounded-xl border border-border bg-card/40 p-4"
              />
            ))}
          </div>
        ) : filteredProviders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
            No providers match this filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredProviders.map((prov) => {
              const gSpend = prov.gatewaySpend?.[spendRange] ?? null;
              return (
                <div
                  key={prov.id}
                  className={cn(
                    "flex flex-col justify-between rounded-xl border bg-card/65 p-4 transition-colors",
                    hasProviderAlert(prov) ? "border-amber-500/40" : "border-border",
                  )}
                >
                  <div>
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h2 className="truncate text-sm font-semibold">{prov.name}</h2>
                          {prov.plan ? (
                            <span className="shrink-0 rounded-md border border-border bg-secondary/60 px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                              {prov.plan}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 rounded-full border px-2 py-0.5 text-3xs font-medium capitalize",
                          statusBadgeClass(prov.status),
                        )}
                      >
                        {prov.status}
                      </span>
                    </div>

                    {/* Balance */}
                    {prov.balance ? (
                      <div className="mt-3 rounded-lg border border-border/70 bg-background/60 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-3xs text-muted-foreground">
                            <CoinsIcon className="size-3" />
                            Balance
                          </span>
                          <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                            {formatBalance(prov.balance)}
                          </span>
                        </div>
                        {prov.balance.total !== undefined || prov.balance.used !== undefined ? (
                          <div className="mt-1 flex items-center justify-between font-mono text-3xs text-muted-foreground tabular-nums">
                            {prov.balance.used !== undefined ? (
                              <span>Used {formatUsd(prov.balance.used)}</span>
                            ) : (
                              <span />
                            )}
                            {prov.balance.total !== undefined ? (
                              <span>Total {formatUsd(prov.balance.total)}</span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Quota Windows */}
                    {prov.windows.length > 0 ? (
                      <div className="mt-3 space-y-2">
                        {prov.windows.map((win) => {
                          const leftPct = Math.max(0, Math.min(100, 100 - win.usedPercent));
                          const resetLabel = formatResetCountdown(win.resetsAt);
                          return (
                            <div key={win.id} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-2xs">
                                <span className="truncate font-medium text-foreground/90">
                                  {win.label}
                                </span>
                                <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                                  <strong className="text-foreground">
                                    {Math.round(leftPct)}% left
                                  </strong>{" "}
                                  ({win.usedPercent.toFixed(win.usedPercent < 10 ? 1 : 0)}% used)
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${Math.max(0, Math.min(100, win.usedPercent))}%`,
                                    backgroundColor: windowBarColor(win.usedPercent),
                                  }}
                                />
                              </div>
                              {win.detail || resetLabel ? (
                                <div className="flex items-center justify-between gap-2 text-3xs text-muted-foreground">
                                  <span className="truncate font-mono">{win.detail ?? ""}</span>
                                  {resetLabel ? (
                                    <span className="inline-flex shrink-0 items-center gap-1">
                                      <ClockIcon className="size-2.5" />
                                      {resetLabel}
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : !prov.balance ? (
                      (() => {
                        const meta = prov.meta ?? {};
                        const monthTokens =
                          typeof meta.monthTokens === "number" ? meta.monthTokens : null;
                        const monthCached =
                          typeof meta.monthCachedTokens === "number" ? meta.monthCachedTokens : null;
                        const cachePct =
                          typeof meta.monthCacheHitPct === "number" ? meta.monthCacheHitPct : null;
                        const tier =
                          meta.rateLimitTier !== undefined ? String(meta.rateLimitTier) : null;
                        const topModels = Array.isArray(meta.topModels)
                          ? (meta.topModels as Array<{ model?: string; tokens?: number }>)
                          : [];
                        const note = typeof meta.note === "string" ? meta.note : null;

                        if (monthTokens !== null || tier !== null) {
                          return (
                            <div className="mt-3 space-y-2">
                              <div className="rounded-lg border border-border/70 bg-background/60 px-3 py-2">
                                {monthTokens !== null ? (
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-3xs text-muted-foreground">
                                      30d Account Tokens
                                    </span>
                                    <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                                      {formatTokens(monthTokens)}
                                    </span>
                                  </div>
                                ) : null}
                                {monthCached !== null || tier !== null ? (
                                  <div className="mt-1 flex items-center justify-between font-mono text-3xs text-muted-foreground tabular-nums">
                                    <span>
                                      {monthCached !== null
                                        ? `${formatTokens(monthCached)} cached${cachePct !== null ? ` (${cachePct}%)` : ""}`
                                        : ""}
                                    </span>
                                    {tier !== null ? <span>Tier {tier}</span> : null}
                                  </div>
                                ) : null}
                                {topModels.length > 0 ? (
                                  <div className="mt-1.5 border-t border-border/50 pt-1.5 font-mono text-3xs text-muted-foreground">
                                    {topModels
                                      .map((m) => `${m.model ?? "model"} (${formatTokens(m.tokens ?? 0)})`)
                                      .join(" · ")}
                                  </div>
                                ) : null}
                              </div>
                              {note ? (
                                <p className="text-3xs text-muted-foreground">{note}</p>
                              ) : null}
                            </div>
                          );
                        }

                        return (
                          <p className="mt-3 text-2xs text-muted-foreground">
                            {note ??
                              (prov.upstreamSupported
                                ? "Account telemetry available — no credit balance or percentage window reported."
                                : "No public upstream usage API — tracking via Bifrost gateway logs below.")}
                          </p>
                        );
                      })()
                    ) : null}

                    {/* Warning / Error */}
                    {prov.warning || prov.error || prov.lastError ? (
                      <div className="mt-3 flex items-start gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-3xs text-amber-300">
                        <AlertTriangleIcon className="mt-0.5 size-3 shrink-0" />
                        <span>{prov.warning || prov.error || prov.lastError}</span>
                      </div>
                    ) : null}
                  </div>

                  {/* Gateway Spend Footer */}
                  <div className="mt-3.5 flex items-center justify-between border-t border-border/60 pt-2.5 font-mono text-3xs text-muted-foreground tabular-nums">
                    <span>Gateway ({spendRange})</span>
                    {gSpend && gSpend.requests > 0 ? (
                      <span>
                        {gSpend.requests.toLocaleString()} req · {formatTokens(gSpend.totalTokens)}{" "}
                        tok · {formatUsd(gSpend.costUsd)}
                      </span>
                    ) : (
                      <span>No traffic in {spendRange}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
