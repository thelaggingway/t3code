import { useAtomValue } from "@effect/atom-react";
import { useEffect, useMemo } from "react";

import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useProjects } from "../state/entities";
import { environmentThreadShells } from "../state/threads";
import {
  ampThreadDisplayTimestampMs,
  ampThreadRepoLabel,
  buildAmpToT3AcpLinkMap,
  isAmpOrbThread,
} from "./ampApi";
import { useAmpStore } from "./ampStore";
import { createInitialDemoEnvironments } from "./demoData";
import {
  deriveCustomThreadStatus,
  resolveAutoGroupId,
  resolveThreadActivityMs,
} from "./filterUtils";
import type { CustomEnvironmentItem, CustomThreadItem, CustomThreadStatus } from "./types";
import { useCustomWorkspaceStore } from "./workspaceStore";

export const AMP_EXTERNAL_ENV_ID = "amp-cloud";

function mapAmpStatusToCustomStatus(
  state: string | undefined,
  updatedAtMs: number,
  pinned: boolean,
): CustomThreadStatus {
  if (state === "working" || state === "awaiting_approval") return "working";
  if (pinned) return "idle";
  const ageMs = Date.now() - updatedAtMs;
  if (ageMs <= 48 * 60 * 60_000) return "idle";
  return "settled";
}

export function useCustomThreadsData() {
  const demoMode = useCustomWorkspaceStore((s) => s.demoMode);
  const demoThreads = useCustomWorkspaceStore((s) => s.demoThreads);
  const pinnedOverrides = useCustomWorkspaceStore((s) => s.pinnedOverrides);
  const parentByThreadKey = useCustomWorkspaceStore((s) => s.parentByThreadKey);
  const groups = useCustomWorkspaceStore((s) => s.groups);
  const threadLabels = useCustomWorkspaceStore((s) => s.threadLabels);
  const showExternalAmpInSidebar = useCustomWorkspaceStore((s) => s.showExternalAmpInSidebar);

  const ampThreads = useAmpStore((s) => s.threads);

  useEffect(() => {
    useAmpStore.getState().ensureBootstrapped();
  }, []);

  const realEnvironments = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedEnvIds = useConnectedEnvironmentIds();
  const realProjects = useProjects();
  const realShells = useAtomValue(environmentThreadShells.threadShellsAtom);

  const showDemo = demoMode;

  const baseEnvironments: CustomEnvironmentItem[] = useMemo(() => {
    const primaryId = primaryEnvironmentId ? String(primaryEnvironmentId) : null;
    const real: CustomEnvironmentItem[] = realEnvironments.environments.map((env) => {
      const id = String(env.environmentId);
      return {
        id,
        label: env.label || id,
        device: env.displayUrl || env.label || id,
        connected: connectedEnvIds.includes(env.environmentId),
        isPrimary: primaryId !== null && id === primaryId,
      };
    });
    // Pin primary/local machine first, then connected machines, then disconnected
    real.sort((a, b) => {
      if (a.isPrimary && !b.isPrimary) return -1;
      if (!a.isPrimary && b.isPrimary) return 1;
      if (a.connected && !b.connected) return -1;
      if (!a.connected && b.connected) return 1;
      return a.label.localeCompare(b.label);
    });
    return showDemo ? [...real, ...createInitialDemoEnvironments()] : real;
  }, [realEnvironments, primaryEnvironmentId, connectedEnvIds, showDemo]);

  const envMap = useMemo(() => new Map(baseEnvironments.map((e) => [e.id, e])), [baseEnvironments]);

  const projectMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of realProjects) {
      m.set(`${p.environmentId}:${p.id}`, p.title);
      m.set(String(p.id), p.title);
    }
    return m;
  }, [realProjects]);

  const projectCwdMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of realProjects) {
      if (p.workspaceRoot) {
        m.set(`${p.environmentId}:${p.id}`, p.workspaceRoot);
        m.set(String(p.id), p.workspaceRoot);
      }
    }
    return m;
  }, [realProjects]);

  const { allThreads, hasExternalAmp } = useMemo(() => {
    const real: CustomThreadItem[] = realShells
      .filter((s) => !s.deletedAt)
      .map((s) => {
        const envId = String(s.environmentId);
        const key = `${envId}:${s.id}`;
        const env = envMap.get(envId);
        const nativeParentKey = s.delegatedFrom
          ? `${s.delegatedFrom.environmentId}:${s.delegatedFrom.threadId}`
          : s.lineage?.parentThreadId
            ? `${envId}:${s.lineage.parentThreadId}`
            : s.forkedFrom && "threadId" in s.forkedFrom
              ? `${envId}:${s.forkedFrom.threadId}`
              : null;
        const basePinned = Boolean(s.pinnedAt);
        const pinned = key in pinnedOverrides ? Boolean(pinnedOverrides[key]) : basePinned;
        const cwd =
          s.worktreePath ??
          projectCwdMap.get(`${envId}:${s.projectId}`) ??
          projectCwdMap.get(String(s.projectId)) ??
          null;
        return {
          key,
          id: String(s.id),
          environmentId: envId,
          environmentLabel: env?.label ?? envId,
          deviceLabel: env?.device ?? envId,
          projectId: String(s.projectId),
          projectName:
            projectMap.get(`${envId}:${s.projectId}`) ??
            projectMap.get(String(s.projectId)) ??
            String(s.projectId),
          title: s.title || "Untitled thread",
          branch: s.branch,
          cwd,
          status: deriveCustomThreadStatus(s),
          hasPendingApproval: s.hasPendingApprovals || s.hasPendingUserInput,
          pinned,
          updatedAtMs: resolveThreadActivityMs(s),
          nativeParentKey,
          providerInstanceId: String(s.runtime?.providerInstanceId ?? s.modelSelection.instanceId),
          activeProviderThreadId: s.activeProviderThreadId ? String(s.activeProviderThreadId) : null,
          modelSlug: s.modelSelection.model,
          isDemo: false,
        };
      });

    // Cross-link Amp cloud threads with existing native T3 ACP Amp threads to avoid duplicates
    const linkMap = ampThreads.length > 0 ? buildAmpToT3AcpLinkMap(ampThreads, real) : new Map();
    const linkedAmpByT3Key = new Map<string, (typeof ampThreads)[number]>();
    for (const ampThread of ampThreads) {
      const link = linkMap.get(ampThread.id);
      if (link) {
        linkedAmpByT3Key.set(link.t3ThreadKey, ampThread);
      }
    }

    const enrichedReal: CustomThreadItem[] = real.map((item) => {
      const matched = linkedAmpByT3Key.get(item.key);
      if (!matched) return item;
      const orb = isAmpOrbThread(matched);
      return {
        ...item,
        ampThreadId: matched.id,
        ampExecutor: orb ? "orb" : "local",
        ...(matched.labels ? { ampLabels: matched.labels } : {}),
      };
    });

    const externalAmp: CustomThreadItem[] = [];
    if (showExternalAmpInSidebar && ampThreads.length > 0) {
      for (const ampThread of ampThreads) {
        if (linkMap.has(ampThread.id)) continue; // Already represented by a native T3 ACP thread
        const key = `${AMP_EXTERNAL_ENV_ID}:${ampThread.id}`;
        const updatedAtMs = ampThreadDisplayTimestampMs(ampThread, "recent");
        const repoLabel = ampThreadRepoLabel(ampThread) || "Amp";
        const orb = isAmpOrbThread(ampThread);
        const rawParentId = ampThread.parentThreadID || ampThread.mainThreadID || null;
        let nativeParentKey: string | null = null;
        if (rawParentId && rawParentId !== ampThread.id) {
          const parentLink = linkMap.get(rawParentId);
          nativeParentKey = parentLink
            ? parentLink.t3ThreadKey
            : `${AMP_EXTERNAL_ENV_ID}:${rawParentId}`;
        }
        const basePinned = Boolean(ampThread.pinned);
        const pinned = key in pinnedOverrides ? Boolean(pinnedOverrides[key]) : basePinned;
        externalAmp.push({
          key,
          id: ampThread.id,
          environmentId: AMP_EXTERNAL_ENV_ID,
          environmentLabel: orb ? "Amp Orb" : "Amp",
          deviceLabel: ampThread.hostname || (orb ? "Amp Cloud Orb" : "ampcode.com"),
          projectId: `amp:${repoLabel.toLowerCase()}`,
          projectName: repoLabel,
          title: ampThread.title?.trim() || `Amp ${ampThread.id.slice(0, 10)}`,
          branch: null,
          cwd: null,
          status: mapAmpStatusToCustomStatus(ampThread.agentState?.state, updatedAtMs, pinned),
          hasPendingApproval: ampThread.agentState?.state === "awaiting_approval",
          pinned,
          updatedAtMs,
          nativeParentKey,
          providerInstanceId: "acpRegistry_amp",
          activeProviderThreadId: ampThread.id,
          modelSlug: null,
          isDemo: false,
          isAmpExternal: true,
          ampThreadId: ampThread.id,
          ampExecutor: orb ? "orb" : "local",
          ampSubtitle: ampThread.agentState?.state === "error" ? "Error" : null,
          ...(ampThread.labels ? { ampLabels: ampThread.labels } : {}),
        });
      }
    }

    const demo: CustomThreadItem[] = showDemo
      ? demoThreads.map((t) => ({
          ...t,
          pinned: t.key in pinnedOverrides ? Boolean(pinnedOverrides[t.key]) : t.pinned,
        }))
      : [];

    return {
      allThreads: [...enrichedReal, ...externalAmp, ...demo].sort(
        (a, b) => b.updatedAtMs - a.updatedAtMs,
      ),
      hasExternalAmp: externalAmp.length > 0,
    };
  }, [
    realShells,
    ampThreads,
    showExternalAmpInSidebar,
    showDemo,
    demoThreads,
    envMap,
    projectMap,
    projectCwdMap,
    pinnedOverrides,
  ]);

  const environments: CustomEnvironmentItem[] = useMemo(() => {
    if (!hasExternalAmp) return baseEnvironments;
    return [
      ...baseEnvironments,
      {
        id: AMP_EXTERNAL_ENV_ID,
        label: "Amp Cloud",
        device: "ampcode.com",
        connected: true,
      },
    ];
  }, [baseEnvironments, hasExternalAmp]);

  const effectiveParentByKey = useMemo(() => {
    const valid = new Set(allThreads.map((t) => t.key));
    const m = new Map<string, string>();
    for (const t of allThreads) {
      const parent = parentByThreadKey[t.key] ?? t.nativeParentKey;
      if (parent && parent !== t.key && valid.has(parent)) {
        m.set(t.key, parent);
      }
    }
    return m;
  }, [allThreads, parentByThreadKey]);

  // Direct + inherited + auto-matched group membership
  const groupOfThread = useMemo(() => {
    const direct = new Map<string, string>();
    for (const g of groups) {
      for (const k of g.memberThreadKeys) direct.set(k, g.id);
    }
    const resolved = new Map<string, string>(direct);
    for (const t of allThreads) {
      if (resolved.has(t.key)) continue;
      let cur = effectiveParentByKey.get(t.key);
      const seen = new Set<string>([t.key]);
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        const gId = direct.get(cur);
        if (gId) {
          resolved.set(t.key, gId);
          break;
        }
        cur = effectiveParentByKey.get(cur);
      }
      if (!resolved.has(t.key)) {
        const autoId = resolveAutoGroupId(t, groups);
        if (autoId) resolved.set(t.key, autoId);
      }
    }
    return resolved;
  }, [groups, allThreads, effectiveParentByKey]);

  // Direct + inherited labels for nested child threads
  const effectiveLabelsOfThread = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const t of allThreads) {
      const own = threadLabels[t.key] ?? [];
      if (own.length > 0) {
        m.set(t.key, own);
        continue;
      }
      let cur = effectiveParentByKey.get(t.key);
      const seen = new Set<string>([t.key]);
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        const parentLabels = threadLabels[cur];
        if (parentLabels && parentLabels.length > 0) {
          m.set(t.key, parentLabels);
          break;
        }
        cur = effectiveParentByKey.get(cur);
      }
    }
    return m;
  }, [allThreads, threadLabels, effectiveParentByKey]);

  const childCountByParent = useMemo(() => {
    const m = new Map<string, number>();
    for (const [, parent] of effectiveParentByKey) {
      m.set(parent, (m.get(parent) ?? 0) + 1);
    }
    return m;
  }, [effectiveParentByKey]);

  return {
    showDemo,
    environments,
    allThreads,
    groupOfThread,
    effectiveParentByKey,
    effectiveLabelsOfThread,
    childCountByParent,
  };
}
