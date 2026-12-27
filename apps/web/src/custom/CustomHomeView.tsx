import { useMemo, useState } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ArchiveIcon,
  CheckIcon,
  FolderKanbanIcon,
  FolderPlusIcon,
  LayersIcon,
  SparklesIcon,
  WorkflowIcon,
} from "lucide-react";

import { useThreadActions } from "../hooks/useThreadActions";
import { cn } from "../lib/utils";
import { BulkActionConfirmModal } from "./BulkActionConfirmModal";
import {
  type BulkEligibilityResult,
  expandGroupFilterIds,
  filterBulkEligibleThreads,
} from "./filterUtils";
import { HomeLauncher } from "./HomeLauncher";
import { NeedsYouCard } from "./NeedsYouCard";
import { ThreadTable, UnderlineTabs, useOpenThread } from "./ThreadTable";
import type { CustomThreadItem, HomeWindow } from "./types";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useCustomWorkspaceStore } from "./workspaceStore";

const HOME_WINDOW_MS: Record<Exclude<HomeWindow, "all">, number> = {
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "3d": 3 * 24 * 60 * 60_000,
};

const HOME_WINDOWS: Array<{ value: HomeWindow; label: string }> = [
  { value: "6h", label: "6h" },
  { value: "24h", label: "24h" },
  { value: "3d", label: "3d" },
  { value: "all", label: "All" },
];

function getGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}

type HomeTab = "review" | "working" | "recent";
const COLLAPSED_ROWS = 7;

export function CustomHomeView() {
  const openChat = useOpenThread();
  const { settleThread, archiveThread } = useThreadActions();

  const homeWindow = useCustomWorkspaceStore((s) => s.homeWindow);
  const setHomeWindow = useCustomWorkspaceStore((s) => s.setHomeWindow);
  const groups = useCustomWorkspaceStore((s) => s.groups);
  const projectConfigs = useCustomWorkspaceStore((s) => s.projectConfigs);
  const swarms = useCustomWorkspaceStore((s) => s.swarms);
  const openSpace = useCustomWorkspaceStore((s) => s.openSpace);
  const openProjects = useCustomWorkspaceStore((s) => s.openProjects);
  const openProjectCreateModal = useCustomWorkspaceStore((s) => s.openProjectCreateModal);
  const openSwarm = useCustomWorkspaceStore((s) => s.openSwarm);
  const openSwarmLaunchModal = useCustomWorkspaceStore((s) => s.openSwarmLaunchModal);
  const openGroupContextPicker = useCustomWorkspaceStore((s) => s.openGroupContextPicker);

  const { environments, allThreads, groupOfThread, effectiveParentByKey } = useCustomThreadsData();

  const [tab, setTab] = useState<HomeTab>("review");
  const [showAllRows, setShowAllRows] = useState(false);
  const [showAllSpaces, setShowAllSpaces] = useState(false);
  const [sweepResult, setSweepResult] = useState<BulkEligibilityResult | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const activeSwarms = useMemo(() => swarms.filter((s) => !s.archived), [swarms]);

  const nowMs = Date.now();
  const windowCutoffMs = homeWindow === "all" ? 0 : nowMs - HOME_WINDOW_MS[homeWindow];

  const needsYouThreads = useMemo(
    () =>
      allThreads
        .filter((t) => t.status !== "archived" && t.hasPendingApproval)
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs),
    [allThreads],
  );

  const movingThreads = useMemo(
    () =>
      allThreads
        .filter((t) => t.status === "working" && !t.hasPendingApproval)
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs),
    [allThreads],
  );

  const reviewThreads = useMemo(
    () =>
      allThreads
        .filter(
          (t) =>
            t.status === "idle" &&
            !t.hasPendingApproval &&
            (homeWindow === "all" || t.updatedAtMs >= windowCutoffMs),
        )
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs),
    [allThreads, homeWindow, windowCutoffMs],
  );

  const recentThreads = useMemo(
    () =>
      allThreads
        .filter((t) => t.status !== "archived" && t.updatedAtMs >= windowCutoffMs)
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs),
    [allThreads, windowCutoffMs],
  );

  const staleIdleThreads = useMemo(() => {
    if (homeWindow === "all") return [];
    return allThreads.filter(
      (t) => t.status === "idle" && !t.hasPendingApproval && t.updatedAtMs < windowCutoffMs,
    );
  }, [allThreads, homeWindow, windowCutoffMs]);

  const parentsWithWorkingChild = useMemo(() => {
    const workingKeys = new Set(
      allThreads.filter((t) => t.status === "working" || t.hasPendingApproval).map((t) => t.key),
    );
    const parents = new Set<string>();
    for (const [childKey, parentKey] of effectiveParentByKey) {
      if (workingKeys.has(childKey)) parents.add(parentKey);
    }
    return parents;
  }, [allThreads, effectiveParentByKey]);

  const topLevelGroups = useMemo(() => groups.filter((g) => !g.parentGroupId), [groups]);

  const spaceStats = useMemo(() => {
    return topLevelGroups.map((group) => {
      const allowed = new Set(expandGroupFilterIds([group.id], groups));
      const members = allThreads.filter((t) => {
        if (t.status === "archived") return false;
        const gid = groupOfThread.get(t.key);
        return gid ? allowed.has(gid) : false;
      });
      const needsCount = members.filter((t) => t.hasPendingApproval).length;
      const workingCount = members.filter((t) => t.status === "working").length;
      const recentCount = members.filter(
        (t) => homeWindow === "all" || t.updatedAtMs >= windowCutoffMs,
      ).length;
      const isActive = needsCount > 0 || workingCount > 0 || recentCount > 0;
      return {
        group,
        totalCount: members.length,
        needsCount,
        workingCount,
        recentCount,
        isActive,
      };
    });
  }, [topLevelGroups, groups, allThreads, groupOfThread, homeWindow, windowCutoffMs]);

  const visibleSpaces = useMemo(() => {
    if (showAllSpaces) return spaceStats;
    const active = spaceStats.filter((s) => s.isActive);
    return active.length > 0 ? active : spaceStats.slice(0, 4);
  }, [spaceStats, showAllSpaces]);

  const quickSettle = async (thread: CustomThreadItem) => {
    if (thread.isDemo) return;
    await settleThread(
      scopeThreadRef(thread.environmentId as EnvironmentId, thread.id as ThreadId),
    );
  };

  const quickArchive = async (thread: CustomThreadItem) => {
    if (thread.isDemo) return;
    await archiveThread(
      scopeThreadRef(thread.environmentId as EnvironmentId, thread.id as ThreadId),
    );
  };

  const openStaleSweep = () => {
    const res = filterBulkEligibleThreads(staleIdleThreads, "settle", parentsWithWorkingChild);
    setSweepResult(res);
  };

  const connectedEnvs = environments.filter((e) => e.connected).length;
  const rowsByTab: Record<HomeTab, CustomThreadItem[]> = {
    review: reviewThreads,
    working: movingThreads,
    recent: recentThreads,
  };
  const rows = rowsByTab[tab];
  const visibleRows = showAllRows ? rows : rows.slice(0, COLLAPSED_ROWS);
  const emptyText: Record<HomeTab, string> = {
    review: "Nothing finished in this window. Try a longer one, or start something above.",
    working: "No agents are running.",
    recent: "No threads in this window.",
  };
  const summary = [
    needsYouThreads.length > 0 ? `${needsYouThreads.length} need you` : "Nothing is waiting on you",
    movingThreads.length > 0 ? `${movingThreads.length} working` : null,
    `${connectedEnvs} machine${connectedEnvs === 1 ? "" : "s"} online`,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="summit-surface relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background text-foreground">
      <div className="mx-auto w-full max-w-[54rem] px-4 pb-16 sm:px-8">
        <header className="pt-[clamp(3rem,7vh,5.25rem)] pb-6 text-center">
          <h1 className="summit-display text-[clamp(1.75rem,1.1rem+2vw,2.6rem)]">
            What should we build?
          </h1>
          <p className="summit-num mt-2.5 text-sm text-balance text-muted-foreground">
            {getGreeting()}. {summary}.
          </p>
        </header>

        <HomeLauncher environments={environments} projectCards={false} taskShortcuts={false} />

        {toast ? (
          <p role="status" className="mt-3 text-center text-xs font-medium text-(--summit-live)">
            {toast}
          </p>
        ) : null}

        {needsYouThreads.length > 0 ? (
          <section className="mt-8">
            <h2 className="mb-3 text-sm font-semibold">
              Needs you{" "}
              <span className="summit-num font-normal text-muted-foreground">
                {needsYouThreads.length}
              </span>
            </h2>
            <div className={cn("grid gap-3", needsYouThreads.length > 1 && "lg:grid-cols-2")}>
              {needsYouThreads.map((t) => {
                const gid = groupOfThread.get(t.key);
                const grp = gid ? groupMap.get(gid) : null;
                return (
                  <NeedsYouCard
                    key={t.key}
                    thread={t}
                    groupName={grp?.name ?? null}
                    groupColor={grp?.color ?? null}
                    onOpenChat={openChat}
                  />
                );
              })}
            </div>
          </section>
        ) : null}

        <section className="mt-8" aria-label="Threads">
          <UnderlineTabs
            label="Show threads"
            value={tab}
            options={[
              { value: "review", label: "Ready for review", count: reviewThreads.length },
              { value: "working", label: "Working", count: movingThreads.length },
              { value: "recent", label: "All recent", count: recentThreads.length },
            ]}
            onChange={(next) => {
              setTab(next);
              setShowAllRows(false);
            }}
          >
            <div
              role="group"
              aria-label="Time window"
              className="hidden shrink-0 items-center gap-0.5 self-center text-xs sm:flex"
            >
              {HOME_WINDOWS.map((w) => (
                <button
                  key={w.value}
                  type="button"
                  aria-pressed={homeWindow === w.value}
                  onClick={() => setHomeWindow(w.value)}
                  className={cn(
                    "summit-num rounded-md px-2 py-1 transition-colors",
                    homeWindow === w.value
                      ? "bg-(--summit-soft) font-semibold text-(--summit-accent)"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </UnderlineTabs>

          <div role="group" aria-label="Time window" className="flex gap-1 pt-2 text-xs sm:hidden">
            {HOME_WINDOWS.map((w) => (
              <button
                key={w.value}
                type="button"
                aria-pressed={homeWindow === w.value}
                onClick={() => setHomeWindow(w.value)}
                className={cn(
                  "summit-num h-9 flex-1 rounded-lg",
                  homeWindow === w.value
                    ? "bg-(--summit-soft) font-semibold text-(--summit-accent)"
                    : "text-muted-foreground",
                )}
              >
                {w.label}
              </button>
            ))}
          </div>

          {rows.length === 0 ? (
            <p className="px-2 py-5 text-sm text-muted-foreground">{emptyText[tab]}</p>
          ) : (
            <ThreadTable
              threads={visibleRows}
              showMachine={environments.length > 1}
              onOpen={openChat}
              renderActions={(t) =>
                t.status !== "idle" ? null : (
                  <>
                    <button
                      type="button"
                      onClick={() => void quickSettle(t)}
                      aria-label={`Settle ${t.title}`}
                      title="Settle: done, keep it out of the way"
                      className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-(--summit-soft) hover:text-(--summit-accent) max-sm:size-10"
                    >
                      <CheckIcon className="size-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void quickArchive(t)}
                      aria-label={`Archive ${t.title}`}
                      title="Archive"
                      className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-sm:size-10"
                    >
                      <ArchiveIcon className="size-4" />
                    </button>
                  </>
                )
              }
            />
          )}
          {rows.length > COLLAPSED_ROWS ? (
            <button
              type="button"
              onClick={() => setShowAllRows((v) => !v)}
              className="mt-1 rounded-md px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-(--summit-accent)"
            >
              {showAllRows ? "Show fewer" : `Show ${rows.length - COLLAPSED_ROWS} more`}
            </button>
          ) : null}
        </section>

        {/* Projects & Swarms quick access */}
        <section className="mt-8">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Projects</h2>
            <div className="flex items-center gap-3 text-xs font-medium text-muted-foreground">
              <button
                type="button"
                onClick={() => openProjects(null)}
                className="transition-colors hover:text-(--summit-accent)"
              >
                Open hub
              </button>
              <button
                type="button"
                onClick={() => openProjectCreateModal()}
                className="inline-flex items-center gap-1.5 text-(--summit-accent) transition-colors hover:opacity-85"
              >
                <FolderPlusIcon className="size-3.5" />
                New project
              </button>
            </div>
          </div>

          {projectConfigs.length === 0 ? (
            <button
              type="button"
              onClick={() => openProjectCreateModal()}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-card/50 px-4 py-3 text-left transition-colors hover:border-(--summit-accent)/55"
            >
              <span className="flex items-center gap-2.5 text-sm">
                <FolderKanbanIcon className="size-4 text-emerald-500" />
                <span>
                  <strong className="font-semibold">Create your first Project Workspace</strong>
                  <span className="block text-xs text-muted-foreground">
                    Clone repos into ~/Project Workspace and launch threads on Silver Falcon or
                    InstaBox Ambassador.
                  </span>
                </span>
              </span>
              <span className="shrink-0 rounded-lg bg-(--summit-soft) px-2.5 py-1 text-xs font-semibold text-(--summit-accent)">
                + New
              </span>
            </button>
          ) : (
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3">
              {projectConfigs.slice(0, 6).map((proj) => (
                <button
                  key={proj.slug}
                  type="button"
                  onClick={() => openProjects(proj.slug)}
                  className="flex flex-col justify-between rounded-[13px] border border-border bg-card px-3.5 py-3 text-left transition-[border-color,box-shadow] hover:border-(--summit-accent)/55 hover:shadow-[0_4px_16px_rgb(15_47_119/8%)]"
                >
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <span
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ backgroundColor: proj.color }}
                    />
                    <span className="truncate">{proj.name}</span>
                  </span>
                  <span className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">
                      {proj.repos.length} repo{proj.repos.length === 1 ? "" : "s"}
                    </span>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium">
                      {proj.defaultTarget === "instabox" ? "InstaBox" : "Silver Falcon"}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {activeSwarms.length > 0 ? (
          <section className="mt-8">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">Swarm Spaces</h2>
              <button
                type="button"
                onClick={() => openSwarmLaunchModal()}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-500 transition-colors hover:opacity-85"
              >
                <WorkflowIcon className="size-3.5" />
                New swarm
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3">
              {activeSwarms.slice(0, 6).map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => openSwarm(room.id)}
                  className="rounded-[13px] border border-border bg-card px-3.5 py-3 text-left transition-[border-color,box-shadow] hover:border-sky-500/55"
                >
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <WorkflowIcon className="size-3.5 shrink-0 text-sky-500" />
                    <span className="truncate">{room.title}</span>
                  </span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">
                    {room.projectName} · {room.workerLanes.filter((l) => l.enabled).length} profiles
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {spaceStats.length > 0 ? (
          <section className="mt-8">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">Group Spaces</h2>
              <div className="flex items-center gap-3 text-xs font-medium text-muted-foreground">
                {spaceStats.length > visibleSpaces.length || showAllSpaces ? (
                  <button
                    type="button"
                    onClick={() => setShowAllSpaces((v) => !v)}
                    className="transition-colors hover:text-(--summit-accent)"
                  >
                    {showAllSpaces ? "Active only" : `All ${spaceStats.length}`}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => openGroupContextPicker(null)}
                  title="Attach a group's threads to the composer (Alt+G)"
                  className="inline-flex items-center gap-1.5 transition-colors hover:text-(--summit-accent)"
                >
                  <LayersIcon className="size-3.5" />
                  Attach group
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3">
              {visibleSpaces.map((s) => (
                <button
                  key={s.group.id}
                  type="button"
                  onClick={() => openSpace(s.group.id)}
                  className="rounded-[13px] border border-border bg-card px-3.5 py-3 text-left transition-[border-color,box-shadow] hover:border-(--summit-accent)/55 hover:shadow-[0_4px_16px_rgb(15_47_119/8%)]"
                >
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <span
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ backgroundColor: s.group.color }}
                    />
                    <span className="truncate">{s.group.name}</span>
                  </span>
                  <span className="summit-num mt-1 block text-xs text-muted-foreground">
                    {s.needsCount > 0 ? (
                      <span className="font-medium text-(--summit-wait)">
                        {s.needsCount} need you,{" "}
                      </span>
                    ) : null}
                    {s.workingCount > 0
                      ? `${s.workingCount} working`
                      : `${s.totalCount} thread${s.totalCount === 1 ? "" : "s"}`}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {staleIdleThreads.length > 0 ? (
          <div className="summit-num mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted px-4 py-3 text-[0.8125rem]">
            <span className="flex items-center gap-2.5 text-muted-foreground">
              <SparklesIcon className="size-4 shrink-0" />
              <span>
                <strong className="font-semibold text-foreground">{staleIdleThreads.length}</strong>{" "}
                idle {staleIdleThreads.length === 1 ? "thread" : "threads"} older than {homeWindow}.
                Pinned and working threads are left alone.
              </span>
            </span>
            <button
              type="button"
              onClick={openStaleSweep}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium transition-colors hover:border-(--summit-accent)/55 hover:text-(--summit-accent)"
            >
              Review and settle
            </button>
          </div>
        ) : null}
      </div>

      <BulkActionConfirmModal
        action={sweepResult ? "settle" : null}
        result={sweepResult}
        onClose={() => setSweepResult(null)}
        onComplete={(completed) => {
          setToast(completed);
          setTimeout(() => setToast(null), 3000);
        }}
      />
    </div>
  );
}
