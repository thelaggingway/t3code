import { useMemo } from "react";
import {
  FolderKanbanIcon,
  HomeIcon,
  type LucideIcon,
  WorkflowIcon,
} from "lucide-react";

import { cn } from "../lib/utils";
import type { CustomSurface, CustomThreadItem } from "./types";
import { useCustomWorkspaceStore } from "./workspaceStore";

export type CustomViewKind = Exclude<CustomSurface["kind"], "chat" | "space">;

export interface CustomViewDefinition {
  readonly kind: CustomViewKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly shortcut: string;
  readonly Icon: LucideIcon;
  readonly iconClass: string;
}

/** Lean Silver Falcon workspace surfaces: Home, Projects Hub, and Swarm Spaces. */
export const CUSTOM_VIEWS: readonly CustomViewDefinition[] = [
  {
    kind: "home",
    label: "Home",
    shortLabel: "Home",
    description: "Start work, clear approvals, review",
    shortcut: "Alt+H",
    Icon: HomeIcon,
    iconClass: "text-muted-foreground",
  },
  {
    kind: "projects",
    label: "Projects",
    shortLabel: "Projects",
    description: "Multi-repo workspaces across Silver Falcon & InstaBox",
    shortcut: "Alt+P",
    Icon: FolderKanbanIcon,
    iconClass: "text-emerald-500",
  },
  {
    kind: "swarm",
    label: "Swarm Spaces",
    shortLabel: "Swarms",
    description: "One Lead conversation with parallel workers",
    shortcut: "Alt+S",
    Icon: WorkflowIcon,
    iconClass: "text-sky-500",
  },
];

export const PRIMARY_VIEW_KINDS: ReadonlySet<CustomViewKind> = new Set([
  "home",
  "projects",
  "swarm",
]);

export interface CustomViewSignal {
  readonly tone: "wait" | "live";
  readonly count: number | null;
  readonly title: string;
}

export function toggleCustomView(kind: CustomViewKind): void {
  const store = useCustomWorkspaceStore.getState();
  if (store.activeSurface.kind === kind) {
    store.closeSurface();
    return;
  }
  const open: Record<CustomViewKind, () => void> = {
    home: store.openHome,
    projects: () => store.openProjects(),
    swarm: () => store.openSwarm(),
  };
  open[kind]();
}

export function useCustomViewSignals(
  threads: readonly CustomThreadItem[],
): Partial<Record<CustomViewKind, CustomViewSignal>> {
  const swarms = useCustomWorkspaceStore((s) => s.swarms);
  const projectConfigs = useCustomWorkspaceStore((s) => s.projectConfigs);
  return useMemo(() => {
    const signals: Partial<Record<CustomViewKind, CustomViewSignal>> = {};

    const waiting = threads.filter((t) => t.status !== "archived" && t.hasPendingApproval).length;
    if (waiting > 0) {
      signals.home = { tone: "wait", count: waiting, title: `${waiting} waiting on you` };
    }

    if (projectConfigs.length > 0) {
      signals.projects = {
        tone: "live",
        count: projectConfigs.length,
        title: `${projectConfigs.length} project workspace${projectConfigs.length === 1 ? "" : "s"}`,
      };
    }

    const orchestrators = new Set(
      swarms.filter((s) => !s.archived).map((s) => s.orchestratorThreadKey),
    );
    const isWorker = (t: CustomThreadItem) =>
      t.nativeParentKey !== null && orchestrators.has(t.nativeParentKey);
    const workers = threads.filter((t) => t.status === "working" && isWorker(t)).length;
    if (threads.some((t) => t.hasPendingApproval && (orchestrators.has(t.key) || isWorker(t)))) {
      signals.swarm = { tone: "wait", count: null, title: "Swarm waiting for approval" };
    } else if (workers > 0) {
      signals.swarm = { tone: "live", count: workers, title: `${workers} swarm workers running` };
    }

    return signals;
  }, [threads, swarms, projectConfigs]);
}

export function ViewSignalBadge({
  signal,
  className,
}: {
  signal: CustomViewSignal | undefined;
  className?: string;
}) {
  if (!signal) return null;
  if (signal.count === null) {
    return (
      <span
        title={signal.title}
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          signal.tone === "wait" ? "bg-amber-500" : "bg-(--summit-live)",
          className,
        )}
      />
    );
  }
  return (
    <span
      title={signal.title}
      className={cn(
        "summit-num min-w-4.5 shrink-0 rounded-md px-1 text-center text-3xs font-semibold leading-4",
        signal.tone === "wait"
          ? "bg-amber-500/18 text-(--summit-wait)"
          : "bg-(--summit-soft) text-(--summit-accent)",
        className,
      )}
    >
      {signal.count}
    </span>
  );
}
