export type CustomThreadStatus = "working" | "idle" | "settled" | "archived";
export type CustomSidebarMode = "groups" | "projects" | "environments" | "stock";
/** Two-line thread rows, or one line each for long lists. */
export type SummitDensity = "comfortable" | "compact";
export type TimeWindowFilter = "all" | "1h" | "6h" | "24h" | "7d" | "custom";
export type TimeDirection = "within" | "older";
export type HomeWindow = "6h" | "24h" | "3d" | "all";
export type ProjectHubTab = "threads" | "general" | "memory" | "environment" | "usage";
export type AmpSidebarFilter = "all" | "exclude" | "only";
export type AmpSurfaceTab = "home" | "threads" | "activity" | "projects";
export type CustomSurface =
  | { kind: "chat" }
  | { kind: "home" }
  | { kind: "projects"; projectSlug?: string | null; tab?: ProjectHubTab }
  | { kind: "space"; groupId: string }
  | { kind: "swarm"; swarmId: string | null }
  | { kind: "amp"; tab?: AmpSurfaceTab; threadId?: string | null }
  | { kind: "bifrost" };

export type ProjectExecutionTarget = "host" | "instabox";
export type InstaBoxVmSize = "2cpu-4gb" | "4cpu-8gb" | "8cpu-16gb" | "16cpu-32gb";

export interface ProjectRepoRef {
  /** GitHub full name ("owner/repo") or clone URL. */
  repo: string;
  /** Local subdirectory name inside `<projectRoot>`. */
  dirName: string;
  branch?: string | undefined;
}

export interface ProjectWorkspaceConfig {
  slug: string;
  name: string;
  icon: string;
  color: string;
  /** Absolute folder path on Silver Falcon (e.g. `/home/yash/Project Workspace/my-app`). */
  rootPath: string;
  /** Matched native T3 project ID on Silver Falcon (when registered). */
  hostProjectId?: string | null;
  /** Matched Sentinel dynamic project name on InstaBox Ambassador (when linked). */
  sentinelProjectName?: string | null;
  /** Default execution target for new threads in this project. */
  defaultTarget: ProjectExecutionTarget;
  /** Default InstaBox VM size when launching on InstaBox Ambassador. */
  defaultVmSize: InstaBoxVmSize;
  /** Default model favorite alias (or provider/model hint) for planning/lead turns. */
  defaultLeadAlias?: string | undefined;
  /** Default model favorite alias for execution/worker turns. */
  defaultWorkerAlias?: string | undefined;
  /** Project instructions (up to 32k chars) auto-attached when launching threads from this project. */
  instructions: string;
  /** High-level project goal shown in Memory tab and attached to new threads. */
  goal: string;
  /** Pinned shared Executor Knowledge card IDs or Notion URLs for turn-1 recall. */
  knowledgeRefs: string[];
  repos: ProjectRepoRef[];
  createdAtMs: number;
  updatedAtMs: number;
}

export type CustomThreadLinkKind = "branch" | "related";

export interface CustomThreadLink {
  id: string;
  fromKey: string; // `${environmentId}:${threadId}`
  toKey: string; // `${environmentId}:${threadId}`
  kind: CustomThreadLinkKind;
  label?: string;
  createdAtMs: number;
}

export interface CustomEnvironmentItem {
  id: string;
  label: string;
  device: string;
  connected: boolean;
  isPrimary?: boolean;
  isDemo?: boolean;
}

export interface CustomThreadItem {
  key: string; // `${environmentId}:${threadId}`
  id: string;
  environmentId: string;
  environmentLabel: string;
  deviceLabel: string;
  projectId: string;
  projectName: string;
  title: string;
  branch: string | null;
  cwd?: string | null;
  status: CustomThreadStatus;
  hasPendingApproval: boolean;
  pinned: boolean;
  updatedAtMs: number;
  nativeParentKey: string | null;
  providerInstanceId?: string | null;
  activeProviderThreadId?: string | null;
  modelSlug?: string | null;
  isDemo?: boolean;
  /** True when this thread is surfaced from Amp Cloud/API v2 rather than T3's local SQLite store. */
  isAmpExternal?: boolean;
  /** Canonical Amp `T-...` thread ID (set on both external Amp threads and cross-linked T3 ACP threads). */
  ampThreadId?: string | null;
  /** Amp execution target (`orb` vs `local`) when known. */
  ampExecutor?: "orb" | "local" | null;
  /** Optional 1-line subtitle (e.g. Orb status or latest summary). */
  ampSubtitle?: string | null;
  /** Native Amp thread labels. */
  ampLabels?: string[];
}

export interface CustomGroup {
  id: string;
  name: string;
  color: string;
  /** Optional Lucide icon key for group badges on the Sidebar & Space view. */
  icon?: string;
  collapsed?: boolean;
  /** Optional parent group id for 1-level subgroup nesting (null/undefined = top-level group). */
  parentGroupId?: string | null;
  memberThreadKeys: string[];
  /** Case-insensitive title substrings (or /regex/) that auto-route unmatched threads into this group. */
  autoMatchPatterns?: string[];
}

export interface CustomLabel {
  id: string;
  name: string;
  color: string;
}

export interface CustomSidebarFilters {
  query: string;
  environmentIds: string[]; // empty = all
  projectIds: string[]; // empty = all
  groupIds: string[]; // empty = all; may contain "ungrouped" or group ids
  labelIds: string[]; // empty = all
  statuses: CustomThreadStatus[]; // empty = all
  timeWindow: TimeWindowFilter;
  timeDirection: TimeDirection;
  customHours: string; // e.g. "3", "12", "30m", "3d"
  /** Filter Amp threads (both native ACP and surfaced external Amp threads): all | exclude | only. */
  ampScope?: AmpSidebarFilter;
}

export interface SavedFilterLens {
  id: string;
  name: string;
  filters: CustomSidebarFilters;
}
