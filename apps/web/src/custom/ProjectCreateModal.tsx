import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  CheckIcon,
  CloudIcon,
  CpuIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GitBranchIcon,
  LayersIcon,
  Loader2Icon,
  MonitorIcon,
  PlusIcon,
  RocketIcon,
  SearchIcon,
  ShieldIcon,
  TerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";

import { cn, newProjectId } from "../lib/utils";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
import {
  fetchProjectsDefaults,
  listHostDirectories,
  provisionProjectWorkspace,
  registerSentinelProject,
  searchGitHubRepos,
  slugifyProjectName,
  type DirectoryListing,
  type GitHubRepoSummary,
} from "./projectsApi";
import type { InstaBoxVmSize, ProjectExecutionTarget, ProjectWorkspaceConfig } from "./types";
import { useCustomWorkspaceStore } from "./workspaceStore";

export const PROJECT_ICONS = [
  { id: "folder", label: "Folder", Icon: FolderIcon },
  { id: "rocket", label: "Rocket", Icon: RocketIcon },
  { id: "wrench", label: "Tools", Icon: WrenchIcon },
  { id: "layers", label: "Stack", Icon: LayersIcon },
  { id: "terminal", label: "CLI", Icon: TerminalIcon },
  { id: "cloud", label: "Cloud", Icon: CloudIcon },
  { id: "cpu", label: "Compute", Icon: CpuIcon },
  { id: "shield", label: "Security", Icon: ShieldIcon },
] as const;

export const PROJECT_COLORS = [
  "#059669",
  "#0284c7",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0d9488",
] as const;

export const VM_SIZES: ReadonlyArray<{ value: InstaBoxVmSize; label: string }> = [
  { value: "2cpu-4gb", label: "2 vCPU · 4 GB (Default)" },
  { value: "4cpu-8gb", label: "4 vCPU · 8 GB" },
  { value: "8cpu-16gb", label: "8 vCPU · 16 GB" },
  { value: "16cpu-32gb", label: "16 vCPU · 32 GB (Cap)" },
];

export function ProjectIconGlyph({
  iconId,
  className = "size-4",
}: {
  iconId: string;
  className?: string;
}) {
  const entry = PROJECT_ICONS.find((i) => i.id === iconId) ?? PROJECT_ICONS[0];
  const Icon = entry.Icon;
  return <Icon className={className} />;
}

interface DraftRepo {
  repo: string;
  branch: string;
}

export function ProjectCreateModal() {
  const open = useCustomWorkspaceStore((s) => s.projectCreateModalOpen);
  const close = useCustomWorkspaceStore((s) => s.closeProjectCreateModal);
  const upsertProjectConfig = useCustomWorkspaceStore((s) => s.upsertProjectConfig);
  const openProjects = useCustomWorkspaceStore((s) => s.openProjects);

  const primaryEnvId = usePrimaryEnvironmentId();
  const nativeProjects = useProjects();
  const createNativeProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });

  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string>("folder");
  const [color, setColor] = useState<string>(PROJECT_COLORS[0]);
  const [parentDir, setParentDir] = useState("/home/yash/Project Workspace");
  const [goal, setGoal] = useState("");
  const [defaultTarget, setDefaultTarget] = useState<ProjectExecutionTarget>("host");
  const [defaultVmSize, setDefaultVmSize] = useState<InstaBoxVmSize>("2cpu-4gb");
  const [registerOnSentinel, setRegisterOnSentinel] = useState(true);

  const [browsingDirs, setBrowsingDirs] = useState(false);
  const [dirListing, setDirListing] = useState<DirectoryListing | null>(null);

  const [repoQuery, setRepoQuery] = useState("");
  const [ghRepos, setGhRepos] = useState<GitHubRepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [manualRepo, setManualRepo] = useState("");
  const [selectedRepos, setSelectedRepos] = useState<DraftRepo[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    let cancelled = false;
    void fetchProjectsDefaults().then((d) => {
      if (!cancelled) setParentDir(d.defaultParentDir);
    });
    setLoadingRepos(true);
    void searchGitHubRepos("")
      .then((repos) => {
        if (!cancelled) setGhRepos(repos);
      })
      .catch(() => {
        // gh repos list optional when offline
      })
      .finally(() => {
        if (!cancelled) setLoadingRepos(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const slug = useMemo(() => slugifyProjectName(name), [name]);
  const fullRootPreview = useMemo(() => {
    const cleanParent = parentDir.replace(/\/+$/, "");
    return slug ? `${cleanParent}/${slug}` : cleanParent;
  }, [parentDir, slug]);

  const filteredGhRepos = useMemo(() => {
    const q = repoQuery.trim().toLowerCase();
    if (!q) return ghRepos.slice(0, 12);
    return ghRepos
      .filter(
        (r) =>
          r.fullName.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q),
      )
      .slice(0, 16);
  }, [ghRepos, repoQuery]);

  if (!open) return null;

  const browseDir = async (targetPath: string) => {
    try {
      const listing = await listHostDirectories(targetPath);
      setDirListing(listing);
      setParentDir(listing.path);
      setBrowsingDirs(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not list directories");
    }
  };

  const toggleRepo = (fullName: string, defaultBranch = "") => {
    setSelectedRepos((prev) => {
      const exists = prev.some((r) => r.repo.toLowerCase() === fullName.toLowerCase());
      if (exists) return prev.filter((r) => r.repo.toLowerCase() !== fullName.toLowerCase());
      return [...prev, { repo: fullName, branch: defaultBranch }];
    });
  };

  const addManualRepo = () => {
    const clean = manualRepo.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "");
    if (!clean) return;
    if (!selectedRepos.some((r) => r.repo.toLowerCase() === clean.toLowerCase())) {
      setSelectedRepos((prev) => [...prev, { repo: clean, branch: "" }]);
    }
    setManualRepo("");
  };

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName || !slug) {
      setError("Enter a project name.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const provisioned = await provisionProjectWorkspace({
        parentDir: parentDir.trim() || "/home/yash/Project Workspace",
        slug,
        name: trimmedName,
        goal: goal.trim(),
        repos: selectedRepos.map((r) => ({
          repo: r.repo,
          ...(r.branch.trim() ? { branch: r.branch.trim() } : {}),
        })),
      });

      // Register natively in Silver Falcon T3 Code so threads can launch immediately
      let hostProjectId: string | null = null;
      if (primaryEnvId) {
        const existing = nativeProjects.find(
          (p) =>
            String(p.environmentId) === String(primaryEnvId) &&
            p.workspaceRoot.replace(/\/+$/, "") === provisioned.rootPath.replace(/\/+$/, ""),
        );
        if (existing) {
          hostProjectId = String(existing.id);
        } else {
          const nextId = newProjectId();
          const res = await createNativeProject({
            environmentId: primaryEnvId as EnvironmentId,
            input: {
              projectId: nextId,
              title: trimmedName,
              workspaceRoot: provisioned.rootPath,
              createWorkspaceRootIfMissing: false,
              defaultModelSelection: null,
            },
          });
          if (res._tag === "Success") {
            hostProjectId = String(nextId);
          } else {
            const err = squashAtomCommandFailure(res);
            console.warn("Could not auto-register native T3 project:", err);
          }
        }
      }

      // Optionally register primary repo in t3-sentinel for InstaBox Ambassador
      let sentinelProjectName: string | null = null;
      const primaryRepo = provisioned.repos[0]?.repo ?? selectedRepos[0]?.repo ?? null;
      if (registerOnSentinel && primaryRepo) {
        try {
          const reg = await registerSentinelProject({
            name: slug,
            repo: primaryRepo,
            size: defaultVmSize,
          });
          if (reg.ok) sentinelProjectName = reg.name;
        } catch {
          // Non-fatal: user can sync to Sentinel later from Environment tab
        }
      }

      const now = Date.now();
      const config: ProjectWorkspaceConfig = {
        slug,
        name: trimmedName,
        icon,
        color,
        rootPath: provisioned.rootPath,
        hostProjectId,
        sentinelProjectName,
        defaultTarget,
        defaultVmSize,
        instructions: "",
        goal: goal.trim(),
        knowledgeRefs: [],
        repos: provisioned.repos,
        createdAtMs: now,
        updatedAtMs: now,
      };
      upsertProjectConfig(config);
      setName("");
      setGoal("");
      setSelectedRepos([]);
      setBrowsingDirs(false);
      close();
      openProjects(config.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project workspace");
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-4"
      onClick={() => {
        if (!submitting) close();
      }}
    >
      <div
        role="dialog"
        aria-label="New Project Workspace"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span
              className="flex size-8 items-center justify-center rounded-lg text-white"
              style={{ backgroundColor: color }}
            >
              <ProjectIconGlyph iconId={icon} className="size-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">New Project Workspace</h2>
              <p className="text-2xs text-muted-foreground">
                Deterministic zero-LLM clone on Silver Falcon + optional InstaBox Ambassador sync
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={close}
            className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="Close"
          >
            <XIcon className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {error ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          ) : null}

          {/* Name, Icon, Color */}
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="block">
              <span className="text-xs font-medium">Project name</span>
              <input
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Revenue Ops, T3 Fleet, Android Agent"
                className="mt-1 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-3 text-sm outline-none focus:border-(--summit-accent)"
              />
            </label>
            <div>
              <span className="block text-xs font-medium">Color</span>
              <div className="mt-1.5 flex items-center gap-1.5">
                {PROJECT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={cn(
                      "size-6 rounded-full transition-transform",
                      color === c && "scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-popover",
                    )}
                    style={{ backgroundColor: c }}
                    aria-label={`Color ${c}`}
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
                  onClick={() => setIcon(opt.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    icon === opt.id
                      ? "border-(--summit-accent) bg-(--summit-soft) text-(--summit-accent)"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  <opt.Icon className="size-3.5" />
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Parent directory on Silver Falcon */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">Parent directory on Silver Falcon</span>
              <button
                type="button"
                onClick={() =>
                  browsingDirs ? setBrowsingDirs(false) : void browseDir(parentDir)
                }
                className="inline-flex items-center gap-1 text-2xs font-medium text-(--summit-accent) hover:underline"
              >
                <FolderOpenIcon className="size-3" />
                {browsingDirs ? "Hide browser" : "Browse folders"}
              </button>
            </div>
            <input
              type="text"
              value={parentDir}
              onChange={(e) => setParentDir(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-3 font-mono text-xs outline-none focus:border-(--summit-accent)"
            />
            <p className="mt-1 font-mono text-2xs text-muted-foreground">
              Creates: <span className="text-foreground">{fullRootPreview}</span>
            </p>

            {browsingDirs && dirListing ? (
              <div className="mt-2 rounded-xl border border-border bg-card p-2">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                  <span className="truncate font-mono">{dirListing.path}</span>
                  {dirListing.parent ? (
                    <button
                      type="button"
                      onClick={() => void browseDir(dirListing.parent!)}
                      className="shrink-0 rounded px-1.5 py-0.5 font-medium text-foreground hover:bg-accent"
                    >
                      Up ..
                    </button>
                  ) : null}
                </div>
                <div className="grid max-h-36 grid-cols-2 gap-1 overflow-y-auto sm:grid-cols-3">
                  {dirListing.dirs.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() =>
                        void browseDir(`${dirListing.path.replace(/\/+$/, "")}/${d}`)
                      }
                      className="flex items-center gap-1.5 truncate rounded-md px-2 py-1 text-left text-xs hover:bg-accent"
                    >
                      <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{d}</span>
                    </button>
                  ))}
                  {dirListing.dirs.length === 0 ? (
                    <span className="col-span-full px-2 py-1 text-2xs text-muted-foreground">
                      No subdirectories
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>

          {/* Multi-repo GitHub Picker */}
          <div className="space-y-2 rounded-xl border border-border bg-card/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">Repositories to clone (optional)</span>
              <span className="text-2xs text-muted-foreground">
                {selectedRepos.length} selected · cloned into {slug || "<slug>"}/&lt;repo&gt;
              </span>
            </div>

            {selectedRepos.length > 0 ? (
              <div className="space-y-1.5">
                {selectedRepos.map((item) => (
                  <div
                    key={item.repo}
                    className="flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
                  >
                    <GitBranchIcon className="size-3.5 shrink-0 text-emerald-500" />
                    <span className="min-w-0 flex-1 truncate font-mono font-medium">
                      {item.repo}
                    </span>
                    <input
                      type="text"
                      value={item.branch}
                      onChange={(e) =>
                        setSelectedRepos((prev) =>
                          prev.map((r) =>
                            r.repo === item.repo ? { ...r, branch: e.target.value } : r,
                          ),
                        )
                      }
                      placeholder="default branch"
                      className="h-6 w-28 rounded border border-border bg-card px-1.5 font-mono text-2xs outline-none focus:border-(--summit-accent)"
                    />
                    <button
                      type="button"
                      onClick={() => toggleRepo(item.repo)}
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={`Remove ${item.repo}`}
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex gap-1.5">
              <label className="relative min-w-0 flex-1">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={repoQuery}
                  onChange={(e) => setRepoQuery(e.target.value)}
                  placeholder="Filter your GitHub repos…"
                  className="h-8 w-full rounded-lg border border-border bg-(--summit-field) pr-2 pl-8 text-xs outline-none focus:border-(--summit-accent)"
                />
              </label>
              <input
                type="text"
                value={manualRepo}
                onChange={(e) => setManualRepo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addManualRepo();
                  }
                }}
                placeholder="owner/repo"
                className="h-8 w-40 rounded-lg border border-border bg-(--summit-field) px-2.5 font-mono text-xs outline-none focus:border-(--summit-accent)"
              />
              <button
                type="button"
                onClick={addManualRepo}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium hover:bg-accent"
              >
                <PlusIcon className="size-3.5" />
                Add
              </button>
            </div>

            {loadingRepos ? (
              <div className="flex items-center gap-2 py-2 text-2xs text-muted-foreground">
                <Loader2Icon className="size-3.5 animate-spin" />
                Loading GitHub repositories from Silver Falcon…
              </div>
            ) : filteredGhRepos.length > 0 ? (
              <div className="grid max-h-40 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                {filteredGhRepos.map((r) => {
                  const picked = selectedRepos.some(
                    (s) => s.repo.toLowerCase() === r.fullName.toLowerCase(),
                  );
                  return (
                    <button
                      key={r.fullName}
                      type="button"
                      onClick={() => toggleRepo(r.fullName, r.defaultBranch)}
                      className={cn(
                        "flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors",
                        picked
                          ? "border-emerald-500/50 bg-emerald-500/10 text-foreground"
                          : "border-border/70 bg-background hover:bg-accent",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-4 shrink-0 items-center justify-center rounded border",
                          picked
                            ? "border-emerald-500 bg-emerald-500 text-white"
                            : "border-border",
                        )}
                      >
                        {picked ? <CheckIcon className="size-3" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-mono font-medium">{r.fullName}</span>
                        {r.description ? (
                          <span className="block truncate text-2xs text-muted-foreground">
                            {r.description}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Execution Target & InstaBox Defaults */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-medium">Default execution target</span>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setDefaultTarget("host")}
                  className={cn(
                    "flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors",
                    defaultTarget === "host"
                      ? "border-(--summit-accent) bg-(--summit-soft) text-(--summit-accent)"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  <MonitorIcon className="size-3.5" />
                  Silver Falcon
                </button>
                <button
                  type="button"
                  onClick={() => setDefaultTarget("instabox")}
                  className={cn(
                    "flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors",
                    defaultTarget === "instabox"
                      ? "border-(--summit-accent) bg-(--summit-soft) text-(--summit-accent)"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  <CloudIcon className="size-3.5" />
                  InstaBox VM
                </button>
              </div>
            </div>
            <label className="block">
              <span className="text-xs font-medium">Default InstaBox VM size</span>
              <select
                value={defaultVmSize}
                onChange={(e) => setDefaultVmSize(e.target.value as InstaBoxVmSize)}
                className="mt-1.5 h-9 w-full rounded-lg border border-border bg-(--summit-field) px-2.5 text-xs outline-none focus:border-(--summit-accent)"
              >
                {VM_SIZES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selectedRepos.length > 0 ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
              <input
                type="checkbox"
                checked={registerOnSentinel}
                onChange={(e) => setRegisterOnSentinel(e.target.checked)}
                className="size-4 accent-primary"
              />
              Register primary repo ({selectedRepos[0]?.repo}) on InstaBox Ambassador automatically
            </label>
          ) : null}

          <label className="block">
            <span className="text-xs font-medium">Initial goal (written to MEMORY.md)</span>
            <textarea
              rows={2}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="What are we shipping or maintaining in this project?"
              className="mt-1 w-full rounded-lg border border-border bg-(--summit-field) px-3 py-2 text-xs outline-none focus:border-(--summit-accent)"
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <button
            type="button"
            disabled={submitting}
            onClick={close}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || !slug}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2Icon className="size-3.5 animate-spin" />
                Provisioning…
              </>
            ) : (
              <>
                <FolderPlusIcon className="size-3.5" />
                Create &amp; Clone
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
