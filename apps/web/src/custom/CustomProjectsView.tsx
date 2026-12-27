import { useCallback, useEffect, useMemo, useState } from "react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  BookOpenIcon,
  CloudIcon,
  ExternalLinkIcon,
  FolderKanbanIcon,
  FolderPlusIcon,
  GitBranchIcon,
  Loader2Icon,
  MonitorIcon,
  PlusIcon,
  RefreshCwIcon,
  SaveIcon,
  SendIcon,
  ServerIcon,
  SparklesIcon,
  Trash2Icon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";

import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { cn } from "../lib/utils";
import { useProjects } from "../state/entities";
import {
  addRepoToProject,
  appendProjectMemoryNote,
  buildProjectStarterPreamble,
  fetchAllProjectRepos,
  fetchProjectReposStatus,
  fetchSentinelStatus,
  readProjectMemory,
  registerSentinelProject,
  slugifyProjectName,
  triggerBifrostSync,
  writeProjectMemory,
  type RepoGitStatus,
  type SentinelStatusSummary,
} from "./projectsApi";
import { PROJECT_COLORS, PROJECT_ICONS, ProjectIconGlyph, VM_SIZES } from "./ProjectCreateModal";
import { ThreadTable, useOpenThread } from "./ThreadTable";
import type {
  InstaBoxVmSize,
  ProjectExecutionTarget,
  ProjectHubTab,
  ProjectWorkspaceConfig,
} from "./types";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useCustomWorkspaceStore } from "./workspaceStore";

type ProjectTab = ProjectHubTab;

export function CustomProjectsView({
  projectSlug,
  initialTab,
}: {
  projectSlug: string | null;
  initialTab?: ProjectTab | undefined;
}) {
  const projectConfigs = useCustomWorkspaceStore((s) => s.projectConfigs);
  const openProjects = useCustomWorkspaceStore((s) => s.openProjects);
  const openProjectCreateModal = useCustomWorkspaceStore((s) => s.openProjectCreateModal);
  const upsertProjectConfig = useCustomWorkspaceStore((s) => s.upsertProjectConfig);
  const deleteProjectConfig = useCustomWorkspaceStore((s) => s.deleteProjectConfig);
  const openSwarm = useCustomWorkspaceStore((s) => s.openSwarm);
  const openSwarmLaunchModal = useCustomWorkspaceStore((s) => s.openSwarmLaunchModal);
  const swarms = useCustomWorkspaceStore((s) => s.swarms);
  const favoritePresets = useCustomWorkspaceStore((s) => s.favoritePresets);
  const closeSurface = useCustomWorkspaceStore((s) => s.closeSurface);

  const { environments, allThreads } = useCustomThreadsData();
  const nativeProjects = useProjects();
  const { handleNewThread } = useHandleNewThread();
  const openChat = useOpenThread();

  const activeProject = useMemo(
    () => (projectSlug ? projectConfigs.find((p) => p.slug === projectSlug) ?? null : null),
    [projectConfigs, projectSlug],
  );

  const [tab, setTab] = useState<ProjectTab>(initialTab ?? "threads");
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  // Thread launcher state
  const [prompt, setPrompt] = useState("");
  const [runTarget, setRunTarget] = useState<ProjectExecutionTarget>("host");
  const [vmSize, setVmSize] = useState<InstaBoxVmSize>("2cpu-4gb");
  const [attachContext, setAttachContext] = useState(true);

  // Memory tab state
  const [memoryContent, setMemoryContent] = useState("");
  const [memoryLoaded, setMemoryLoaded] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [quickNote, setQuickNote] = useState("");
  const [newKnowledgeRef, setNewKnowledgeRef] = useState("");

  // Environment tab state
  const [repoStatuses, setRepoStatuses] = useState<RepoGitStatus[]>([]);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [fetchingAll, setFetchingAll] = useState(false);
  const [addingRepoInput, setAddingRepoInput] = useState("");
  const [addingRepoBranch, setAddingRepoBranch] = useState("");
  const [addingRepoBusy, setAddingRepoBusy] = useState(false);
  const [sentinelStatus, setSentinelStatus] = useState<SentinelStatusSummary | null>(null);
  const [syncingSentinel, setSyncingSentinel] = useState(false);
  const [syncingBifrost, setSyncingBifrost] = useState(false);

  // General tab local draft
  const [editName, setEditName] = useState("");
  const [editIcon, setEditIcon] = useState("folder");
  const [editColor, setEditColor] = useState("#059669");
  const [editInstructions, setEditInstructions] = useState("");
  const [editGoal, setEditGoal] = useState("");
  const [editDefaultTarget, setEditDefaultTarget] = useState<ProjectExecutionTarget>("host");
  const [editDefaultVmSize, setEditDefaultVmSize] = useState<InstaBoxVmSize>("2cpu-4gb");
  const [editLeadAlias, setEditLeadAlias] = useState("");
  const [editWorkerAlias, setEditWorkerAlias] = useState("");

  useEffect(() => {
    if (!activeProject) return;
    setTab(initialTab ?? "threads");
    setRunTarget(activeProject.defaultTarget);
    setVmSize(activeProject.defaultVmSize);
    setEditName(activeProject.name);
    setEditIcon(activeProject.icon);
    setEditColor(activeProject.color);
    setEditInstructions(activeProject.instructions);
    setEditGoal(activeProject.goal);
    setEditDefaultTarget(activeProject.defaultTarget);
    setEditDefaultVmSize(activeProject.defaultVmSize);
    setEditLeadAlias(activeProject.defaultLeadAlias ?? "");
    setEditWorkerAlias(activeProject.defaultWorkerAlias ?? "");
    setMemoryLoaded(false);
    setMemoryContent("");
  }, [activeProject?.slug]);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const loadMemory = useCallback(async (rootPath: string) => {
    try {
      const content = await readProjectMemory(rootPath);
      setMemoryContent(content);
      setMemoryLoaded(true);
    } catch {
      setMemoryLoaded(true);
    }
  }, []);

  const refreshEnvironment = useCallback(async (rootPath: string) => {
    setLoadingStatus(true);
    try {
      const [statuses, sentinel] = await Promise.all([
        fetchProjectReposStatus(rootPath).catch(() => []),
        fetchSentinelStatus(),
      ]);
      setRepoStatuses(statuses);
      setSentinelStatus(sentinel);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!activeProject) return;
    if (tab === "memory" && !memoryLoaded) {
      void loadMemory(activeProject.rootPath);
    }
    if (tab === "environment") {
      void refreshEnvironment(activeProject.rootPath);
    }
  }, [activeProject, tab, memoryLoaded, loadMemory, refreshEnvironment]);

  const hostEnv = useMemo(
    () => environments.find((e) => e.isPrimary) ?? environments[0] ?? null,
    [environments],
  );
  const instaboxEnv = useMemo(
    () =>
      environments.find(
        (e) =>
          !e.isPrimary &&
          (/instabox/i.test(e.label) || /instabox/i.test(e.device)),
      ) ?? null,
    [environments],
  );

  // Match threads belonging to a given project workspace across BOTH Silver Falcon & InstaBox Ambassador
  const threadsForProject = useCallback(
    (proj: ProjectWorkspaceConfig) => {
      const normRoot = proj.rootPath.replace(/\/+$/, "").toLowerCase();
      const repoNames = new Set(
        proj.repos.map((r) => r.dirName.toLowerCase()),
      );
      const sentinelName = proj.sentinelProjectName?.toLowerCase() ?? proj.slug.toLowerCase();
      return allThreads
        .filter((t) => {
          if (t.status === "archived") return false;
          if (proj.hostProjectId && t.projectId === proj.hostProjectId) return true;
          if (t.cwd && t.cwd.replace(/\/+$/, "").toLowerCase().startsWith(normRoot)) return true;
          const pName = t.projectName.toLowerCase();
          if (pName === proj.name.toLowerCase() || pName === proj.slug.toLowerCase()) return true;
          if (pName === sentinelName) return true;
          if (repoNames.has(pName)) return true;
          return false;
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    },
    [allThreads],
  );

  const aliasOptions = useMemo(() => {
    const out: string[] = [];
    for (const preset of Object.values(favoritePresets)) {
      if (preset.alias) out.push(`@${preset.alias}`);
    }
    return [...new Set(out)].sort();
  }, [favoritePresets]);

  // Import existing native T3 projects from Silver Falcon as Project Workspaces
  const importableNativeProjects = useMemo(() => {
    const existingRoots = new Set(
      projectConfigs.map((p) => p.rootPath.replace(/\/+$/, "").toLowerCase()),
    );
    return nativeProjects.filter((p) => {
      if (p.archivedAt != null) return false;
      if (hostEnv && String(p.environmentId) !== hostEnv.id) return false;
      return !existingRoots.has(p.workspaceRoot.replace(/\/+$/, "").toLowerCase());
    });
  }, [nativeProjects, projectConfigs, hostEnv]);

  const handleImportNativeProject = (nativeProj: (typeof nativeProjects)[number]) => {
    const baseSlug = slugifyProjectName(nativeProj.title) || `project-${Date.now().toString(36)}`;
    let slug = baseSlug;
    let i = 2;
    while (projectConfigs.some((p) => p.slug === slug)) {
      slug = `${baseSlug}-${i++}`;
    }
    const now = Date.now();
    const cfg: ProjectWorkspaceConfig = {
      slug,
      name: nativeProj.title,
      icon: "folder",
      color: PROJECT_COLORS[projectConfigs.length % PROJECT_COLORS.length] ?? "#059669",
      rootPath: nativeProj.workspaceRoot,
      hostProjectId: String(nativeProj.id),
      sentinelProjectName: null,
      defaultTarget: "host",
      defaultVmSize: "2cpu-4gb",
      instructions: "",
      goal: "",
      knowledgeRefs: [],
      repos: [],
      createdAtMs: now,
      updatedAtMs: now,
    };
    upsertProjectConfig(cfg);
    openProjects(cfg.slug);
  };

  // Directory view when no project is selected
  if (!activeProject) {
    return (
      <div className="summit-surface flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-background text-foreground">
        <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
            <div>
              <div className="flex items-center gap-2">
                <FolderKanbanIcon className="size-5 text-emerald-500" />
                <h1 className="summit-display text-2xl">Projects</h1>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Multi-repo workspaces in <code className="font-mono text-xs">~/Project Workspace</code>.
                Launch threads with any of your 6 providers on{" "}
                <strong>Silver Falcon</strong> or an isolated <strong>InstaBox Ambassador</strong>{" "}
                VM.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openProjectCreateModal()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-90"
            >
              <FolderPlusIcon className="size-4" />
              New project
            </button>
          </div>

          {projectConfigs.length === 0 ? (
            <div className="mt-8 rounded-2xl border border-dashed border-border bg-card/50 p-8 text-center">
              <FolderKanbanIcon className="mx-auto size-9 text-emerald-500/80" />
              <h2 className="mt-3 text-base font-semibold">No project workspaces yet</h2>
              <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                Create a workspace to clone one or more GitHub repos into{" "}
                <code className="font-mono">~/Project Workspace/&lt;slug&gt;</code>, keep shared
                instructions &amp; <code className="font-mono">MEMORY.md</code>, and run threads on
                Silver Falcon or InstaBox Ambassador.
              </p>
              <button
                type="button"
                onClick={() => openProjectCreateModal()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
              >
                <FolderPlusIcon className="size-4" />
                Create first project
              </button>
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {projectConfigs.map((proj) => {
                const projThreads = threadsForProject(proj);
                const working = projThreads.filter((t) => t.status === "working").length;
                const instaboxCount = projThreads.filter(
                  (t) => instaboxEnv && t.environmentId === instaboxEnv.id,
                ).length;
                return (
                  <button
                    key={proj.slug}
                    type="button"
                    onClick={() => openProjects(proj.slug)}
                    className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-4 text-left transition-[border-color,box-shadow] hover:border-(--summit-accent)/60 hover:shadow-[0_6px_24px_rgb(15_47_119/8%)]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className="flex size-9 items-center justify-center rounded-xl text-white"
                          style={{ backgroundColor: proj.color }}
                        >
                          <ProjectIconGlyph iconId={proj.icon} className="size-4.5" />
                        </span>
                        <span className="rounded-md bg-muted px-2 py-0.5 text-3xs font-medium text-muted-foreground">
                          {proj.defaultTarget === "instabox"
                            ? `InstaBox · ${proj.defaultVmSize}`
                            : "Silver Falcon"}
                        </span>
                      </div>
                      <h3 className="mt-3 truncate text-sm font-semibold group-hover:text-(--summit-accent)">
                        {proj.name}
                      </h3>
                      {proj.goal ? (
                        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                          {proj.goal}
                        </p>
                      ) : (
                        <p className="mt-1 truncate font-mono text-2xs text-muted-foreground">
                          {proj.rootPath}
                        </p>
                      )}
                    </div>
                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-2xs text-muted-foreground">
                      <span>
                        {proj.repos.length} repo{proj.repos.length === 1 ? "" : "s"}
                      </span>
                      <span className="summit-num flex items-center gap-2">
                        {working > 0 ? (
                          <span className="font-semibold text-(--summit-live)">
                            {working} working
                          </span>
                        ) : null}
                        <span>{projThreads.length} threads</span>
                        {instaboxCount > 0 ? <span>· {instaboxCount} VM</span> : null}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {importableNativeProjects.length > 0 ? (
            <section className="mt-10">
              <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Existing folders in Silver Falcon T3 Code
              </h2>
              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {importableNativeProjects.slice(0, 9).map((p) => (
                  <div
                    key={`${p.environmentId}:${p.id}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card/60 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{p.title}</div>
                      <div className="truncate font-mono text-3xs text-muted-foreground">
                        {p.workspaceRoot}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleImportNativeProject(p)}
                      className="shrink-0 rounded-lg border border-border bg-card px-2.5 py-1 text-2xs font-medium hover:border-(--summit-accent)/50 hover:text-(--summit-accent)"
                    >
                      Promote
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    );
  }

  // Active Project Workspace (5-tab hub)
  const projectThreads = threadsForProject(activeProject);
  const projectSwarms = swarms.filter(
    (s) =>
      !s.archived &&
      (s.projectName.toLowerCase() === activeProject.name.toLowerCase() ||
        (activeProject.hostProjectId && s.projectId === activeProject.hostProjectId)),
  );
  const hostThreadsCount = projectThreads.filter(
    (t) => hostEnv && t.environmentId === hostEnv.id,
  ).length;
  const instaboxThreadsCount = projectThreads.filter(
    (t) => instaboxEnv && t.environmentId === instaboxEnv.id,
  ).length;

  const findTargetNativeProject = (target: ProjectExecutionTarget) => {
    if (target === "instabox" && instaboxEnv) {
      const sentinelName = (activeProject.sentinelProjectName ?? activeProject.slug).toLowerCase();
      const repoShortNames = new Set(
        activeProject.repos.map((r) => r.dirName.toLowerCase()),
      );
      return (
        nativeProjects.find(
          (p) =>
            p.archivedAt == null &&
            String(p.environmentId) === instaboxEnv.id &&
            (p.title.toLowerCase() === sentinelName ||
              p.title.toLowerCase() === activeProject.name.toLowerCase() ||
              repoShortNames.has(p.title.toLowerCase())),
        ) ??
        nativeProjects.find(
          (p) => p.archivedAt == null && String(p.environmentId) === instaboxEnv.id,
        ) ??
        null
      );
    }

    const normRoot = activeProject.rootPath.replace(/\/+$/, "").toLowerCase();
    return (
      nativeProjects.find(
        (p) =>
          p.archivedAt == null &&
          activeProject.hostProjectId &&
          String(p.id) === activeProject.hostProjectId,
      ) ??
      nativeProjects.find(
        (p) =>
          p.archivedAt == null &&
          (!hostEnv || String(p.environmentId) === hostEnv.id) &&
          p.workspaceRoot.replace(/\/+$/, "").toLowerCase() === normRoot,
      ) ??
      nativeProjects.find(
        (p) => p.archivedAt == null && (!hostEnv || String(p.environmentId) === hostEnv.id),
      ) ??
      null
    );
  };

  const launchProjectThread = async () => {
    const targetProj = findTargetNativeProject(runTarget);
    if (!targetProj) {
      showToast(
        runTarget === "instabox"
          ? "No InstaBox Ambassador project found yet — register a repo in the Environment tab."
          : "No Silver Falcon project found to open a thread in.",
      );
      return;
    }

    let starterPrompt = prompt.trim();
    if (attachContext) {
      let mem = memoryContent;
      if (!memoryLoaded) {
        try {
          mem = await readProjectMemory(activeProject.rootPath);
        } catch {
          mem = "";
        }
      }
      if (
        activeProject.goal ||
        activeProject.instructions ||
        activeProject.knowledgeRefs.length > 0 ||
        mem.trim()
      ) {
        starterPrompt = buildProjectStarterPreamble({
          name: activeProject.name,
          rootPath: activeProject.rootPath,
          goal: activeProject.goal,
          instructions: activeProject.instructions,
          knowledgeRefs: activeProject.knowledgeRefs,
          memoryExcerpt: mem,
          userPrompt: starterPrompt,
        });
      }
    }

    if (runTarget === "instabox" && vmSize !== "2cpu-4gb") {
      starterPrompt = starterPrompt ? `[vm:${vmSize}] ${starterPrompt}` : `[vm:${vmSize}] `;
    }

    setPrompt("");
    closeSurface();
    await handleNewThread(
      scopeProjectRef(targetProj.environmentId, targetProj.id),
      starterPrompt ? { prompt: starterPrompt } : undefined,
    );
  };

  const handleSaveGeneral = () => {
    const updated: ProjectWorkspaceConfig = {
      ...activeProject,
      name: editName.trim() || activeProject.name,
      icon: editIcon,
      color: editColor,
      instructions: editInstructions.slice(0, 32_000),
      goal: editGoal.slice(0, 2_000),
      defaultTarget: editDefaultTarget,
      defaultVmSize: editDefaultVmSize,
      ...(editLeadAlias.trim() ? { defaultLeadAlias: editLeadAlias.trim() } : {}),
      ...(editWorkerAlias.trim() ? { defaultWorkerAlias: editWorkerAlias.trim() } : {}),
      updatedAtMs: Date.now(),
    };
    upsertProjectConfig(updated);
    showToast("Saved project settings");
  };

  const handleSaveMemory = async () => {
    setSavingMemory(true);
    try {
      await writeProjectMemory(activeProject.rootPath, memoryContent);
      showToast("Saved MEMORY.md");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to save MEMORY.md");
    } finally {
      setSavingMemory(false);
    }
  };

  const handleAppendQuickNote = async () => {
    const note = quickNote.trim();
    if (!note) return;
    try {
      const updated = await appendProjectMemoryNote(activeProject.rootPath, note);
      setMemoryContent(updated);
      setQuickNote("");
      showToast("Added note to MEMORY.md");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to append note");
    }
  };

  const handleAddKnowledgeRef = () => {
    const clean = newKnowledgeRef.trim();
    if (!clean) return;
    if (activeProject.knowledgeRefs.includes(clean)) {
      setNewKnowledgeRef("");
      return;
    }
    upsertProjectConfig({
      ...activeProject,
      knowledgeRefs: [...activeProject.knowledgeRefs, clean],
      updatedAtMs: Date.now(),
    });
    setNewKnowledgeRef("");
  };

  const handleRemoveKnowledgeRef = (ref: string) => {
    upsertProjectConfig({
      ...activeProject,
      knowledgeRefs: activeProject.knowledgeRefs.filter((r) => r !== ref),
      updatedAtMs: Date.now(),
    });
  };

  const handleAddRepo = async () => {
    const clean = addingRepoInput
      .trim()
      .replace(/^https?:\/\/github\.com\//, "")
      .replace(/\.git$/, "");
    if (!clean) return;
    setAddingRepoBusy(true);
    try {
      const res = await addRepoToProject({
        rootPath: activeProject.rootPath,
        repo: clean,
        ...(addingRepoBranch.trim() ? { branch: addingRepoBranch.trim() } : {}),
      });
      if (res.ok) {
        const nextRepos = [
          ...activeProject.repos.filter((r) => r.dirName !== res.repo.dirName),
          res.repo,
        ];
        upsertProjectConfig({
          ...activeProject,
          repos: nextRepos,
          updatedAtMs: Date.now(),
        });
        setAddingRepoInput("");
        setAddingRepoBranch("");
        showToast(`Cloned ${clean}`);
        void refreshEnvironment(activeProject.rootPath);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to clone repo");
    } finally {
      setAddingRepoBusy(false);
    }
  };

  const handleFetchAll = async () => {
    setFetchingAll(true);
    try {
      const res = await fetchAllProjectRepos(activeProject.rootPath);
      const okCount = res.results.filter((r) => r.ok).length;
      showToast(`Fetched ${okCount}/${res.results.length} repos`);
      void refreshEnvironment(activeProject.rootPath);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Fetch failed");
    } finally {
      setFetchingAll(false);
    }
  };

  const handleRegisterSentinel = async () => {
    const primaryRepo = activeProject.repos[0]?.repo;
    if (!primaryRepo) {
      showToast("Add at least one GitHub repo first.");
      return;
    }
    setSyncingSentinel(true);
    try {
      const res = await registerSentinelProject({
        name: activeProject.sentinelProjectName || activeProject.slug,
        repo: primaryRepo,
        size: activeProject.defaultVmSize,
      });
      if (res.ok) {
        upsertProjectConfig({
          ...activeProject,
          sentinelProjectName: res.name,
          updatedAtMs: Date.now(),
        });
        showToast(`Registered "${res.name}" on InstaBox Ambassador (${activeProject.defaultVmSize})`);
        void refreshEnvironment(activeProject.rootPath);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Sentinel registration failed");
    } finally {
      setSyncingSentinel(false);
    }
  };

  const handleSyncBifrost = async () => {
    setSyncingBifrost(true);
    try {
      await triggerBifrostSync();
      showToast("Bifrost catalog synced on Silver Falcon");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Bifrost sync failed");
    } finally {
      setSyncingBifrost(false);
    }
  };

  return (
    <div className="summit-surface flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {/* Header */}
      <div className="shrink-0 border-b border-border bg-card/50 px-4 pt-3 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => openProjects(null)}
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
                title="All projects"
              >
                <ArrowLeftIcon className="size-4" />
              </button>
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-white"
                style={{ backgroundColor: activeProject.color }}
              >
                <ProjectIconGlyph iconId={activeProject.icon} className="size-4" />
              </span>
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold">{activeProject.name}</h1>
                <p className="truncate font-mono text-2xs text-muted-foreground">
                  {activeProject.rootPath}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {toast ? (
                <span className="rounded-md bg-(--summit-soft) px-2.5 py-1 text-xs font-medium text-(--summit-accent)">
                  {toast}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() =>
                  openSwarmLaunchModal({
                    projectSlug: activeProject.slug,
                    groupNote: [
                      activeProject.goal ? `Goal: ${activeProject.goal}` : null,
                      activeProject.instructions
                        ? `Instructions:\n${activeProject.instructions}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join("\n\n") || null,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-400 hover:bg-sky-500/20"
              >
                <WorkflowIcon className="size-3.5" />
                New Swarm Space
              </button>
            </div>
          </div>

          {/* 5-Tab Bar */}
          <div className="mt-3 flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
            {(
              [
                ["threads", `Threads (${projectThreads.length})`],
                ["general", "General"],
                ["memory", "Memory"],
                ["environment", `Environment (${activeProject.repos.length})`],
                ["usage", "Usage"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  "shrink-0 border-b-2 px-3 py-2 text-xs font-medium transition-colors",
                  tab === id
                    ? "border-(--summit-accent) text-(--summit-accent)"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* TAB 1: THREADS */}
          {tab === "threads" ? (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void launchProjectThread();
                }}
                className="rounded-2xl border border-border bg-card p-3.5 shadow-xs"
              >
                <textarea
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void launchProjectThread();
                    }
                  }}
                  placeholder={`Start a new thread in ${activeProject.name}…`}
                  className="w-full resize-none bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
                />
                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5">
                  <div
                    role="group"
                    aria-label="Execution target"
                    className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => setRunTarget("host")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors",
                        runTarget === "host"
                          ? "bg-card text-foreground shadow-xs dark:bg-(--summit-soft)"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <MonitorIcon className="size-3.5" />
                      Silver Falcon
                    </button>
                    <button
                      type="button"
                      onClick={() => setRunTarget("instabox")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors",
                        runTarget === "instabox"
                          ? "bg-card text-foreground shadow-xs dark:bg-(--summit-soft)"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <CloudIcon className="size-3.5" />
                      InstaBox Ambassador
                    </button>
                  </div>

                  {runTarget === "instabox" ? (
                    <select
                      aria-label="InstaBox VM size"
                      value={vmSize}
                      onChange={(e) => setVmSize(e.target.value as InstaBoxVmSize)}
                      className="h-7.5 rounded-lg border border-border bg-(--summit-field) px-2 text-xs outline-none focus:border-(--summit-accent)"
                    >
                      {VM_SIZES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  ) : null}

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={attachContext}
                      onChange={(e) => setAttachContext(e.target.checked)}
                      className="size-3.5 accent-primary"
                    />
                    Attach project context
                  </label>

                  <button
                    type="submit"
                    className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
                  >
                    <ArrowUpIcon className="size-3.5" />
                    Open in composer
                  </button>
                </div>
              </form>

              {projectSwarms.length > 0 ? (
                <section>
                  <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Swarm Spaces in {activeProject.name}
                  </h2>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {projectSwarms.map((room) => (
                      <button
                        key={room.id}
                        type="button"
                        onClick={() => openSwarm(room.id)}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-left hover:border-sky-500/50"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold">
                            <WorkflowIcon className="size-3.5 shrink-0 text-sky-500" />
                            <span className="truncate">{room.title}</span>
                          </div>
                          <div className="mt-0.5 text-2xs text-muted-foreground">
                            {room.workerLanes.filter((l) => l.enabled).length} profiles · max{" "}
                            {room.maxActiveWorkers} workers
                          </div>
                        </div>
                        <span className="rounded-md bg-muted px-2 py-0.5 text-3xs font-medium capitalize">
                          {room.phase}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              <section>
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Project Threads ({projectThreads.length})
                  </h2>
                  <span className="text-2xs text-muted-foreground">
                    {hostThreadsCount} on Silver Falcon · {instaboxThreadsCount} on InstaBox
                  </span>
                </div>
                {projectThreads.length === 0 ? (
                  <p className="rounded-xl border border-border bg-card/40 px-4 py-6 text-center text-xs text-muted-foreground">
                    No threads in {activeProject.name} yet. Start one above on Silver Falcon or
                    InstaBox Ambassador.
                  </p>
                ) : (
                  <div className="rounded-xl border border-border bg-card px-2 py-1">
                    <ThreadTable
                      threads={projectThreads}
                      showMachine={true}
                      onOpen={openChat}
                    />
                  </div>
                )}
              </section>
            </>
          ) : null}

          {/* TAB 2: GENERAL */}
          {tab === "general" ? (
            <div className="space-y-5 rounded-2xl border border-border bg-card p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-medium">Project name</span>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-3 text-sm outline-none focus:border-(--summit-accent)"
                  />
                </label>
                <div>
                  <span className="block text-xs font-medium">Accent color</span>
                  <div className="mt-2 flex items-center gap-2">
                    {PROJECT_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setEditColor(c)}
                        className={cn(
                          "size-6 rounded-full",
                          editColor === c && "ring-2 ring-foreground ring-offset-2 ring-offset-card",
                        )}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium">Icon</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {PROJECT_ICONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEditIcon(opt.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium",
                        editIcon === opt.id
                          ? "border-(--summit-accent) bg-(--summit-soft) text-(--summit-accent)"
                          : "border-border bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <opt.Icon className="size-3.5" />
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-medium">Default execution target</span>
                  <select
                    value={editDefaultTarget}
                    onChange={(e) =>
                      setEditDefaultTarget(e.target.value as ProjectExecutionTarget)
                    }
                    className="mt-1 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-2.5 text-xs outline-none"
                  >
                    <option value="host">Silver Falcon (local multi-repo)</option>
                    <option value="instabox">InstaBox Ambassador (isolated t3os VM)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium">Default InstaBox VM size</span>
                  <select
                    value={editDefaultVmSize}
                    onChange={(e) => setEditDefaultVmSize(e.target.value as InstaBoxVmSize)}
                    className="mt-1 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-2.5 text-xs outline-none"
                  >
                    {VM_SIZES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-medium">Preferred Lead / Planning model alias</span>
                  <input
                    list="sf-project-aliases"
                    type="text"
                    value={editLeadAlias}
                    onChange={(e) => setEditLeadAlias(e.target.value)}
                    placeholder="e.g. @neon-high, @opus"
                    className="mt-1 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-3 text-xs outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium">Preferred Worker / Execution alias</span>
                  <input
                    list="sf-project-aliases"
                    type="text"
                    value={editWorkerAlias}
                    onChange={(e) => setEditWorkerAlias(e.target.value)}
                    placeholder="e.g. @codex-med, @deepseek"
                    className="mt-1 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-3 text-xs outline-none"
                  />
                </label>
                <datalist id="sf-project-aliases">
                  {aliasOptions.map((a) => (
                    <option key={a} value={a} />
                  ))}
                </datalist>
              </div>

              <label className="block">
                <span className="text-xs font-medium">Project goal</span>
                <textarea
                  rows={2}
                  value={editGoal}
                  onChange={(e) => setEditGoal(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-border bg-(--summit-field) px-3 py-2 text-xs outline-none focus:border-(--summit-accent)"
                />
              </label>

              <label className="block">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">
                    Project instructions (auto-attached on new threads)
                  </span>
                  <span className="font-mono text-3xs text-muted-foreground">
                    {editInstructions.length}/32000
                  </span>
                </div>
                <textarea
                  rows={8}
                  value={editInstructions}
                  onChange={(e) => setEditInstructions(e.target.value)}
                  placeholder="Coding conventions, repo relationships, test commands, deployment rules…"
                  className="mt-1 w-full rounded-lg border border-border bg-(--summit-field) px-3 py-2 font-mono text-xs outline-none focus:border-(--summit-accent)"
                />
              </label>

              <div className="flex items-center justify-between border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        `Remove "${activeProject.name}" from Projects Hub? (Files on disk in ${activeProject.rootPath} are NOT deleted.)`,
                      )
                    ) {
                      deleteProjectConfig(activeProject.slug);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 px-3 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
                >
                  <Trash2Icon className="size-3.5" />
                  Remove project
                </button>
                <button
                  type="button"
                  onClick={handleSaveGeneral}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
                >
                  <SaveIcon className="size-3.5" />
                  Save settings
                </button>
              </div>
            </div>
          ) : null}

          {/* TAB 3: MEMORY */}
          {tab === "memory" ? (
            <div className="space-y-5">
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Project Memory (MEMORY.md)</h2>
                    <p className="font-mono text-2xs text-muted-foreground">
                      {activeProject.rootPath}/MEMORY.md
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void loadMemory(activeProject.rootPath)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <RefreshCwIcon className="size-3.5" />
                      Reload
                    </button>
                    <button
                      type="button"
                      disabled={savingMemory}
                      onClick={() => void handleSaveMemory()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                    >
                      <SaveIcon className="size-3.5" />
                      {savingMemory ? "Saving…" : "Save MEMORY.md"}
                    </button>
                  </div>
                </div>
                <textarea
                  rows={12}
                  value={memoryContent}
                  onChange={(e) => setMemoryContent(e.target.value)}
                  placeholder="# Project Memory&#10;&#10;Capture architecture decisions, conventions, and gotchas…"
                  className="w-full rounded-xl border border-border bg-(--summit-field) p-3 font-mono text-xs leading-5 outline-none focus:border-(--summit-accent)"
                />
                {/* Quick bottom capture bar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAppendQuickNote();
                  }}
                  className="mt-3 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={quickNote}
                    onChange={(e) => setQuickNote(e.target.value)}
                    placeholder="Quick note or decision to append to MEMORY.md…"
                    className="h-9 flex-1 rounded-lg border border-border bg-(--summit-field) px-3 text-xs outline-none focus:border-(--summit-accent)"
                  />
                  <button
                    type="submit"
                    disabled={!quickNote.trim()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:border-(--summit-accent)/50 hover:text-(--summit-accent) disabled:opacity-40"
                  >
                    <SendIcon className="size-3.5" />
                    Capture
                  </button>
                </form>
              </div>

              {/* Executor Knowledge Bridge */}
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-center gap-2">
                  <BookOpenIcon className="size-4 text-(--summit-accent)" />
                  <h2 className="text-sm font-semibold">
                    Pinned Executor Knowledge &amp; Notion Docs
                  </h2>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Included in turn-1 project context so threads on Silver Falcon and InstaBox
                  Ambassador (via Executor MCP) know which shared cards to recall immediately.
                </p>
                <div className="mt-3 space-y-1.5">
                  {activeProject.knowledgeRefs.map((ref) => (
                    <div
                      key={ref}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                    >
                      <span className="truncate font-mono">{ref}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveKnowledgeRef(ref)}
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Remove ${ref}`}
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddKnowledgeRef();
                  }}
                  className="mt-3 flex gap-2"
                >
                  <input
                    type="text"
                    value={newKnowledgeRef}
                    onChange={(e) => setNewKnowledgeRef(e.target.value)}
                    placeholder="Knowledge card ID, slug, or Notion page URL…"
                    className="h-8 flex-1 rounded-lg border border-border bg-(--summit-field) px-3 font-mono text-xs outline-none focus:border-(--summit-accent)"
                  />
                  <button
                    type="submit"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-accent"
                  >
                    <PlusIcon className="size-3.5" />
                    Pin
                  </button>
                </form>
              </div>
            </div>
          ) : null}

          {/* TAB 4: ENVIRONMENT */}
          {tab === "environment" ? (
            <div className="space-y-5">
              {/* Local Repos on Silver Falcon */}
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">
                      Cloned Repositories on Silver Falcon
                    </h2>
                    <p className="font-mono text-2xs text-muted-foreground">
                      {activeProject.rootPath}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={fetchingAll}
                      onClick={() => void handleFetchAll()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-50"
                    >
                      <RefreshCwIcon className={cn("size-3.5", fetchingAll && "animate-spin")} />
                      Fetch all
                    </button>
                  </div>
                </div>

                {loadingStatus ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                    <Loader2Icon className="size-4 animate-spin" />
                    Scanning repositories…
                  </div>
                ) : repoStatuses.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    No git repositories detected in this workspace folder yet. Clone one below.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-border rounded-xl border border-border">
                    {repoStatuses.map((r) => (
                      <div
                        key={r.dirName}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <GitBranchIcon className="size-3.5 text-emerald-500" />
                            <span className="font-mono font-semibold">{r.dirName}</span>
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-3xs">
                              {r.branch}
                            </span>
                            {r.dirty ? (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-3xs font-medium text-amber-500">
                                {r.changedFiles} modified
                              </span>
                            ) : (
                              <span className="text-3xs text-emerald-500">clean</span>
                            )}
                          </div>
                          {r.lastCommit ? (
                            <p className="mt-0.5 truncate text-2xs text-muted-foreground">
                              {r.lastCommit}
                            </p>
                          ) : null}
                        </div>
                        <span className="font-mono text-3xs text-muted-foreground">{r.repo}</span>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAddRepo();
                  }}
                  className="mt-3 flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    value={addingRepoInput}
                    onChange={(e) => setAddingRepoInput(e.target.value)}
                    placeholder="Add & clone repo (owner/repo)…"
                    className="h-8.5 min-w-48 flex-1 rounded-lg border border-border bg-(--summit-field) px-3 font-mono text-xs outline-none focus:border-(--summit-accent)"
                  />
                  <input
                    type="text"
                    value={addingRepoBranch}
                    onChange={(e) => setAddingRepoBranch(e.target.value)}
                    placeholder="branch (optional)"
                    className="h-8.5 w-36 rounded-lg border border-border bg-(--summit-field) px-2.5 font-mono text-xs outline-none focus:border-(--summit-accent)"
                  />
                  <button
                    type="submit"
                    disabled={addingRepoBusy || !addingRepoInput.trim()}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    {addingRepoBusy ? (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    ) : (
                      <PlusIcon className="size-3.5" />
                    )}
                    Clone repo
                  </button>
                </form>
              </div>

              {/* InstaBox Ambassador & Bifrost Controls */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CloudIcon className="size-4 text-sky-500" />
                      <h3 className="text-sm font-semibold">InstaBox Ambassador</h3>
                    </div>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-3xs font-medium",
                        sentinelStatus?.reachable
                          ? "bg-emerald-500/15 text-emerald-500"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {sentinelStatus?.reachable ? "Connected" : "Checking"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Default VM size:{" "}
                    <strong className="text-foreground">{activeProject.defaultVmSize}</strong>
                    {sentinelStatus?.reachable && sentinelStatus.activeSandboxes !== undefined
                      ? ` · ${sentinelStatus.activeSandboxes}/${sentinelStatus.maxSandboxes ?? 12} active VMs`
                      : ""}
                  </p>
                  <p className="mt-1 text-2xs text-muted-foreground">
                    Sentinel project:{" "}
                    <code className="font-mono text-foreground">
                      {activeProject.sentinelProjectName ?? "Not linked yet"}
                    </code>
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={syncingSentinel || activeProject.repos.length === 0}
                      onClick={() => void handleRegisterSentinel()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium hover:border-(--summit-accent)/50 hover:text-(--summit-accent) disabled:opacity-40"
                    >
                      {syncingSentinel ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <ServerIcon className="size-3.5" />
                      )}
                      Sync to InstaBox
                    </button>
                    <a
                      href={sentinelStatus?.controlUrl ?? "https://instabox-sf-ctrl.laggingway.com"}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      Control panel
                      <ExternalLinkIcon className="size-3" />
                    </a>
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-card p-4">
                  <div className="flex items-center gap-2">
                    <SparklesIcon className="size-4 text-(--summit-accent)" />
                    <h3 className="text-sm font-semibold">Silver Falcon Providers &amp; Bifrost</h3>
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    All 6 providers (Claude, Codex, Antigravity, Mistral Vibe, Pi/Bifrost,
                    OpenCode/Bifrost) run identically on Silver Falcon and every InstaBox{" "}
                    <code className="font-mono">t3os</code> VM.
                  </p>
                  <button
                    type="button"
                    disabled={syncingBifrost}
                    onClick={() => void handleSyncBifrost()}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium hover:border-(--summit-accent)/50 hover:text-(--summit-accent) disabled:opacity-50"
                  >
                    <RefreshCwIcon className={cn("size-3.5", syncingBifrost && "animate-spin")} />
                    Sync Bifrost catalog now
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 5: USAGE */}
          {tab === "usage" ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xs text-muted-foreground">Total Threads</div>
                <div className="summit-num mt-1 text-2xl font-semibold">
                  {projectThreads.length}
                </div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xs text-muted-foreground">Silver Falcon</div>
                <div className="summit-num mt-1 text-2xl font-semibold">{hostThreadsCount}</div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xs text-muted-foreground">InstaBox Ambassador</div>
                <div className="summit-num mt-1 text-2xl font-semibold">
                  {instaboxThreadsCount}
                </div>
              </div>
              <div className="rounded-2xl border border-border bg-card p-4">
                <div className="text-2xs text-muted-foreground">Swarm Spaces</div>
                <div className="summit-num mt-1 text-2xl font-semibold">
                  {projectSwarms.length}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
