import { create } from "zustand";
import { persist } from "zustand/middleware";

import {
  clampLaneCap,
  DEFAULT_SWARM_PRESETS,
  normalizeSharedLaneLimits,
  normalizeSwarmPresets,
  normalizeSwarmRooms,
  providerModelKey,
  type SwarmContextRef,
  type SwarmPreset,
  type SwarmRoom,
} from "./swarmEngine";
import { DEFAULT_CUSTOM_FILTERS, normalizeFilters } from "./filterUtils";
import type {
  AmpSurfaceTab,
  CustomGroup,
  CustomLabel,
  CustomSidebarFilters,
  CustomSidebarMode,
  CustomSurface,
  CustomThreadItem,
  CustomThreadLink,
  CustomThreadLinkKind,
  CustomThreadStatus,
  HomeWindow,
  ProjectHubTab,
  ProjectWorkspaceConfig,
  SavedFilterLens,
  SummitDensity,
} from "./types";

const GROUP_COLORS = ["#0284c7", "#7c3aed", "#059669", "#d97706", "#e11d48", "#0d9488"];

export const DEFAULT_FILTERS: CustomSidebarFilters = { ...DEFAULT_CUSTOM_FILTERS };

const INITIAL_LENSES: SavedFilterLens[] = [
  {
    id: "lens-active",
    name: "Active",
    filters: { ...DEFAULT_FILTERS, statuses: ["working", "idle"] },
  },
  {
    id: "lens-triage",
    name: "Working",
    filters: { ...DEFAULT_FILTERS, statuses: ["working"] },
  },
  {
    id: "lens-6h",
    name: "Last 6h",
    filters: { ...DEFAULT_FILTERS, timeWindow: "6h" },
  },
  {
    id: "lens-settled",
    name: "Settled",
    filters: { ...DEFAULT_FILTERS, statuses: ["settled"] },
  },
];

const INITIAL_GROUP_NOTES: Record<string, string> = {};

export interface FavoriteModelPreset {
  alias?: string;
  options?: Array<{ id: string; value: string | boolean }>;
  effortHint?: string;
}

const LEGACY_DEMO_GROUP_IDS = new Set([
  "grp-custom-frontend",
  "grp-wyrdwerk-ops",
  "grp-omarchy",
]);

const LEGACY_DEMO_LABEL_IDS = new Set([
  "lbl-deploy",
  "lbl-ci",
  "lbl-experiment",
  "lbl-readonly",
  "lbl-ops",
]);

function stripLegacyDemoGroups(groups: unknown): CustomGroup[] {
  if (!Array.isArray(groups)) return [];
  return (groups as CustomGroup[]).filter((g) => {
    if (!g || typeof g !== "object") return false;
    if (!LEGACY_DEMO_GROUP_IDS.has(g.id)) return true;
    const realMembers = (g.memberThreadKeys ?? []).filter((k) => !String(k).startsWith("demo-"));
    return realMembers.length > 0;
  });
}

function stripLegacyDemoLabels(
  labels: unknown,
  threadLabels: Record<string, string[]>,
): CustomLabel[] {
  if (!Array.isArray(labels)) return [];
  const usedByReal = new Set<string>();
  for (const [key, ids] of Object.entries(threadLabels)) {
    if (key.startsWith("demo-")) continue;
    for (const id of ids ?? []) usedByReal.add(id);
  }
  return (labels as CustomLabel[]).filter(
    (l) => l && (!LEGACY_DEMO_LABEL_IDS.has(l.id) || usedByReal.has(l.id)),
  );
}

function stripDemoThreadLabels(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, string[]>)) {
    if (!k.startsWith("demo-") && Array.isArray(v)) out[k] = v;
  }
  return out;
}

function normalizeProjectConfigs(value: unknown): ProjectWorkspaceConfig[] {
  if (!Array.isArray(value)) return [];
  const out: ProjectWorkspaceConfig[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Partial<ProjectWorkspaceConfig>;
    const slug = typeof obj.slug === "string" ? obj.slug.trim() : "";
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    const rootPath = typeof obj.rootPath === "string" ? obj.rootPath.trim() : "";
    if (!slug || !name || !rootPath || seen.has(slug)) continue;
    seen.add(slug);
    out.push({
      slug,
      name,
      icon: typeof obj.icon === "string" && obj.icon ? obj.icon : "folder",
      color: typeof obj.color === "string" && obj.color ? obj.color : "#059669",
      rootPath,
      hostProjectId: typeof obj.hostProjectId === "string" ? obj.hostProjectId : null,
      sentinelProjectName:
        typeof obj.sentinelProjectName === "string" ? obj.sentinelProjectName : null,
      defaultTarget: obj.defaultTarget === "instabox" ? "instabox" : "host",
      defaultVmSize:
        obj.defaultVmSize === "2cpu-4gb" ||
        obj.defaultVmSize === "4cpu-8gb" ||
        obj.defaultVmSize === "8cpu-16gb" ||
        obj.defaultVmSize === "16cpu-32gb"
          ? obj.defaultVmSize
          : "2cpu-4gb",
      ...(typeof obj.defaultLeadAlias === "string" && obj.defaultLeadAlias.trim()
        ? { defaultLeadAlias: obj.defaultLeadAlias.trim() }
        : {}),
      ...(typeof obj.defaultWorkerAlias === "string" && obj.defaultWorkerAlias.trim()
        ? { defaultWorkerAlias: obj.defaultWorkerAlias.trim() }
        : {}),
      instructions: typeof obj.instructions === "string" ? obj.instructions.slice(0, 32_000) : "",
      goal: typeof obj.goal === "string" ? obj.goal.slice(0, 2_000) : "",
      knowledgeRefs: Array.isArray(obj.knowledgeRefs)
        ? obj.knowledgeRefs.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
        : [],
      repos: Array.isArray(obj.repos)
        ? obj.repos
            .filter(
              (r): r is { repo: string; dirName: string; branch?: string } =>
                Boolean(r && typeof r.repo === "string" && typeof r.dirName === "string"),
            )
            .map((r) => ({
              repo: r.repo.trim(),
              dirName: r.dirName.trim(),
              ...(typeof r.branch === "string" && r.branch.trim()
                ? { branch: r.branch.trim() }
                : {}),
            }))
        : [],
      createdAtMs: typeof obj.createdAtMs === "number" ? obj.createdAtMs : Date.now(),
      updatedAtMs: typeof obj.updatedAtMs === "number" ? obj.updatedAtMs : Date.now(),
    });
  }
  return out;
}

interface CustomWorkspaceState {
  sidebarMode: CustomSidebarMode;
  summitDensity: SummitDensity;
  demoMode: boolean;
  filtersExpanded: boolean;
  zenMode: boolean;
  customModelPickerEnabled: boolean;
  showExternalAmpInSidebar: boolean;
  favoritePresets: Record<string, FavoriteModelPreset>;
  activeSurface: CustomSurface;
  homeWindow: HomeWindow;
  groupContextPickerOpen: boolean;
  groupContextPickerGroupId: string | null;
  projectCreateModalOpen: boolean;
  projectConfigs: ProjectWorkspaceConfig[];
  swarmLaunchModalOpen: boolean;
  swarmLaunchGroupId: string | null;
  swarmLaunchProjectSlug: string | null;
  swarmLaunchContextRefs: SwarmContextRef[];
  swarmLaunchGroupNote: string | null;
  swarmPresets: SwarmPreset[];
  swarms: SwarmRoom[];
  sharedSwarmLaneLimits: Record<string, number>;
  pendingNewGroupId: string | null;
  pendingAttachGroupId: string | null;
  openTabKeys: string[];
  activeTabKey: string | null;
  spaceScopedTabs: boolean;
  savedLenses: SavedFilterLens[];
  groupNotes: Record<string, string>;
  openGroupNotes: Record<string, boolean>;
  pendingNewChildParentKey: string | null;
  selectedDemoThreadKey: string | null;
  filters: CustomSidebarFilters;
  groups: CustomGroup[];
  labels: CustomLabel[];
  threadLabels: Record<string, string[]>;
  parentByThreadKey: Record<string, string>;
  threadLinks: CustomThreadLink[];
  collapsedParents: Record<string, boolean>;
  /** Parent thread keys explicitly expanded in the sidebar (all parents start collapsed by default). */
  expandedParents: Record<string, boolean>;
  collapsedSections: Record<string, boolean>;
  pinnedOverrides: Record<string, boolean>;
  demoThreads: CustomThreadItem[];

  setSidebarMode: (mode: CustomSidebarMode) => void;
  setSummitDensity: (density: SummitDensity) => void;
  setDemoMode: (enabled: boolean) => void;
  setFiltersExpanded: (expanded: boolean) => void;
  setZenMode: (enabled: boolean) => void;
  setCustomModelPickerEnabled: (enabled: boolean) => void;
  setShowExternalAmpInSidebar: (enabled: boolean) => void;
  setFavoritePreset: (modelKey: string, patch: FavoriteModelPreset | null) => void;
  setActiveSurface: (surface: CustomSurface) => void;
  openHome: () => void;
  openProjects: (projectSlug?: string | null, tab?: ProjectHubTab) => void;
  openAmp: (opts?: { tab?: AmpSurfaceTab; threadId?: string | null }) => void;
  openBifrost: () => void;
  openProjectCreateModal: () => void;
  closeProjectCreateModal: () => void;
  upsertProjectConfig: (config: ProjectWorkspaceConfig) => void;
  deleteProjectConfig: (slug: string) => void;
  openSpace: (groupId: string) => void;
  openSwarm: (swarmId?: string | null) => void;
  openSwarmOverview: () => void;
  openSwarmLaunchModal: (opts?: {
    groupId?: string | null;
    projectSlug?: string | null;
    contextRefs?: SwarmContextRef[];
    groupNote?: string | null;
  }) => void;
  closeSwarmLaunchModal: () => void;
  saveSwarmPreset: (preset: SwarmPreset) => void;
  deleteSwarmPreset: (presetId: string) => void;
  setSharedSwarmLaneLimit: (providerInstanceId: string, model: string, cap: number) => void;
  createSwarmRoom: (room: SwarmRoom) => void;
  updateSwarmRoom: (swarmId: string, updater: (room: SwarmRoom) => SwarmRoom) => void;
  archiveSwarmRoom: (swarmId: string, archived?: boolean) => void;
  deleteSwarmRoom: (swarmId: string) => void;
  closeSurface: () => void;
  setHomeWindow: (window: HomeWindow) => void;
  openGroupContextPicker: (groupId?: string | null) => void;
  closeGroupContextPicker: () => void;
  setPendingNewGroup: (groupId: string | null, attachContext?: boolean) => void;
  openTab: (threadKey: string) => void;
  closeTab: (threadKey: string) => void;
  setActiveTabKey: (threadKey: string | null) => void;
  setSpaceScopedTabs: (scoped: boolean) => void;
  saveCurrentAsLens: (name: string) => void;
  applyLens: (lensId: string) => void;
  deleteLens: (lensId: string) => void;
  setGroupNote: (groupId: string, note: string) => void;
  toggleGroupNoteOpen: (groupId: string) => void;
  setPendingNewChildParentKey: (parentKey: string | null) => void;
  setSelectedDemoThreadKey: (key: string | null) => void;
  setFilter: <K extends keyof CustomSidebarFilters>(
    key: K,
    value: CustomSidebarFilters[K],
  ) => void;
  toggleArrayFilter: (
    key: "environmentIds" | "projectIds" | "groupIds" | "labelIds",
    id: string,
  ) => void;
  toggleStatusFilter: (status: CustomThreadStatus) => void;
  setCustomHours: (raw: string) => void;
  resetFilters: () => void;

  createGroup: (
    name: string,
    parentGroupId?: string | null,
    options?: { color?: string; icon?: string },
  ) => string;
  updateGroupAppearance: (
    groupId: string,
    patch: { name?: string; color?: string; icon?: string | null },
  ) => void;
  deleteGroup: (groupId: string) => void;
  toggleGroupCollapsed: (groupId: string) => void;
  reorderGroup: (fromId: string, toId: string) => void;
  moveGroup: (groupId: string, delta: -1 | 1) => void;
  setGroupParent: (groupId: string, parentGroupId: string | null) => void;
  setGroupAutoPatterns: (groupId: string, patterns: string[]) => void;
  assignThreadToGroup: (threadKey: string, groupId: string | null) => void;
  assignThreadsToGroup: (threadKeys: readonly string[], groupId: string | null) => void;

  createLabel: (name: string, color?: string) => string;
  toggleThreadLabel: (threadKey: string, labelId: string) => void;

  setThreadParent: (childKey: string, parentKey: string | null) => void;
  addThreadLink: (
    fromKey: string,
    toKey: string,
    kind: CustomThreadLinkKind,
    label?: string,
  ) => void;
  removeThreadLink: (linkId: string) => void;
  removeThreadLinksBetween: (keyA: string, keyB: string) => void;
  toggleParentCollapsed: (parentKey: string) => void;
  collapseAllParents: () => void;
  toggleSectionCollapsed: (sectionKey: string) => void;
  setAllSectionsCollapsed: (keys: string[], collapsed: boolean) => void;
  togglePinOverride: (threadKey: string, currentPinned: boolean) => void;

  createDemoThread: (opts: {
    title: string;
    parentKey?: string | null;
    groupId?: string | null;
    environmentId?: string;
  }) => string;
  cycleDemoThreadStatus: (threadKey: string) => void;

  exportConfigJson: () => string;
  importConfigJson: (raw: string) => boolean;
}

export const useCustomWorkspaceStore = create<CustomWorkspaceState>()(
  persist(
    (set, get) => ({
      sidebarMode: "projects",
      summitDensity: "comfortable",
      demoMode: false,
      filtersExpanded: false,
      zenMode: false,
      customModelPickerEnabled: true,
      showExternalAmpInSidebar: true,
      favoritePresets: {},
      activeSurface: { kind: "chat" },
      homeWindow: "24h",
      groupContextPickerOpen: false,
      groupContextPickerGroupId: null,
      projectCreateModalOpen: false,
      projectConfigs: [],
      swarmLaunchModalOpen: false,
      swarmLaunchGroupId: null,
      swarmLaunchProjectSlug: null,
      swarmLaunchContextRefs: [],
      swarmLaunchGroupNote: null,
      swarmPresets: DEFAULT_SWARM_PRESETS,
      swarms: [],
      sharedSwarmLaneLimits: {},
      pendingNewGroupId: null,
      pendingAttachGroupId: null,
      openTabKeys: [],
      activeTabKey: null,
      spaceScopedTabs: false,
      savedLenses: INITIAL_LENSES,
      groupNotes: INITIAL_GROUP_NOTES,
      openGroupNotes: {},
      pendingNewChildParentKey: null,
      selectedDemoThreadKey: null,
      filters: { ...DEFAULT_FILTERS },
      groups: [],
      labels: [],
      threadLabels: {},
      parentByThreadKey: {},
      threadLinks: [],
      collapsedParents: {},
      expandedParents: {},
      collapsedSections: {},
      pinnedOverrides: {},
      demoThreads: [],

      setSidebarMode: (sidebarMode) => set({ sidebarMode }),
      setSummitDensity: (summitDensity) => set({ summitDensity }),
      setDemoMode: (demoMode) => set({ demoMode }),
      setFiltersExpanded: (filtersExpanded) => set({ filtersExpanded }),
      setZenMode: (zenMode) => set({ zenMode }),
      setCustomModelPickerEnabled: (customModelPickerEnabled) =>
        set({ customModelPickerEnabled }),
      setShowExternalAmpInSidebar: (showExternalAmpInSidebar) =>
        set({ showExternalAmpInSidebar }),
      setFavoritePreset: (modelKey, patch) =>
        set((state) => {
          const next = { ...state.favoritePresets };
          if (patch === null) {
            delete next[modelKey];
          } else {
            const existing = next[modelKey] ?? {};
            const merged: FavoriteModelPreset = {
              ...existing,
              ...patch,
            };
            if (!merged.alias?.trim()) delete merged.alias;
            else merged.alias = merged.alias.trim().replace(/^@+/, "");
            if (!merged.options || merged.options.length === 0) delete merged.options;
            if (!merged.effortHint) delete merged.effortHint;
            if (Object.keys(merged).length === 0) delete next[modelKey];
            else next[modelKey] = merged;
          }
          return { favoritePresets: next };
        }),

      openTab: (threadKey) =>
        set((state) => ({
          openTabKeys: state.openTabKeys.includes(threadKey)
            ? state.openTabKeys
            : [...state.openTabKeys, threadKey],
          activeTabKey: threadKey,
        })),

      closeTab: (threadKey) =>
        set((state) => {
          const idx = state.openTabKeys.indexOf(threadKey);
          const nextTabs = state.openTabKeys.filter((k) => k !== threadKey);
          let nextActive = state.activeTabKey;
          if (state.activeTabKey === threadKey) {
            nextActive = nextTabs[Math.min(idx, nextTabs.length - 1)] ?? null;
          }
          return { openTabKeys: nextTabs, activeTabKey: nextActive };
        }),

      setActiveTabKey: (activeTabKey) => set({ activeTabKey }),
      setSpaceScopedTabs: (spaceScopedTabs) => set({ spaceScopedTabs }),

      saveCurrentAsLens: (name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const id = `lens-${Date.now().toString(36)}`;
        set((state) => ({
          savedLenses: [
            ...state.savedLenses,
            {
              id,
              name: trimmed,
              filters: {
                ...state.filters,
                environmentIds: [...state.filters.environmentIds],
                projectIds: [...state.filters.projectIds],
                groupIds: [...state.filters.groupIds],
                labelIds: [...state.filters.labelIds],
                statuses: [...state.filters.statuses],
              },
            },
          ],
        }));
      },

      applyLens: (lensId) => {
        const lens = get().savedLenses.find((l) => l.id === lensId);
        if (!lens) return;
        set({ filters: normalizeFilters(lens.filters) });
      },

      deleteLens: (lensId) =>
        set((state) => ({
          savedLenses: state.savedLenses.filter((l) => l.id !== lensId),
        })),

      setGroupNote: (groupId, note) =>
        set((state) => ({
          groupNotes: { ...state.groupNotes, [groupId]: note },
        })),

      toggleGroupNoteOpen: (groupId) =>
        set((state) => ({
          openGroupNotes: {
            ...state.openGroupNotes,
            [groupId]: !state.openGroupNotes[groupId],
          },
        })),

      setPendingNewChildParentKey: (pendingNewChildParentKey) =>
        set({ pendingNewChildParentKey }),
      setActiveSurface: (activeSurface) => set({ activeSurface }),
      openHome: () => set({ activeSurface: { kind: "home" } }),
      openProjects: (projectSlug = null, tab) =>
        set({
          activeSurface: { kind: "projects", projectSlug, ...(tab ? { tab } : {}) },
        }),
      openAmp: (opts) =>
        set((state) => {
          const prev = state.activeSurface.kind === "amp" ? state.activeSurface : null;
          return {
            activeSurface: {
              kind: "amp",
              tab: opts?.tab ?? prev?.tab ?? (opts?.threadId ? "threads" : "home"),
              threadId: opts?.threadId !== undefined ? opts.threadId : (prev?.threadId ?? null),
            },
          };
        }),
      openBifrost: () => set({ activeSurface: { kind: "bifrost" } }),
      openProjectCreateModal: () => set({ projectCreateModalOpen: true }),
      closeProjectCreateModal: () => set({ projectCreateModalOpen: false }),
      upsertProjectConfig: (config) =>
        set((state) => {
          const exists = state.projectConfigs.some((p) => p.slug === config.slug);
          const next = exists
            ? state.projectConfigs.map((p) => (p.slug === config.slug ? config : p))
            : [config, ...state.projectConfigs];
          return { projectConfigs: next };
        }),
      deleteProjectConfig: (slug) =>
        set((state) => ({
          projectConfigs: state.projectConfigs.filter((p) => p.slug !== slug),
          activeSurface:
            state.activeSurface.kind === "projects" && state.activeSurface.projectSlug === slug
              ? { kind: "projects", projectSlug: null }
              : state.activeSurface,
        })),
      openSpace: (groupId) => set({ activeSurface: { kind: "space", groupId } }),
      openSwarm: (swarmId) =>
        set((state) => {
          const resolvedId =
            swarmId === null
              ? null
              : swarmId !== undefined
                ? swarmId
                : (state.swarms.find((s) => !s.archived)?.id ?? null);
          return { activeSurface: { kind: "swarm", swarmId: resolvedId } };
        }),
      openSwarmOverview: () => set({ activeSurface: { kind: "swarm", swarmId: null } }),
      openSwarmLaunchModal: (opts) =>
        set({
          swarmLaunchModalOpen: true,
          swarmLaunchGroupId: opts?.groupId ?? null,
          swarmLaunchProjectSlug: opts?.projectSlug ?? null,
          swarmLaunchContextRefs: opts?.contextRefs ?? [],
          swarmLaunchGroupNote: opts?.groupNote ?? null,
        }),
      closeSwarmLaunchModal: () =>
        set({
          swarmLaunchModalOpen: false,
          swarmLaunchGroupId: null,
          swarmLaunchProjectSlug: null,
          swarmLaunchContextRefs: [],
          swarmLaunchGroupNote: null,
        }),
      saveSwarmPreset: (preset) =>
        set((state) => {
          const exists = state.swarmPresets.some((p) => p.id === preset.id);
          return {
            swarmPresets: exists
              ? state.swarmPresets.map((p) => (p.id === preset.id ? preset : p))
              : [...state.swarmPresets, preset],
          };
        }),
      deleteSwarmPreset: (presetId) =>
        set((state) => {
          const remaining = state.swarmPresets.filter((p) => p.id !== presetId);
          return {
            swarmPresets: remaining.length > 0 ? remaining : DEFAULT_SWARM_PRESETS,
          };
        }),
      setSharedSwarmLaneLimit: (providerInstanceId, model, cap) =>
        set((state) => ({
          sharedSwarmLaneLimits: {
            ...state.sharedSwarmLaneLimits,
            [providerModelKey(providerInstanceId, model)]: clampLaneCap(cap),
          },
        })),
      createSwarmRoom: (room) =>
        set((state) => {
          const nextGroups = room.groupId
            ? state.groups.map((g) => {
                if (g.id !== room.groupId) return g;
                const keys = new Set(g.memberThreadKeys);
                keys.add(room.orchestratorThreadKey);
                return { ...g, memberThreadKeys: [...keys] };
              })
            : state.groups;
          return {
            swarms: [room, ...state.swarms.filter((s) => s.id !== room.id)],
            groups: nextGroups,
            activeSurface: { kind: "swarm", swarmId: room.id },
            swarmLaunchModalOpen: false,
            swarmLaunchGroupId: null,
            swarmLaunchProjectSlug: null,
            swarmLaunchContextRefs: [],
            swarmLaunchGroupNote: null,
          };
        }),
      updateSwarmRoom: (swarmId, updater) =>
        set((state) => ({
          swarms: state.swarms.map((s) => (s.id === swarmId ? updater(s) : s)),
        })),
      archiveSwarmRoom: (swarmId, archived = true) =>
        set((state) => ({
          swarms: state.swarms.map((s) =>
            s.id === swarmId ? { ...s, archived, updatedAtMs: Date.now() } : s,
          ),
        })),
      deleteSwarmRoom: (swarmId) =>
        set((state) => {
          const nextSwarms = state.swarms.filter((s) => s.id !== swarmId);
          const nextSurface =
            state.activeSurface.kind === "swarm" && state.activeSurface.swarmId === swarmId
              ? { kind: "swarm" as const, swarmId: nextSwarms.find((s) => !s.archived)?.id ?? null }
              : state.activeSurface;
          return {
            swarms: nextSwarms,
            activeSurface: nextSurface,
          };
        }),
      closeSurface: () => set({ activeSurface: { kind: "chat" } }),
      setHomeWindow: (homeWindow) => set({ homeWindow }),
      openGroupContextPicker: (groupId = null) =>
        set({ groupContextPickerOpen: true, groupContextPickerGroupId: groupId }),
      closeGroupContextPicker: () =>
        set({ groupContextPickerOpen: false, groupContextPickerGroupId: null }),
      setPendingNewGroup: (groupId, attachContext = false) =>
        set({
          pendingNewGroupId: groupId,
          pendingAttachGroupId: attachContext ? groupId : null,
        }),
      setSelectedDemoThreadKey: (selectedDemoThreadKey) => set({ selectedDemoThreadKey }),

      setFilter: (key, value) =>
        set((state) => ({
          filters: { ...state.filters, [key]: value },
        })),

      toggleArrayFilter: (key, id) =>
        set((state) => {
          const cur = state.filters[key];
          const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
          return {
            filters: { ...state.filters, [key]: next },
          };
        }),

      toggleStatusFilter: (status) =>
        set((state) => {
          const cur = state.filters.statuses;
          const exists = cur.includes(status);
          const next = exists ? cur.filter((s) => s !== status) : [...cur, status];
          return {
            filters: { ...state.filters, statuses: next },
          };
        }),

      setCustomHours: (raw) =>
        set((state) => ({
          filters: {
            ...state.filters,
            customHours: raw,
            timeWindow:
              raw.trim().length > 0
                ? "custom"
                : state.filters.timeWindow === "custom"
                  ? "all"
                  : state.filters.timeWindow,
          },
        })),

      resetFilters: () => set({ filters: { ...DEFAULT_FILTERS } }),

      createGroup: (name, parentGroupId = null, options) => {
        const trimmed = name.trim();
        if (!trimmed) return "";
        const id = `grp-${Date.now().toString(36)}`;
        const color =
          options?.color ?? GROUP_COLORS[get().groups.length % GROUP_COLORS.length] ?? "#0284c7";
        const newGroup: CustomGroup = {
          id,
          name: trimmed,
          color,
          ...(options?.icon ? { icon: options.icon } : {}),
          collapsed: false,
          parentGroupId: parentGroupId ?? null,
          memberThreadKeys: [],
        };
        set((state) => ({
          groups: parentGroupId ? [...state.groups, newGroup] : [newGroup, ...state.groups],
        }));
        return id;
      },

      updateGroupAppearance: (groupId, patch) =>
        set((state) => ({
          groups: state.groups.map((g) => {
            if (g.id !== groupId) return g;
            const next: CustomGroup = {
              ...g,
              name: patch.name?.trim() ? patch.name.trim() : g.name,
              color: patch.color ?? g.color,
            };
            if (patch.icon === null) {
              delete next.icon;
            } else if (typeof patch.icon === "string" && patch.icon.length > 0) {
              next.icon = patch.icon;
            }
            return next;
          }),
        })),

      deleteGroup: (groupId) =>
        set((state) => ({
          groups: state.groups
            .filter((g) => g.id !== groupId)
            .map((g) => (g.parentGroupId === groupId ? { ...g, parentGroupId: null } : g)),
          filters: {
            ...state.filters,
            groupIds: state.filters.groupIds.filter((id) => id !== groupId),
          },
        })),

      toggleGroupCollapsed: (groupId) =>
        set((state) => ({
          groups: state.groups.map((g) =>
            g.id === groupId ? { ...g, collapsed: !g.collapsed } : g,
          ),
        })),

      reorderGroup: (fromId, toId) =>
        set((state) => {
          if (fromId === toId) return state;
          const fromIdx = state.groups.findIndex((g) => g.id === fromId);
          const toIdx = state.groups.findIndex((g) => g.id === toId);
          if (fromIdx < 0 || toIdx < 0) return state;
          const next = [...state.groups];
          const [moved] = next.splice(fromIdx, 1);
          if (!moved) return state;
          next.splice(toIdx, 0, moved);
          return { groups: next };
        }),

      moveGroup: (groupId, delta) =>
        set((state) => {
          const target = state.groups.find((g) => g.id === groupId);
          if (!target) return state;
          const parentKey = target.parentGroupId ?? null;
          const siblingIndices = state.groups
            .map((g, i) => ((g.parentGroupId ?? null) === parentKey ? i : -1))
            .filter((i) => i >= 0);
          const pos = siblingIndices.indexOf(state.groups.indexOf(target));
          const swapPos = pos + delta;
          if (pos < 0 || swapPos < 0 || swapPos >= siblingIndices.length) return state;
          const idxA = siblingIndices[pos]!;
          const idxB = siblingIndices[swapPos]!;
          const next = [...state.groups];
          const tmp = next[idxA]!;
          next[idxA] = next[idxB]!;
          next[idxB] = tmp;
          return { groups: next };
        }),

      setGroupParent: (groupId, parentGroupId) =>
        set((state) => {
          if (parentGroupId === groupId) return state;
          const hasChildren = state.groups.some((g) => g.parentGroupId === groupId);
          if (parentGroupId && hasChildren) return state;
          const targetParent = parentGroupId
            ? state.groups.find((g) => g.id === parentGroupId)
            : null;
          if (targetParent?.parentGroupId) return state;
          return {
            groups: state.groups.map((g) =>
              g.id === groupId ? { ...g, parentGroupId: parentGroupId ?? null } : g,
            ),
          };
        }),

      setGroupAutoPatterns: (groupId, patterns) =>
        set((state) => ({
          groups: state.groups.map((g) =>
            g.id === groupId ? { ...g, autoMatchPatterns: patterns } : g,
          ),
        })),

      assignThreadToGroup: (threadKey, groupId) =>
        set((state) => ({
          groups: state.groups.map((g) => {
            const without = g.memberThreadKeys.filter((k) => k !== threadKey);
            if (groupId && g.id === groupId) {
              return { ...g, memberThreadKeys: [...without, threadKey] };
            }
            return { ...g, memberThreadKeys: without };
          }),
        })),

      assignThreadsToGroup: (threadKeys, groupId) =>
        set((state) => {
          const unique = [...new Set(threadKeys)];
          if (unique.length === 0) return state;
          const moving = new Set(unique);
          return {
            groups: state.groups.map((g) => {
              const without = g.memberThreadKeys.filter((k) => !moving.has(k));
              if (groupId && g.id === groupId) {
                return { ...g, memberThreadKeys: [...without, ...unique] };
              }
              return { ...g, memberThreadKeys: without };
            }),
          };
        }),

      createLabel: (name, color) => {
        const trimmed = name.trim().toLowerCase();
        if (!trimmed) return "";
        const existing = get().labels.find((l) => l.name.toLowerCase() === trimmed);
        if (existing) return existing.id;
        const id = `lbl-${Date.now().toString(36)}`;
        const picked =
          color ?? GROUP_COLORS[get().labels.length % GROUP_COLORS.length] ?? "#d97706";
        set((state) => ({
          labels: [...state.labels, { id, name: trimmed, color: picked }],
        }));
        return id;
      },

      toggleThreadLabel: (threadKey, labelId) =>
        set((state) => {
          const current = state.threadLabels[threadKey] ?? [];
          const exists = current.includes(labelId);
          return {
            threadLabels: {
              ...state.threadLabels,
              [threadKey]: exists
                ? current.filter((id) => id !== labelId)
                : [...current, labelId],
            },
          };
        }),

      setThreadParent: (childKey, parentKey) =>
        set((state) => {
          if (parentKey === childKey) return state;
          const next = { ...state.parentByThreadKey };
          if (!parentKey) {
            delete next[childKey];
          } else {
            next[childKey] = parentKey;
          }
          return { parentByThreadKey: next };
        }),

      addThreadLink: (fromKey, toKey, kind, label) =>
        set((state) => {
          if (!fromKey || !toKey || fromKey === toKey) return state;
          const exists = state.threadLinks.some((l) =>
            kind === "related"
              ? (l.fromKey === fromKey && l.toKey === toKey) ||
                (l.fromKey === toKey && l.toKey === fromKey)
              : l.fromKey === fromKey && l.toKey === toKey && l.kind === kind,
          );
          if (exists) return state;
          const trimmed = label?.trim();
          const link: CustomThreadLink = {
            id: `lnk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            fromKey,
            toKey,
            kind,
            ...(trimmed ? { label: trimmed } : {}),
            createdAtMs: Date.now(),
          };
          return { threadLinks: [...state.threadLinks, link] };
        }),

      removeThreadLink: (linkId) =>
        set((state) => ({
          threadLinks: state.threadLinks.filter((l) => l.id !== linkId),
        })),

      removeThreadLinksBetween: (keyA, keyB) =>
        set((state) => ({
          threadLinks: state.threadLinks.filter(
            (l) =>
              !(
                (l.fromKey === keyA && l.toKey === keyB) ||
                (l.fromKey === keyB && l.toKey === keyA)
              ),
          ),
        })),

      toggleParentCollapsed: (parentKey) =>
        set((state) => {
          const nextExpanded = !state.expandedParents[parentKey];
          const next = { ...state.expandedParents };
          if (nextExpanded) next[parentKey] = true;
          else delete next[parentKey];
          return { expandedParents: next };
        }),

      collapseAllParents: () => set({ expandedParents: {} }),

      toggleSectionCollapsed: (sectionKey) =>
        set((state) => ({
          collapsedSections: {
            ...state.collapsedSections,
            [sectionKey]: !state.collapsedSections[sectionKey],
          },
        })),

      setAllSectionsCollapsed: (keys, collapsed) =>
        set((state) => {
          const nextSections = { ...state.collapsedSections };
          for (const k of keys) nextSections[k] = collapsed;
          return {
            collapsedSections: nextSections,
            ...(collapsed ? { expandedParents: {} } : {}),
            groups: state.groups.map((g) => ({ ...g, collapsed })),
          };
        }),

      togglePinOverride: (threadKey, currentPinned) =>
        set((state) => ({
          pinnedOverrides: {
            ...state.pinnedOverrides,
            [threadKey]: !currentPinned,
          },
        })),

      createDemoThread: ({ title, parentKey, groupId, environmentId }) => {
        const envId = environmentId ?? "demo-silver-falcon";
        const id = `t-${Date.now().toString(36)}`;
        const key = `${envId}:${id}`;
        const newThread: CustomThreadItem = {
          key,
          id,
          environmentId: envId,
          environmentLabel: "silver-falcon",
          deviceLabel: "silver-falcon",
          projectId: "proj-t3code",
          projectName: "t3code",
          title: title.trim() || "Untitled thread",
          branch: "silver-falcon-ui",
          status: "working",
          hasPendingApproval: false,
          pinned: false,
          updatedAtMs: Date.now(),
          nativeParentKey: parentKey ?? null,
          isDemo: true,
        };
        set((state) => {
          const targetGroupId =
            groupId ??
            (parentKey
              ? state.groups.find((g) => g.memberThreadKeys.includes(parentKey))?.id ?? null
              : null);
          const groups = targetGroupId
            ? state.groups.map((g) =>
                g.id === targetGroupId
                  ? { ...g, memberThreadKeys: [...g.memberThreadKeys, key] }
                  : g,
              )
            : state.groups;
          const parentByThreadKey = parentKey
            ? { ...state.parentByThreadKey, [key]: parentKey }
            : state.parentByThreadKey;
          return {
            demoThreads: [newThread, ...state.demoThreads],
            groups,
            parentByThreadKey,
            selectedDemoThreadKey: key,
          };
        });
        return key;
      },

      cycleDemoThreadStatus: (threadKey) =>
        set((state) => {
          const order: Array<CustomThreadItem["status"]> = [
            "working",
            "idle",
            "settled",
            "archived",
          ];
          return {
            demoThreads: state.demoThreads.map((t) => {
              if (t.key !== threadKey) return t;
              const next = order[(order.indexOf(t.status) + 1) % order.length] ?? "idle";
              return { ...t, status: next, updatedAtMs: Date.now() };
            }),
          };
        }),

      exportConfigJson: () => {
        const s = get();
        return JSON.stringify(
          {
            version: 2,
            groups: s.groups,
            labels: s.labels,
            threadLabels: s.threadLabels,
            parentByThreadKey: s.parentByThreadKey,
            threadLinks: s.threadLinks,
            groupNotes: s.groupNotes,
            savedLenses: s.savedLenses,
            pinnedOverrides: s.pinnedOverrides,
            swarmPresets: s.swarmPresets,
            swarms: s.swarms,
            sharedSwarmLaneLimits: s.sharedSwarmLaneLimits,
            favoritePresets: s.favoritePresets,
            projectConfigs: s.projectConfigs,
          },
          null,
          2,
        );
      },

      importConfigJson: (raw) => {
        try {
          const parsed = JSON.parse(raw) as Partial<CustomWorkspaceState>;
          set((state) => {
            const cleanedThreadLabels = parsed.threadLabels
              ? stripDemoThreadLabels(parsed.threadLabels)
              : state.threadLabels;
            return {
              groups: Array.isArray(parsed.groups)
                ? stripLegacyDemoGroups(parsed.groups)
                : state.groups,
              labels: Array.isArray(parsed.labels)
                ? stripLegacyDemoLabels(parsed.labels, cleanedThreadLabels)
                : state.labels,
              threadLabels: cleanedThreadLabels,
              parentByThreadKey: parsed.parentByThreadKey ?? state.parentByThreadKey,
            threadLinks: Array.isArray(parsed.threadLinks) ? parsed.threadLinks : state.threadLinks,
            groupNotes:
              parsed.groupNotes && typeof parsed.groupNotes === "object"
                ? parsed.groupNotes
                : state.groupNotes,
            savedLenses: Array.isArray(parsed.savedLenses)
              ? parsed.savedLenses.map((l) => ({
                  ...l,
                  filters: normalizeFilters(l.filters),
                }))
              : state.savedLenses,
            pinnedOverrides: parsed.pinnedOverrides ?? state.pinnedOverrides,
            swarmPresets: Array.isArray(parsed.swarmPresets)
              ? normalizeSwarmPresets(parsed.swarmPresets)
              : state.swarmPresets,
            swarms: Array.isArray(parsed.swarms)
              ? normalizeSwarmRooms(parsed.swarms)
              : state.swarms,
            sharedSwarmLaneLimits:
              parsed.sharedSwarmLaneLimits && typeof parsed.sharedSwarmLaneLimits === "object"
                ? normalizeSharedLaneLimits(parsed.sharedSwarmLaneLimits)
                : state.sharedSwarmLaneLimits,
            favoritePresets:
              parsed.favoritePresets && typeof parsed.favoritePresets === "object"
                ? parsed.favoritePresets
                : state.favoritePresets,
            projectConfigs: Array.isArray(parsed.projectConfigs)
              ? normalizeProjectConfigs(parsed.projectConfigs)
              : state.projectConfigs,
            };
          });
          return true;
        } catch {
          return false;
        }
      },
    }),
    {
      name: "t3code:custom-workspace:v1",
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<CustomWorkspaceState>;
        const mergedLenses: SavedFilterLens[] = Array.isArray(persisted.savedLenses)
          ? persisted.savedLenses.map((l) => ({
              ...l,
              filters: normalizeFilters(l.filters),
            }))
          : currentState.savedLenses;
        const cleanedThreadLabels = stripDemoThreadLabels(persisted.threadLabels);
        return {
          ...currentState,
          ...persisted,
          groups: stripLegacyDemoGroups(persisted.groups),
          labels: stripLegacyDemoLabels(persisted.labels, cleanedThreadLabels),
          threadLabels: cleanedThreadLabels,
          summitDensity: persisted.summitDensity === "compact" ? "compact" : "comfortable",
          filters: normalizeFilters(persisted.filters ?? currentState.filters),
          expandedParents:
            persisted.expandedParents && typeof persisted.expandedParents === "object"
              ? persisted.expandedParents
              : {},
          savedLenses: mergedLenses,
          threadLinks: Array.isArray(persisted.threadLinks) ? persisted.threadLinks : [],
          swarmPresets: normalizeSwarmPresets(persisted.swarmPresets),
          swarms: normalizeSwarmRooms(persisted.swarms),
          sharedSwarmLaneLimits: normalizeSharedLaneLimits(persisted.sharedSwarmLaneLimits),
          projectConfigs: normalizeProjectConfigs(persisted.projectConfigs),
        };
      },
      partialize: (state) => ({
        sidebarMode: state.sidebarMode,
        summitDensity: state.summitDensity,
        demoMode: state.demoMode,
        customModelPickerEnabled: state.customModelPickerEnabled,
        showExternalAmpInSidebar: state.showExternalAmpInSidebar,
        favoritePresets: state.favoritePresets,
        groups: state.groups,
        labels: state.labels,
        threadLabels: state.threadLabels,
        parentByThreadKey: state.parentByThreadKey,
        threadLinks: state.threadLinks,
        filters: state.filters,
        expandedParents: state.expandedParents,
        collapsedSections: state.collapsedSections,
        openTabKeys: state.openTabKeys,
        activeTabKey: state.activeTabKey,
        spaceScopedTabs: state.spaceScopedTabs,
        savedLenses: state.savedLenses,
        groupNotes: state.groupNotes,
        pinnedOverrides: state.pinnedOverrides,
        homeWindow: state.homeWindow,
        swarmPresets: state.swarmPresets,
        swarms: state.swarms,
        sharedSwarmLaneLimits: state.sharedSwarmLaneLimits,
        projectConfigs: state.projectConfigs,
      }),
    },
  ),
);
