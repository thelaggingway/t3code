import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_RUNTIME_MODE, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import { createModelSelection, normalizeSelectionOptions } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  ArrowUpIcon,
  BookOpenIcon,
  BugIcon,
  ChevronDownIcon,
  CloudIcon,
  FileDiffIcon,
  FlaskConicalIcon,
  FolderIcon,
  GitBranchIcon,
  HammerIcon,
  LayersIcon,
  type LucideIcon,
  ShieldIcon,
} from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { openCommandPalette } from "../commandPaletteBus";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { getDisplayModelName } from "../components/chat/providerIconUtils";
import {
  draftSupportedRuntimeModes,
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
  runtimeModeConfig,
} from "../components/chat/runtimeModeConfig";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { type DraftThreadEnvMode, useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import {
  useEnvironmentModelPreferences,
  useEnvironmentSettings,
  useToggleEnvironmentModelFavorite,
} from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { getAppModelOptionsForInstance } from "../modelSelection";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { useProjects } from "../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import {
  CustomModelPickerPanel,
  CustomPermissionsSliderSection,
  splitCompactModelLabel,
} from "./CustomModelPicker";
import { buildHierarchicalGroupOptions } from "./filterUtils";
import { reserveSentinelThreadSize, triggerBifrostSync } from "./projectsApi";
import type { CustomEnvironmentItem, InstaBoxVmSize } from "./types";
import { useCustomWorkspaceStore } from "./workspaceStore";

function projectKey(project: { environmentId: string; id: string }): string {
  return `${project.environmentId}:${project.id}`;
}

const VM_SIZE_OPTIONS: ReadonlyArray<{ value: InstaBoxVmSize; short: string; title: string }> = [
  { value: "2cpu-4gb", short: "2/4", title: "2 vCPU · 4 GB RAM (Default)" },
  { value: "4cpu-8gb", short: "4/8", title: "4 vCPU · 8 GB RAM" },
  { value: "8cpu-16gb", short: "8/16", title: "8 vCPU · 16 GB RAM" },
  { value: "16cpu-32gb", short: "16/32", title: "16 vCPU · 32 GB RAM (Max cap)" },
];

function computeAnchoredPopoverStyle(
  anchorRect: DOMRect | null,
  width: number,
  height: number,
): CSSProperties {
  if (!anchorRect) {
    return {
      left: Math.max(8, Math.round((window.innerWidth - width) / 2)),
      top: 96,
    };
  }
  const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - width - 8));
  const spaceBelow = window.innerHeight - anchorRect.bottom - 12;
  if (spaceBelow >= height || spaceBelow >= anchorRect.top - 12) {
    return {
      left,
      top: Math.max(8, Math.min(anchorRect.bottom + 8, window.innerHeight - height - 8)),
    };
  }
  return {
    left,
    bottom: Math.max(8, Math.min(window.innerHeight - anchorRect.top + 8, window.innerHeight - height - 8)),
  };
}

function PickerChip({
  Icon,
  label,
  value,
  onChange,
  options,
  text,
}: {
  Icon: typeof FolderIcon;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  text: string;
}) {
  // The native select keeps the platform picker on phones. It lies invisibly over the chip.
  return (
    <span className="relative inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-[0.8125rem] font-medium transition-colors focus-within:ring-2 focus-within:ring-(--summit-accent)/60 hover:bg-accent max-sm:h-10">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="max-w-44 truncate">{text}</span>
      <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="absolute inset-0 cursor-pointer bg-popover text-popover-foreground opacity-0"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}

const TASK_SHORTCUTS: ReadonlyArray<{ label: string; prompt: string; Icon: LucideIcon }> = [
  { label: "Fix a bug", prompt: "Fix this bug: ", Icon: BugIcon },
  { label: "Build a feature", prompt: "Build this feature: ", Icon: HammerIcon },
  { label: "Write tests", prompt: "Write tests for ", Icon: FlaskConicalIcon },
  { label: "Review changes", prompt: "Review the uncommitted changes and ", Icon: FileDiffIcon },
  { label: "Explain the code", prompt: "Explain how this works: ", Icon: BookOpenIcon },
];

const PROJECT_CARDS = 4;

/**
 * Starts a thread from Home with full composer parity: project/machine selector, full model &
 * reasoning picker, permissions selector, Local/Worktree toggle, and InstaBox VM size pill.
 */
export function HomeLauncher({
  environments,
  projectCards,
  taskShortcuts,
}: {
  environments: readonly CustomEnvironmentItem[];
  /** Shows the projects as cards above the composer. */
  projectCards: boolean;
  /** Offers common first lines under the composer. */
  taskShortcuts: boolean;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();
  const messages = useMessages();
  const projects = useProjects();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();

  const groups = useCustomWorkspaceStore((s) => s.groups);
  const projectConfigs = useCustomWorkspaceStore((s) => s.projectConfigs);
  const favoritePresets = useCustomWorkspaceStore((s) => s.favoritePresets);
  const setFavoritePreset = useCustomWorkspaceStore((s) => s.setFavoritePreset);
  const setCustomModelPickerEnabled = useCustomWorkspaceStore(
    (s) => s.setCustomModelPickerEnabled,
  );

  const stickyActiveProvider = useComposerDraftStore((s) => s.stickyActiveProvider);
  const stickyModelSelectionByProvider = useComposerDraftStore(
    (s) => s.stickyModelSelectionByProvider,
  );
  const stickyOptionsByProvider = useComposerDraftStore(
    (s) => s.stickyOptionsByModelByProvider,
  );
  const setStickyModelSelection = useComposerDraftStore((s) => s.setStickyModelSelection);

  const [text, setText] = useState("");
  const [pickedProject, setPickedProject] = useState<string | null>(null);
  const [groupId, setGroupId] = useState("");
  const [withContext, setWithContext] = useState(true);
  const [envMode, setEnvMode] = useState<DraftThreadEnvMode>("local");
  const [vmSize, setVmSize] = useState<InstaBoxVmSize>("2cpu-4gb");
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(DEFAULT_RUNTIME_MODE);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [openPopover, setOpenPopover] = useState<
    | { kind: "closed" }
    | { kind: "model"; anchorRect: DOMRect }
    | { kind: "permissions"; anchorRect: DOMRect }
  >({ kind: "closed" });

  const projectOptions = useMemo(() => {
    const machines = new Map(environments.map((env) => [env.id, env.label]));
    return projects
      .filter((project) => project.archivedAt == null)
      .map((project) => {
        const machine = machines.get(String(project.environmentId));
        return {
          project,
          value: projectKey(project),
          title: project.title,
          label:
            environments.length > 1 && machine ? `${project.title} (${machine})` : project.title,
        };
      });
  }, [projects, environments]);

  const selected =
    projectOptions.find((option) => option.value === pickedProject) ??
    projectOptions.find(
      (option) =>
        defaultProjectRef &&
        option.project.environmentId === defaultProjectRef.environmentId &&
        option.project.id === defaultProjectRef.projectId,
    ) ??
    projectOptions[0] ??
    null;

  const targetEnvId: EnvironmentId | null =
    selected?.project.environmentId ??
    (environments[0]?.id as EnvironmentId | undefined) ??
    null;

  const targetEnv = useMemo(
    () => environments.find((e) => e.id === String(targetEnvId ?? "")) ?? null,
    [environments, targetEnvId],
  );

  const isInstaBoxTarget = Boolean(
    targetEnv && (/instabox/i.test(targetEnv.label) || /instabox/i.test(targetEnv.device)),
  );

  // Sync default VM size from matched ProjectWorkspaceConfig when switching InstaBox projects
  useEffect(() => {
    if (!selected || !isInstaBoxTarget) return;
    const titleLower = selected.project.title.toLowerCase();
    const matched = projectConfigs.find(
      (p) =>
        p.sentinelProjectName?.toLowerCase() === titleLower ||
        p.slug.toLowerCase() === titleLower ||
        p.name.toLowerCase() === titleLower,
    );
    setVmSize(matched?.defaultVmSize ?? "2cpu-4gb");
  }, [selected?.value, isInstaBoxTarget, projectConfigs]);

  const providerStatuses =
    useAtomValue(
      serverEnvironment.providersValueAtom((targetEnvId ?? "") as EnvironmentId),
    ) ?? EMPTY_SERVER_PROVIDERS;
  const settings = useEnvironmentSettings((targetEnvId ?? "") as EnvironmentId);
  const { favorites } = useEnvironmentModelPreferences((targetEnvId ?? "") as EnvironmentId);
  const toggleFavorite = useToggleEnvironmentModelFavorite((targetEnvId ?? "") as EnvironmentId);

  const instanceEntries = useMemo(
    () => deriveProviderInstanceEntries(providerStatuses),
    [providerStatuses],
  );

  // Resolve effective active model selection for the target environment
  const resolvedSelection = useMemo<ModelSelection | null>(() => {
    const validInstanceIds = new Set(instanceEntries.map((e) => e.instanceId));
    if (pickedModel && validInstanceIds.has(pickedModel.instanceId)) {
      return pickedModel;
    }
    if (stickyActiveProvider && validInstanceIds.has(stickyActiveProvider)) {
      const sticky = stickyModelSelectionByProvider[stickyActiveProvider];
      if (sticky) return sticky;
    }
    const firstFav = favorites.find((f) => validInstanceIds.has(f.provider));
    if (firstFav) {
      const remembered = stickyOptionsByProvider[firstFav.provider]?.[firstFav.model];
      return createModelSelection(firstFav.provider, firstFav.model, remembered);
    }
    const firstEntry =
      instanceEntries.find((e) => e.enabled && e.models.length > 0) ?? instanceEntries[0];
    if (!firstEntry) return null;
    const firstModel = firstEntry.models[0]?.slug ?? "default";
    return createModelSelection(firstEntry.instanceId, firstModel);
  }, [
    instanceEntries,
    pickedModel,
    stickyActiveProvider,
    stickyModelSelectionByProvider,
    favorites,
    stickyOptionsByProvider,
  ]);

  const activeProviderEntry = useMemo(
    () =>
      resolvedSelection
        ? instanceEntries.find((e) => e.instanceId === resolvedSelection.instanceId) ?? null
        : null,
    [instanceEntries, resolvedSelection],
  );

  const modelsByInstance = useMemo(() => {
    const map = new Map<ProviderInstanceId, ReadonlyArray<ServerProviderModel>>();
    for (const entry of instanceEntries) {
      const appOptions = getAppModelOptionsForInstance(
        settings,
        entry,
        entry.instanceId === resolvedSelection?.instanceId ? resolvedSelection.model : undefined,
      );
      const rawBySlug = new Map(entry.models.map((m) => [m.slug, m] as const));
      const list: ServerProviderModel[] = [];
      for (const opt of appOptions) {
        const raw = rawBySlug.get(opt.slug);
        list.push(
          raw ?? {
            slug: opt.slug,
            name: opt.name,
            isCustom: true,
            capabilities: null,
          },
        );
      }
      map.set(entry.instanceId, list);
    }
    return map;
  }, [instanceEntries, settings, resolvedSelection]);

  const supportedModes = draftSupportedRuntimeModes(
    activeProviderEntry?.snapshot.supportedRuntimeModes,
    null,
    providerStatuses,
  );
  const { modes: compatibleModes, mode: compatibleRuntimeMode } = resolveCompatibleRuntimeMode(
    runtimeMode,
    supportedModes,
  );
  const runtimeModeOptions = useMemo(
    () => resolveRuntimeModeOptions(compatibleModes, undefined, messages),
    [compatibleModes, messages],
  );

  const closePopover = useCallback(() => setOpenPopover({ kind: "closed" }), []);

  useEffect(() => {
    if (openPopover.kind === "closed") return;
    const onPointerDown = (e: PointerEvent) => {
      const node = e.target as HTMLElement | null;
      if (!node) return;
      if (popupRef.current?.contains(node)) return;
      if (node.closest("[data-custom-model-picker-subpopover]")) return;
      closePopover();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closePopover();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openPopover.kind, closePopover]);

  const handleSelectModel = (
    instanceId: ProviderInstanceId,
    modelSlug: string,
    explicitOptions?: ReadonlyArray<ProviderOptionSelection>,
  ) => {
    const entry = providerStatuses.find((p) => p.instanceId === instanceId);
    if (explicitOptions && explicitOptions.length > 0) {
      useComposerDraftStore.setState((state) => ({
        stickyOptionsByModelByProvider: {
          ...state.stickyOptionsByModelByProvider,
          [instanceId]: {
            ...state.stickyOptionsByModelByProvider[instanceId],
            [modelSlug]: explicitOptions,
          },
        },
      }));
    }
    const remembered =
      explicitOptions ??
      useComposerDraftStore.getState().stickyOptionsByModelByProvider[instanceId]?.[modelSlug];
    const next = normalizeSelectionOptions(
      createModelSelection(instanceId, modelSlug, remembered),
      entry?.driver,
      entry?.models.find((m) => m.slug === modelSlug)?.capabilities,
    );
    setPickedModel(next);
    setStickyModelSelection(next);
  };

  const handleChangeActiveOptions = (nextOptions: ReadonlyArray<ProviderOptionSelection>) => {
    if (!resolvedSelection) return;
    const entry = providerStatuses.find((p) => p.instanceId === resolvedSelection.instanceId);
    const next = normalizeSelectionOptions(
      createModelSelection(resolvedSelection.instanceId, resolvedSelection.model, nextOptions),
      entry?.driver,
      entry?.models.find((m) => m.slug === resolvedSelection.model)?.capabilities,
    );
    setPickedModel(next);
    setStickyModelSelection(next);
    useComposerDraftStore.setState((state) => ({
      stickyOptionsByModelByProvider: {
        ...state.stickyOptionsByModelByProvider,
        [next.instanceId]: {
          ...state.stickyOptionsByModelByProvider[next.instanceId],
          [next.model]: nextOptions,
        },
      },
    }));
    const activeKey = `${next.instanceId}:${next.model}`;
    if (favorites.some((f) => f.provider === next.instanceId && f.model === next.model)) {
      setFavoritePreset(activeKey, { options: [...nextOptions] });
    }
  };

  const handleInsertFavoritesPrompt = (snippet: string) => {
    setText((cur) => {
      const trimmed = cur.trimEnd();
      return trimmed ? `${trimmed}\n\n${snippet}\n` : `${snippet}\n`;
    });
  };

  const handleRefreshModels = useCallback(async () => {
    if (!targetEnvId || refreshingModels) return;
    setRefreshingModels(true);
    try {
      if (!isInstaBoxTarget) {
        await triggerBifrostSync().catch(() => {});
      }
      await refreshProviders({ environmentId: targetEnvId, input: { refreshModels: true } });
    } finally {
      setRefreshingModels(false);
    }
  }, [targetEnvId, refreshingModels, isInstaBoxTarget, refreshProviders]);

  const group = groups.find((candidate) => candidate.id === groupId) ?? null;

  const launch = async () => {
    if (!selected) {
      openCommandPalette({ open: "add-project" });
      return;
    }
    const rawPrompt = text.trim();
    const promptWithVm =
      isInstaBoxTarget && vmSize !== "2cpu-4gb"
        ? rawPrompt
          ? `[vm:${vmSize}] ${rawPrompt}`
          : `[vm:${vmSize}] `
        : rawPrompt;

    const store = useCustomWorkspaceStore.getState();
    store.setPendingNewGroup(group?.id ?? null, group !== null && withContext);
    store.closeSurface();

    const created = await handleNewThread(
      scopeProjectRef(selected.project.environmentId, selected.project.id),
      {
        envMode,
        ...(promptWithVm ? { prompt: promptWithVm } : {}),
      },
    );

    if (created) {
      const draftStore = useComposerDraftStore.getState();
      if (resolvedSelection) {
        draftStore.setModelSelection(created.draftId, resolvedSelection, {
          explicit: true,
          replaceOptions: true,
        });
        draftStore.setStickyModelSelection(resolvedSelection);
      }
      draftStore.setRuntimeMode(created.draftId, compatibleRuntimeMode);
      draftStore.setDraftThreadContext(created.draftId, {
        runtimeMode: compatibleRuntimeMode,
        envMode,
      });
      if (isInstaBoxTarget) {
        void reserveSentinelThreadSize(String(created.threadId), vmSize).catch(() => {});
      }
    }
  };

  // The selected project is always among the cards, wherever it sits in the full list.
  const cards = projectOptions.slice(0, PROJECT_CARDS);
  if (selected && cards.length > 0 && !cards.includes(selected)) cards[cards.length - 1] = selected;

  const activeModelDisplay = useMemo(() => {
    if (!resolvedSelection) return "Select model";
    const rawModel = activeProviderEntry?.models.find((m) => m.slug === resolvedSelection.model);
    const raw = rawModel ? getDisplayModelName(rawModel) : resolvedSelection.model;
    const compact = splitCompactModelLabel(raw, resolvedSelection.model, rawModel?.subProvider);
    return compact.subProvider ? `${compact.shortName} · ${compact.subProvider}` : compact.shortName;
  }, [resolvedSelection, activeProviderEntry]);

  const activePermissionOpt = useMemo(
    () => runtimeModeOptions.find((o) => o.mode === compatibleRuntimeMode) ?? null,
    [runtimeModeOptions, compatibleRuntimeMode],
  );
  const PermIcon = activePermissionOpt?.icon ?? runtimeModeConfig[compatibleRuntimeMode].icon ?? ShieldIcon;

  return (
    <>
      {projectCards && cards.length > 1 ? (
        <div
          role="group"
          aria-label="Project"
          className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4"
        >
          {cards.map((option) => {
            const active = option.value === selected?.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                title={option.label}
                onClick={() => {
                  setPickedProject(option.value);
                  inputRef.current?.focus();
                }}
                className={cn(
                  "flex min-w-0 items-center gap-2.5 rounded-[14px] border bg-card p-2.5 text-left shadow-[0_4px_16px_rgb(15_47_119/6%)] transition-colors",
                  active
                    ? "border-(--summit-accent) ring-3 ring-(--summit-accent)/12"
                    : "border-border hover:border-(--summit-accent)/50",
                )}
              >
                <ProjectFavicon project={option.project} className="size-7" />
                <span className="min-w-0 truncate text-[0.8125rem] font-semibold">
                  {option.title}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void launch();
        }}
        className="rounded-[18px] border border-border bg-card p-2.5 shadow-[0_10px_43px_rgb(15_47_119/9%)] transition-[border-color,box-shadow] focus-within:border-(--summit-accent)/55 focus-within:ring-3 focus-within:ring-(--summit-accent)/10 dark:shadow-[0_18px_44px_-14px_rgb(0_0_0/70%)]"
      >
        <label htmlFor={inputId} className="sr-only">
          Describe a task
        </label>
        <textarea
          ref={inputRef}
          id={inputId}
          value={text}
          rows={2}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void launch();
          }}
          placeholder="Describe a task or ask a question…"
          className="block max-h-60 min-h-17 w-full resize-none field-sizing-content bg-transparent px-2 pt-1.5 pb-2 text-base leading-6 outline-none placeholder:text-muted-foreground"
        />

        <div className="flex flex-wrap items-center gap-1">
          {/* 1. Project / Machine chip */}
          {projectOptions.length > 0 ? (
            <PickerChip
              Icon={FolderIcon}
              label="Project"
              text={selected?.title ?? "Select project"}
              value={selected?.value ?? ""}
              onChange={setPickedProject}
              options={projectOptions}
            />
          ) : (
            <button
              type="button"
              onClick={() => useCustomWorkspaceStore.getState().openProjectCreateModal()}
              className="inline-flex h-8 items-center gap-2 rounded-lg px-2 text-[0.8125rem] font-medium text-(--summit-accent) transition-colors hover:bg-accent max-sm:h-10"
            >
              <FolderIcon className="size-4 shrink-0" />
              <span>New project</span>
            </button>
          )}

          {/* 2. Model & Provider picker chip (full CustomModelPickerPanel parity) */}
          {instanceEntries.length > 0 && resolvedSelection ? (
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setOpenPopover((prev) =>
                  prev.kind === "model" ? { kind: "closed" } : { kind: "model", anchorRect: rect },
                );
              }}
              title="Choose provider, model, and reasoning effort"
              className={cn(
                "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-[0.8125rem] font-medium transition-colors hover:bg-accent max-sm:h-10",
                openPopover.kind === "model" && "bg-accent text-foreground",
              )}
            >
              {activeProviderEntry ? (
                <ProviderInstanceIcon
                  driverKind={activeProviderEntry.driverKind}
                  displayName={activeProviderEntry.displayName}
                  accentColor={activeProviderEntry.accentColor}
                  acpRegistryAgentId={activeProviderEntry.acpRegistryAgentId}
                  acpRegistryIconUrl={activeProviderEntry.acpRegistryIconUrl}
                  className="size-3.5 shrink-0"
                  iconClassName="size-3.5"
                />
              ) : null}
              <span className="max-w-40 truncate">{activeModelDisplay}</span>
              <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
            </button>
          ) : null}

          {/* 3. Permissions chip */}
          {runtimeModeOptions.length > 0 ? (
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setOpenPopover((prev) =>
                  prev.kind === "permissions"
                    ? { kind: "closed" }
                    : { kind: "permissions", anchorRect: rect },
                );
              }}
              title="Permissions mode"
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-sm:h-10",
                openPopover.kind === "permissions" && "bg-accent text-foreground",
              )}
            >
              <PermIcon className="size-3.5 shrink-0" />
              <span>{activePermissionOpt?.label ?? compatibleRuntimeMode}</span>
            </button>
          ) : null}

          {/* 4. Checkout mode toggle (Local vs Worktree) */}
          <button
            type="button"
            onClick={() => setEnvMode((m) => (m === "local" ? "worktree" : "local"))}
            title={
              envMode === "worktree"
                ? "New git worktree (click for Local checkout)"
                : "Local checkout (click for new git worktree)"
            }
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors hover:bg-accent max-sm:h-10",
              envMode === "worktree"
                ? "bg-primary/12 text-primary"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <GitBranchIcon className="size-3.5 shrink-0" />
            <span>{envMode === "worktree" ? "Worktree" : "Local"}</span>
          </button>

          {/* 5. InstaBox VM size selector (when selected project targets InstaBox Ambassador) */}
          {isInstaBoxTarget ? (
            <div
              className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-border/80 bg-muted/40 px-1.5 max-sm:h-10"
              title="InstaBox VM size (default 2/4, hard cap 16/32)"
            >
              <CloudIcon className="mr-0.5 size-3.5 shrink-0 text-sky-500" />
              {VM_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.title}
                  onClick={() => setVmSize(opt.value)}
                  className={cn(
                    "rounded px-1.5 py-0.5 font-mono text-3xs font-medium transition-colors",
                    vmSize === opt.value
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {opt.short}
                </button>
              ))}
            </div>
          ) : null}

          {/* 6. Group chip (when groups exist) */}
          {groups.length > 0 ? (
            <PickerChip
              Icon={LayersIcon}
              label="Group"
              text={group?.name ?? "No group"}
              value={groupId}
              onChange={setGroupId}
              options={[
                { value: "", label: "No group" },
                ...buildHierarchicalGroupOptions(groups).map((option) => ({
                  value: option.id,
                  label: option.label,
                })),
              ]}
            />
          ) : null}
          {group ? (
            <label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground">
              <input
                type="checkbox"
                checked={withContext}
                onChange={(event) => setWithContext(event.target.checked)}
                className="size-3.5 accent-primary"
              />
              Attach its threads
            </label>
          ) : null}

          <button
            type="submit"
            aria-label="Continue in the composer"
            title="Start thread (Enter)"
            className={cn(
              "ml-auto flex size-8.5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 max-sm:size-10",
            )}
          >
            <ArrowUpIcon className="size-4.5" />
          </button>
        </div>
      </form>

      {taskShortcuts ? (
        <div
          role="group"
          aria-label="Start from a task"
          className="mt-3 flex flex-wrap justify-center gap-2"
        >
          {TASK_SHORTCUTS.map(({ label, prompt, Icon }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setText((current) => (current.trim() ? current : prompt));
                inputRef.current?.focus();
              }}
              className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-(--summit-accent)/50 hover:text-(--summit-accent) max-sm:h-10"
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {/* Floating Model / Permissions Popover */}
      {openPopover.kind !== "closed" && resolvedSelection && targetEnvId
        ? createPortal(
            <div
              ref={popupRef}
              style={computeAnchoredPopoverStyle(
                openPopover.anchorRect,
                openPopover.kind === "permissions" ? 288 : 432,
                openPopover.kind === "permissions" ? 150 : 456,
              )}
              className="fixed z-[180]"
            >
              {openPopover.kind === "permissions" ? (
                <div className="w-72 rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-2xl backdrop-blur-md">
                  <CustomPermissionsSliderSection
                    runtimeMode={compatibleRuntimeMode}
                    options={runtimeModeOptions}
                    onChange={setRuntimeMode}
                  />
                </div>
              ) : (
                <CustomModelPickerPanel
                  instanceEntries={instanceEntries}
                  modelsByInstance={modelsByInstance}
                  activeInstanceId={resolvedSelection.instanceId}
                  activeModel={resolvedSelection.model}
                  activeOptions={resolvedSelection.options}
                  rememberedOptionsByProvider={stickyOptionsByProvider}
                  favorites={favorites}
                  onToggleFavorite={toggleFavorite}
                  favoritePresets={favoritePresets}
                  onUpdateFavoritePreset={setFavoritePreset}
                  onInsertFavoritesPrompt={handleInsertFavoritesPrompt}
                  multiSelect={false}
                  selectedModels={null}
                  ultrathinkLocked={false}
                  runtimeMode={compatibleRuntimeMode}
                  runtimeModeOptions={runtimeModeOptions}
                  onRuntimeModeChange={setRuntimeMode}
                  onSelectModel={handleSelectModel}
                  onChangeActiveOptions={handleChangeActiveOptions}
                  onRefreshModels={handleRefreshModels}
                  refreshingModels={refreshingModels}
                  onAddProvider={() => {
                    closePopover();
                    useCustomWorkspaceStore.getState().closeSurface();
                    void navigate({
                      to: "/settings/providers",
                      search: { environmentId: targetEnvId },
                    });
                  }}
                  onSwitchToStock={() => {
                    setCustomModelPickerEnabled(false);
                    closePopover();
                  }}
                  onClose={closePopover}
                />
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
