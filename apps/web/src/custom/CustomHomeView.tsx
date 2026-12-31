import { useMemo } from "react";

import { cn } from "../lib/utils";
import { HomeLauncher } from "./HomeLauncher";
import { NeedsYouCard } from "./NeedsYouCard";
import { ThreadMark } from "./ThreadMark";
import { useOpenThread } from "./ThreadTable";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useCustomWorkspaceStore } from "./workspaceStore";

const MAX_WORKING_ROWS = 5;

function formatAgo(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

/**
 * Calm, launchpad-first Home for Silver Falcon.
 * Keeps the composer front and center; surfaces only actionable approvals and active threads
 * when something actually needs attention, leaving Projects/Swarms/Amp 1 click away in the sidebar.
 */
export function CustomHomeView() {
  const openChat = useOpenThread();
  const groups = useCustomWorkspaceStore((s) => s.groups);
  const { environments, allThreads, groupOfThread } = useCustomThreadsData();

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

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
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        .slice(0, MAX_WORKING_ROWS),
    [allThreads],
  );

  const hasActivity = needsYouThreads.length > 0 || movingThreads.length > 0;

  return (
    <div className="summit-surface relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background text-foreground">
      <div className="mx-auto w-full max-w-[44rem] px-5 pb-16 sm:px-6">
        <header className="pt-[clamp(3.25rem,11vh,7rem)] pb-5 text-center">
          <h1 className="summit-display text-[clamp(1.55rem,1.15rem+1.2vw,2.1rem)] font-medium tracking-[-0.025em]">
            What should we build?
          </h1>
          {hasActivity ? (
            <p className="summit-num mt-2 text-xs text-muted-foreground">
              {needsYouThreads.length > 0 ? (
                <span className="font-medium text-(--summit-wait)">
                  {needsYouThreads.length} waiting on you
                </span>
              ) : null}
              {needsYouThreads.length > 0 && movingThreads.length > 0 ? " · " : null}
              {movingThreads.length > 0 ? (
                <span className="text-(--summit-live)">{movingThreads.length} working</span>
              ) : null}
            </p>
          ) : null}
        </header>

        <HomeLauncher environments={environments} projectCards={false} taskShortcuts={false} />

        {!hasActivity ? (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3.5 text-[11.5px] text-muted-foreground/80">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-foreground">
                Alt+K
              </kbd>
              Command palette
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-foreground">
                Alt+J
              </kbd>
              Next waiting
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-foreground">
                Alt+P
              </kbd>
              Projects
            </span>
          </div>
        ) : null}

        {needsYouThreads.length > 0 ? (
          <section className="mt-8" aria-label="Needs you">
            <div className="mb-2.5 flex items-center justify-between border-b border-border pb-1.5 text-xs font-medium text-muted-foreground">
              <span className="text-(--summit-wait)">Needs attention</span>
              <span className="summit-num">{needsYouThreads.length}</span>
            </div>
            <div className={cn("grid gap-2.5", needsYouThreads.length > 1 && "sm:grid-cols-2")}>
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

        {movingThreads.length > 0 ? (
          <section className="mt-6" aria-label="Working now">
            <div className="mb-1.5 flex items-center justify-between border-b border-border pb-1.5 text-xs font-medium text-muted-foreground">
              <span>Working now</span>
              <span className="summit-num">{movingThreads.length}</span>
            </div>
            <div className="divide-y divide-border/60">
              {movingThreads.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => openChat(t)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent"
                >
                  <ThreadMark thread={t} provider={null} asNode={false} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                    {t.title}
                  </span>
                  {t.projectName ? (
                    <span className="hidden max-w-36 truncate text-xs text-muted-foreground sm:inline">
                      {t.projectName}
                    </span>
                  ) : null}
                  <span className="shrink-0 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-(--summit-live)">
                    Working
                  </span>
                  <time className="summit-num shrink-0 text-[11px] text-muted-foreground">
                    {formatAgo(t.updatedAtMs)}
                  </time>
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
