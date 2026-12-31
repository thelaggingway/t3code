import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useRouter } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  ArchiveIcon,
  ChartNoAxesColumnIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleDotIcon,
  FolderPlusIcon,
  GitPullRequestIcon,
  LayersIcon,
  type LucideIcon,
  Maximize2Icon,
  MessageSquareIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
  WorkflowIcon,
} from "lucide-react";

import { cn } from "../lib/utils";
import {
  CUSTOM_VIEWS,
  type CustomViewSignal,
  toggleCustomView,
  useCustomViewSignals,
  ViewSignalBadge,
} from "./customViews";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useStartNewThread } from "./useStartNewThread";
import { useCustomWorkspaceStore } from "./workspaceStore";

interface PaletteItem {
  readonly id: string;
  readonly label: string;
  readonly note?: string;
  readonly keywords?: string;
  readonly shortcut?: string;
  readonly Icon?: LucideIcon;
  readonly iconClass?: string;
  readonly color?: string;
  readonly signal?: CustomViewSignal | undefined;
  readonly active?: boolean;
  readonly indented?: boolean;
  readonly expanded?: boolean;
  readonly kind?: "action" | "toggle";
  readonly onSelect: () => void;
}

interface PaletteGroup {
  readonly title: string;
  readonly items: readonly PaletteItem[];
}

const PAGES = [
  { to: "/pull-requests", label: "Pull requests", Icon: GitPullRequestIcon, keywords: "PR review" },
  { to: "/issues", label: "Issues", Icon: CircleDotIcon, keywords: "bugs tickets linear" },
  { to: "/workflows", label: "Workflows", Icon: WorkflowIcon, keywords: "actions CI checks" },
  {
    to: "/usage",
    label: "Usage",
    Icon: ChartNoAxesColumnIcon,
    keywords: "quota limits tokens cost",
  },
  { to: "/settings/archived", label: "Archived threads", Icon: ArchiveIcon, keywords: "history" },
] as const;

const SETTINGS = [
  { to: "/settings/general", label: "General", keywords: "preferences" },
  { to: "/settings/appearance", label: "Appearance", keywords: "theme font color dark light" },
  { to: "/settings/providers", label: "Providers", keywords: "models agents accounts" },
  { to: "/settings/chat", label: "Chat", keywords: "composer messages" },
  { to: "/settings/keybindings", label: "Keybindings", keywords: "keyboard shortcuts hotkeys" },
  { to: "/settings/projects", label: "Projects", keywords: "repositories folders" },
  { to: "/settings/threads", label: "Threads", keywords: "settle snooze" },
  { to: "/settings/connections", label: "Environments", keywords: "machines servers remote" },
  { to: "/settings/source-control", label: "Source control", keywords: "git github" },
  { to: "/settings/worktrees", label: "Worktrees", keywords: "checkout branch" },
  { to: "/settings/scheduled-tasks", label: "Scheduled tasks", keywords: "cron automation" },
  { to: "/settings/diffs", label: "Diffs", keywords: "changes review" },
  { to: "/settings/browser", label: "Browser", keywords: "preview" },
  { to: "/settings/voice", label: "Voice", keywords: "dictation microphone" },
  { to: "/settings/about", label: "About", keywords: "version updates" },
] as const;

const USAGE_KEY = "t3:palette-usage:v1";

function readUsage(): Record<string, { count: number; last: number }> {
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, { count?: number; last?: number }>;
    const out: Record<string, { count: number; last: number }> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.count === "number" && typeof v.last === "number") {
        out[k] = { count: v.count, last: v.last };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function recordUsage(id: string): void {
  try {
    const map = readUsage();
    const prev = map[id];
    map[id] = { count: (prev?.count ?? 0) + 1, last: Date.now() };
    localStorage.setItem(USAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

function usageScore(map: Record<string, { count: number; last: number }>, id: string): number {
  const entry = map[id];
  if (!entry) return 0;
  const ageDays = Math.max(0, (Date.now() - entry.last) / 86_400_000);
  return entry.count * 10 + Math.max(0, 14 - ageDays);
}

/**
 * Centered single-column Command Palette modal (Linear / Raycast style).
 * Empty query stays calm (Quick actions + Top 3 Workspace views + Top 3 Settings + inline accordions);
 * typing flattens and searches across every view, project, group space, dev page, and setting.
 */
export function SummitViewsDirectory({
  anchor: _anchor,
  onClose,
}: {
  anchor?: HTMLElement | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const activeSurface = useCustomWorkspaceStore((s) => s.activeSurface);
  const groups = useCustomWorkspaceStore((s) => s.groups);
  const projectConfigs = useCustomWorkspaceStore((s) => s.projectConfigs);
  const store = useCustomWorkspaceStore.getState;
  const startNewThread = useStartNewThread();
  const { allThreads } = useCustomThreadsData();
  const signals = useCustomViewSignals(allThreads);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [expandViews, setExpandViews] = useState(false);
  const [expandSettings, setExpandSettings] = useState(false);
  const usage = useMemo(() => readUsage(), []);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inChat = activeSurface.kind === "chat";

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const waitingThread = useMemo(
    () =>
      allThreads
        .filter((t) => t.status !== "archived" && t.hasPendingApproval)
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0],
    [allThreads],
  );

  const goTo = (to: (typeof PAGES)[number]["to"] | (typeof SETTINGS)[number]["to"]) => () => {
    store().closeSurface();
    void router.navigate({ to });
  };

  const runItem = (item: PaletteItem) => {
    if (item.kind === "toggle") {
      item.onSelect();
      return;
    }
    recordUsage(item.id);
    onClose();
    item.onSelect();
  };

  const quickActions = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    if (waitingThread) {
      list.push({
        id: "action:waiting",
        label: `Jump to waiting: ${waitingThread.title}`,
        keywords: "approval attention next waiting",
        shortcut: "Alt+J",
        Icon: AlertCircleIcon,
        iconClass: "text-amber-500",
        onSelect: () => {
          if (waitingThread.isDemo) {
            store().setSelectedDemoThreadKey(waitingThread.key);
            store().openHome();
          } else {
            store().closeSurface();
            void router.navigate({
              to: "/$environmentId/$threadId",
              params: {
                environmentId: waitingThread.environmentId,
                threadId: waitingThread.id,
              },
            });
          }
        },
      });
    }
    if (!inChat) {
      list.push({
        id: "action:back-to-chat",
        label: "Back to active thread",
        keywords: "chat thread conversation close",
        shortcut: "Esc",
        Icon: MessageSquareIcon,
        onSelect: () => store().closeSurface(),
      });
    }
    list.push(
      {
        id: "action:new-thread",
        label: "New thread",
        keywords: "start create chat",
        Icon: SquarePenIcon,
        onSelect: () => startNewThread(),
      },
      {
        id: "action:zen",
        label: "Zen mode",
        note: "Only the conversation",
        keywords: "focus fullscreen clean",
        shortcut: "Alt+Z",
        Icon: Maximize2Icon,
        onSelect: () => store().setZenMode(true),
      },
    );
    return list;
  }, [waitingThread, inChat, router, startNewThread, store]);

  const extraActions = useMemo<PaletteItem[]>(
    () => [
      {
        id: "action:new-project",
        label: "New project workspace",
        keywords: "workspace clone repo github instabox",
        Icon: FolderPlusIcon,
        iconClass: "text-emerald-500",
        onSelect: () => store().openProjectCreateModal(),
      },
      {
        id: "action:new-swarm",
        label: "New swarm space",
        keywords: "new agents workers parallel",
        Icon: WorkflowIcon,
        iconClass: "text-sky-500",
        onSelect: () => store().openSwarmLaunchModal(),
      },
      {
        id: "action:group-context",
        label: "Attach group context",
        keywords: "context threads group",
        shortcut: "Alt+G",
        Icon: LayersIcon,
        onSelect: () =>
          store().openGroupContextPicker(
            activeSurface.kind === "space" ? activeSurface.groupId : null,
          ),
      },
    ],
    [activeSurface, store],
  );

  const viewItems = useMemo<PaletteItem[]>(
    () =>
      CUSTOM_VIEWS.map((view) => ({
        id: `view:${view.kind}`,
        label: view.label,
        note: view.description,
        shortcut: view.shortcut,
        Icon: view.Icon,
        iconClass: view.iconClass,
        signal: signals[view.kind],
        active: activeSurface.kind === view.kind,
        onSelect: () => toggleCustomView(view.kind),
      })),
    [signals, activeSurface.kind],
  );

  const pageItems = useMemo<PaletteItem[]>(
    () =>
      PAGES.map((page) => ({
        id: `page:${page.to}`,
        label: page.label,
        keywords: page.keywords,
        Icon: page.Icon,
        active: inChat && pathname === page.to,
        onSelect: goTo(page.to),
      })),
    [inChat, pathname],
  );

  const projectItems = useMemo<PaletteItem[]>(
    () =>
      projectConfigs.map((project) => ({
        id: `project:${project.slug}`,
        label: project.name,
        note: "Project",
        keywords: `project ${project.slug} ${project.repos.map((r) => r.repo).join(" ")}`,
        color: project.color,
        active: activeSurface.kind === "projects" && activeSurface.projectSlug === project.slug,
        onSelect: () => store().openProjects(project.slug),
      })),
    [projectConfigs, activeSurface, store],
  );

  const spaceItems = useMemo<PaletteItem[]>(
    () =>
      groups.map((group) => ({
        id: `space:${group.id}`,
        label: group.name,
        note: "Group space",
        keywords: "group space scratchpad",
        color: group.color,
        active: activeSurface.kind === "space" && activeSurface.groupId === group.id,
        onSelect: () => store().openSpace(group.id),
      })),
    [groups, activeSurface, store],
  );

  const settingItems = useMemo<PaletteItem[]>(
    () =>
      SETTINGS.map((page) => ({
        id: `setting:${page.to}`,
        label: page.label,
        keywords: `settings ${page.keywords}`,
        Icon: SettingsIcon,
        active: inChat && pathname === page.to,
        onSelect: goTo(page.to),
      })),
    [inChat, pathname],
  );

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = terms.length > 0;

  const paletteGroups = useMemo<PaletteGroup[]>(() => {
    const matches = (item: PaletteItem, section: string) => {
      const hay =
        `${section} ${item.label} ${item.note ?? ""} ${item.keywords ?? ""} ${item.shortcut ?? ""}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    };

    if (searching) {
      const result: PaletteGroup[] = [];
      const add = (title: string, items: readonly PaletteItem[]) => {
        const hit = items.filter((item) => matches(item, title));
        if (hit.length > 0) result.push({ title, items: hit });
      };
      add("Quick actions", [...quickActions, ...extraActions]);
      add("Workspace", [...viewItems, ...pageItems]);
      add("Projects", projectItems);
      add("Group spaces", spaceItems);
      add("Settings", settingItems);
      return result;
    }

    // Empty-query default: clean, focused, zero cognitive overload.
    const rankedViews = [...viewItems].sort((a, b) => {
      const diff = usageScore(usage, b.id) - usageScore(usage, a.id);
      return diff !== 0 ? diff : 0;
    });
    const topViews = rankedViews.filter((v) => !v.active).slice(0, 3);
    const topViewIds = new Set(topViews.map((v) => v.id));
    const moreViews: PaletteItem[] = [
      ...rankedViews.filter((v) => !topViewIds.has(v.id)),
      ...pageItems,
      ...extraActions,
      ...projectItems,
      ...spaceItems,
    ].map((item) => ({ ...item, indented: true }));

    const rankedSettings = [...settingItems].sort(
      (a, b) => usageScore(usage, b.id) - usageScore(usage, a.id),
    );
    const topSettings = rankedSettings.slice(0, 3);
    const topSettingIds = new Set(topSettings.map((s) => s.id));
    const moreSettings = rankedSettings
      .filter((s) => !topSettingIds.has(s.id))
      .map((item) => ({ ...item, indented: true }));

    const workspaceList: PaletteItem[] = [...topViews];
    if (moreViews.length > 0) {
      workspaceList.push({
        id: "toggle:views",
        label: `All views & pages (${moreViews.length})`,
        Icon: ChevronRightIcon,
        kind: "toggle",
        expanded: expandViews,
        onSelect: () => setExpandViews((v) => !v),
      });
      if (expandViews) workspaceList.push(...moreViews);
    }

    const settingsList: PaletteItem[] = [...topSettings];
    if (moreSettings.length > 0) {
      settingsList.push({
        id: "toggle:settings",
        label: `All settings (${settingItems.length})`,
        Icon: ChevronRightIcon,
        kind: "toggle",
        expanded: expandSettings,
        onSelect: () => setExpandSettings((v) => !v),
      });
      if (expandSettings) settingsList.push(...moreSettings);
    }

    return [
      { title: "Quick actions", items: quickActions.slice(0, 3) },
      { title: "Workspace", items: workspaceList },
      { title: "Settings", items: settingsList },
    ];
  }, [
    searching,
    terms,
    quickActions,
    extraActions,
    viewItems,
    pageItems,
    projectItems,
    spaceItems,
    settingItems,
    usage,
    expandViews,
    expandSettings,
  ]);

  const flatItems = useMemo(
    () => paletteGroups.flatMap((g) => g.items),
    [paletteGroups],
  );

  const safeActive = flatItems.length === 0 ? -1 : Math.min(activeIndex, flatItems.length - 1);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (safeActive < 0) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-palette-idx="${safeActive}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [safeActive]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query) setQuery("");
      else onClose();
      return;
    }
    if (flatItems.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => (i + 1) % flatItems.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => (i - 1 + flatItems.length) % flatItems.length);
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const target = flatItems[safeActive];
      if (target) runItem(target);
      return;
    }
    if (event.key === "ArrowRight" && !searching) {
      const target = flatItems[safeActive];
      if (target?.kind === "toggle" && !target.expanded) {
        event.preventDefault();
        target.onSelect();
      }
      return;
    }
    if ((event.key === "ArrowLeft" || (event.key === "Backspace" && !query)) && !searching) {
      const target = flatItems[safeActive];
      if (target?.kind === "toggle" && target.expanded) {
        event.preventDefault();
        target.onSelect();
      }
    }
  };

  let runningIdx = 0;

  return createPortal(
    <div
      className="summit-shell fixed inset-0 z-[200] flex items-start justify-center px-4 pt-[min(14dvh,112px)]"
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        aria-label="Close command palette"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-black/28 backdrop-blur-[2px] dark:bg-black/58"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-t3-command-palette=""
        className="relative z-1 flex max-h-[min(68dvh,560px)] w-full max-w-[520px] flex-col overflow-hidden rounded-[14px] border border-border bg-popover text-popover-foreground shadow-[0_18px_56px_rgb(0_0_0/18%)] dark:shadow-[0_18px_56px_rgb(0_0_0/60%)]"
      >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-3.5 text-muted-foreground">
          <SearchIcon className="size-4 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Jump to view, project, setting, or action…"
            aria-label="Jump to view, project, setting, or action"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
          {flatItems.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              Nothing matches “{query.trim()}”.
            </p>
          ) : (
            paletteGroups.map((group) => (
              <div key={group.title} className="not-first:mt-1.5">
                <div className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">
                  {group.title}
                </div>
                {group.items.map((item) => {
                  const idx = runningIdx++;
                  const isHighlighted = idx === safeActive;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-palette-idx={idx}
                      data-palette-active={isHighlighted || undefined}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => runItem(item)}
                      className={cn(
                        "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium transition-colors",
                        item.indented && "pl-7",
                        isHighlighted ? "bg-(--summit-soft) text-foreground" : "text-foreground/90",
                      )}
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                        {item.color ? (
                          <span
                            className="size-2.5 rounded-[3px]"
                            style={{ backgroundColor: item.color }}
                          />
                        ) : item.Icon ? (
                          <item.Icon
                            className={cn(
                              "size-3.75 transition-transform",
                              item.expanded && "rotate-90",
                              item.active ? "text-(--summit-accent)" : item.iconClass,
                            )}
                          />
                        ) : null}
                      </span>
                      <span className="max-w-[65%] truncate">{item.label}</span>
                      {item.signal ? <ViewSignalBadge signal={item.signal} /> : null}
                      {item.note && isHighlighted ? (
                        <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">
                          {item.note}
                        </span>
                      ) : null}
                      {item.active ? (
                        <CheckIcon className="ml-auto size-3.5 shrink-0 text-(--summit-accent)" />
                      ) : item.shortcut ? (
                        <kbd className="ml-auto shrink-0 rounded border border-border bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {item.shortcut}
                        </kbd>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3.5 border-t border-border bg-sidebar px-3.5 py-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
              ↑↓
            </kbd>{" "}
            navigate
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
              ↵
            </kbd>{" "}
            open
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
              →
            </kbd>{" "}
            expand
          </span>
          <span className="ml-auto inline-flex items-center gap-1">
            <kbd className="rounded border border-border bg-card px-1 font-mono text-[10px] text-foreground">
              Esc
            </kbd>{" "}
            close
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
