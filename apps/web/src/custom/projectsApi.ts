import type { InstaBoxVmSize, ProjectRepoRef } from "./types";
import { getSidecarBaseUrl } from "./useWorkspaceSync";

export interface ProjectsFsDefaults {
  homeDir: string;
  defaultParentDir: string;
  hostLabel: string;
  sentinelControlUrl: string;
}

export interface DirectoryListing {
  path: string;
  parent: string | null;
  dirs: string[];
}

export interface GitHubRepoSummary {
  fullName: string;
  description: string;
  defaultBranch: string;
  isPrivate: boolean;
  updatedAt: string;
}

export interface RepoGitStatus {
  dirName: string;
  path: string;
  repo: string;
  branch: string;
  dirty: boolean;
  changedFiles: number;
  lastCommit: string;
}

export interface ProvisionProjectResponse {
  ok: boolean;
  rootPath: string;
  repos: ProjectRepoRef[];
  warnings?: string[];
}

export interface SentinelStatusSummary {
  reachable: boolean;
  hubLabel?: string;
  defaultSize?: string;
  activeSandboxes?: number;
  maxSandboxes?: number;
  projects?: Record<string, { repo?: string; size?: string }>;
  controlUrl?: string;
  error?: string;
}

function apiUrl(path: string): string {
  return `${getSidecarBaseUrl()}${path}`;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON response
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function slugifyProjectName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export async function fetchProjectsDefaults(): Promise<ProjectsFsDefaults> {
  try {
    return await fetchJson<ProjectsFsDefaults>("/api/projects-fs/defaults");
  } catch {
    return {
      homeDir: "/home/yash",
      defaultParentDir: "/home/yash/Project Workspace",
      hostLabel: "silver-falcon",
      sentinelControlUrl: "https://instabox-sf-ctrl.laggingway.com",
    };
  }
}

export async function listHostDirectories(path?: string): Promise<DirectoryListing> {
  const qs = path ? `?path=${encodeURIComponent(path)}` : "";
  return fetchJson<DirectoryListing>(`/api/projects-fs/dirs${qs}`);
}

export async function searchGitHubRepos(query = ""): Promise<GitHubRepoSummary[]> {
  const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  const data = await fetchJson<{ repos: GitHubRepoSummary[] }>(
    `/api/projects-fs/github-repos${qs}`,
  );
  return Array.isArray(data.repos) ? data.repos : [];
}

export async function provisionProjectWorkspace(input: {
  parentDir: string;
  slug: string;
  name: string;
  goal?: string;
  repos: Array<{ repo: string; branch?: string }>;
}): Promise<ProvisionProjectResponse> {
  return fetchJson<ProvisionProjectResponse>("/api/projects-fs/provision", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function fetchProjectReposStatus(rootPath: string): Promise<RepoGitStatus[]> {
  const data = await fetchJson<{ repos: RepoGitStatus[] }>(
    `/api/projects-fs/status?rootPath=${encodeURIComponent(rootPath)}`,
  );
  return Array.isArray(data.repos) ? data.repos : [];
}

export async function addRepoToProject(input: {
  rootPath: string;
  repo: string;
  branch?: string;
}): Promise<{ ok: boolean; repo: ProjectRepoRef }> {
  return fetchJson<{ ok: boolean; repo: ProjectRepoRef }>("/api/projects-fs/add-repo", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function fetchAllProjectRepos(rootPath: string): Promise<{
  ok: boolean;
  results: Array<{ dirName: string; ok: boolean; message: string }>;
}> {
  return fetchJson("/api/projects-fs/fetch-all", {
    method: "POST",
    body: JSON.stringify({ rootPath }),
  });
}

export async function readProjectMemory(rootPath: string): Promise<string> {
  const data = await fetchJson<{ content: string }>(
    `/api/projects-fs/memory?rootPath=${encodeURIComponent(rootPath)}`,
  );
  return typeof data.content === "string" ? data.content : "";
}

export async function writeProjectMemory(rootPath: string, content: string): Promise<void> {
  await fetchJson("/api/projects-fs/memory", {
    method: "PUT",
    body: JSON.stringify({ rootPath, content }),
  });
}

export async function appendProjectMemoryNote(rootPath: string, note: string): Promise<string> {
  const data = await fetchJson<{ content: string }>("/api/projects-fs/memory/append", {
    method: "POST",
    body: JSON.stringify({ rootPath, note }),
  });
  return typeof data.content === "string" ? data.content : "";
}

export async function fetchSentinelStatus(): Promise<SentinelStatusSummary> {
  try {
    return await fetchJson<SentinelStatusSummary>("/api/sentinel/status");
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : "Sentinel bridge unreachable",
      controlUrl: "https://instabox-sf-ctrl.laggingway.com",
    };
  }
}

export async function registerSentinelProject(input: {
  name: string;
  repo: string;
  size: InstaBoxVmSize;
}): Promise<{ ok: boolean; name: string }> {
  return fetchJson<{ ok: boolean; name: string }>("/api/sentinel/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function reserveSentinelThreadSize(
  threadId: string,
  size: InstaBoxVmSize,
): Promise<{ ok: boolean; threadId: string; size: InstaBoxVmSize }> {
  return fetchJson<{ ok: boolean; threadId: string; size: InstaBoxVmSize }>(
    "/api/sentinel/thread-size",
    {
      method: "POST",
      body: JSON.stringify({ threadId, size }),
    },
  );
}

export interface BifrostUsageWindow {
  id: string;
  kind: "session" | "weekly" | "monthly" | "other";
  label: string;
  usedPercent: number;
  resetsAt?: string;
  detail?: string;
}

export interface BifrostProviderBalance {
  amount: number;
  currency: string;
  total?: number;
  used?: number;
  pending?: number;
  reserved?: number;
  unitAmount?: number;
  unitLabel?: string;
  granted?: number;
  toppedUp?: number;
  paid?: number;
  trial?: number;
  bonus?: number;
}

export interface BifrostProviderSpendWindow {
  requests: number;
  promptTokens?: number;
  completionTokens?: number;
  cachedReadTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface BifrostProviderUsageRow {
  id: string;
  name: string;
  upstreamSupported: boolean;
  status: string;
  plan?: string | null;
  windows: BifrostUsageWindow[];
  balance?: BifrostProviderBalance | null;
  checkedAt: string;
  stale: boolean;
  warning?: string;
  error?: string;
  lastError?: string;
  meta?: Record<string, unknown>;
  gatewaySpend?: {
    "24h"?: BifrostProviderSpendWindow | null;
    "7d"?: BifrostProviderSpendWindow | null;
    "30d"?: BifrostProviderSpendWindow | null;
  };
}

export interface BifrostUsageResponse {
  ok: boolean;
  version: number;
  checkedAt: string;
  stale?: boolean;
  lastError?: string;
  virtualKey: {
    id?: string | null;
    name?: string | null;
    authorizedProviderCount: number;
    budgets: unknown[];
    rateLimits: unknown[];
  };
  gatewayTotals: {
    "24h": BifrostProviderSpendWindow;
    "7d": BifrostProviderSpendWindow;
    "30d": BifrostProviderSpendWindow;
  };
  providers: BifrostProviderUsageRow[];
}

export async function triggerBifrostSync(): Promise<{ ok: boolean; output: string }> {
  return fetchJson<{ ok: boolean; output: string }>("/api/bifrost/sync", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function fetchBifrostUsage(forceRefresh = false): Promise<BifrostUsageResponse> {
  const qs = forceRefresh ? "?refresh=1" : "";
  return fetchJson<BifrostUsageResponse>(`/api/bifrost/usage${qs}`);
}

export function buildProjectStarterPreamble(input: {
  name: string;
  rootPath: string;
  goal: string;
  instructions: string;
  knowledgeRefs: string[];
  memoryExcerpt?: string;
  userPrompt: string;
}): string {
  const sections: string[] = [];
  sections.push(`[PROJECT CONTEXT: ${input.name}]`);
  sections.push(`Workspace root: ${input.rootPath}`);
  if (input.goal.trim()) sections.push(`Goal: ${input.goal.trim()}`);
  if (input.instructions.trim()) {
    sections.push(`Instructions:\n${input.instructions.trim()}`);
  }
  if (input.memoryExcerpt?.trim()) {
    sections.push(`Project Memory (MEMORY.md):\n${input.memoryExcerpt.trim().slice(0, 3000)}`);
  }
  if (input.knowledgeRefs.length > 0) {
    sections.push(
      `Pinned Shared Knowledge / Docs (recall on turn 1 if relevant):\n${input.knowledgeRefs
        .map((r) => `- ${r}`)
        .join("\n")}`,
    );
  }
  const header = sections.join("\n\n");
  if (!input.userPrompt.trim()) return header;
  return `${header}\n\n---\n\n${input.userPrompt.trim()}`;
}
