import { create } from "zustand";

import {
  type AmpActorIdentity,
  type AmpCliCatalog,
  type AmpCliStatus,
  type AmpLocalConfig,
  type AmpThread,
  type AmpWorkspaceProject,
  dedupeAmpThreads,
  fetchAmpActor,
  fetchAmpCliCatalog,
  fetchAmpCliStatus,
  listAmpUserThreads,
  listAmpWorkspaceProjects,
  listAmpWorkspaceThreads,
  loadAmpLocalConfig,
  saveAmpLocalConfig,
  saveAmpServerToken,
} from "./ampApi";

interface AmpStoreState {
  config: AmpLocalConfig;
  cliStatus: AmpCliStatus | null;
  cliCatalog: AmpCliCatalog | null;
  actor: AmpActorIdentity | null;
  threads: AmpThread[];
  workspaceProjects: AmpWorkspaceProject[];
  loading: boolean;
  error: string | null;
  lastFetchedAt: number | null;
  bootstrapped: boolean;

  setConfig: (patch: Partial<AmpLocalConfig>) => AmpLocalConfig;
  saveServerTokenAndRefresh: (token: string) => Promise<void>;
  refreshStatusAndCatalog: (forceCatalog?: boolean) => Promise<AmpCliStatus | null>;
  refreshThreads: (opts?: { silent?: boolean }) => Promise<void>;
  upsertThread: (thread: AmpThread) => void;
  ensureBootstrapped: () => void;
}

let inflightThreadsRefresh: Promise<void> | null = null;
let sharedPollTimer: ReturnType<typeof setInterval> | null = null;

function effectiveAuthConfig(config: AmpLocalConfig, cliStatus: AmpCliStatus | null) {
  const hasLocalToken = config.token.trim().length > 0;
  const useServerToken = !hasLocalToken && Boolean(cliStatus?.hasServerToken);
  return {
    token: config.token,
    baseUrl: config.baseUrl,
    useServerToken,
  };
}

export const useAmpStore = create<AmpStoreState>((set, get) => ({
  config: loadAmpLocalConfig(),
  cliStatus: null,
  cliCatalog: null,
  actor: null,
  threads: [],
  workspaceProjects: [],
  loading: false,
  error: null,
  lastFetchedAt: null,
  bootstrapped: false,

  setConfig: (patch) => {
    const next = saveAmpLocalConfig({ ...get().config, ...patch });
    set({ config: next });
    return next;
  },

  saveServerTokenAndRefresh: async (token) => {
    await saveAmpServerToken(token);
    await get().refreshStatusAndCatalog(true);
    await get().refreshThreads({ silent: false });
  },

  refreshStatusAndCatalog: async (forceCatalog = false) => {
    const [status, catalog] = await Promise.all([
      fetchAmpCliStatus(),
      fetchAmpCliCatalog(forceCatalog),
    ]);
    set({
      ...(status ? { cliStatus: status } : {}),
      ...(catalog ? { cliCatalog: catalog } : {}),
    });
    return status;
  },

  refreshThreads: async (opts) => {
    if (inflightThreadsRefresh) return inflightThreadsRefresh;

    inflightThreadsRefresh = (async () => {
      const state = get();
      let status = state.cliStatus;
      if (!status) {
        status = await fetchAmpCliStatus();
        if (status) set({ cliStatus: status });
      }
      const auth = effectiveAuthConfig(get().config, status);
      if (!auth.token.trim() && !auth.useServerToken) {
        set({ loading: false, error: null });
        return;
      }

      if (!opts?.silent) set({ loading: true, error: null });
      try {
        const actor = await fetchAmpActor(auth);
        const listRes =
          actor.type === "m2m"
            ? await listAmpWorkspaceThreads(auth, { limit: 100 })
            : await listAmpUserThreads(auth, { limit: 100 });
        const deduped = dedupeAmpThreads(listRes.threads ?? []);
        const projects = await listAmpWorkspaceProjects(auth);
        set({
          actor,
          threads: deduped,
          ...(projects.length > 0 ? { workspaceProjects: projects } : {}),
          loading: false,
          error: null,
          lastFetchedAt: Date.now(),
        });
      } catch (err) {
        set({
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })().finally(() => {
      inflightThreadsRefresh = null;
    });

    return inflightThreadsRefresh;
  },

  upsertThread: (thread) => {
    set((state) => ({
      threads: dedupeAmpThreads([thread, ...state.threads]),
    }));
  },

  ensureBootstrapped: () => {
    if (get().bootstrapped) return;
    set({ bootstrapped: true });
    void (async () => {
      const status = await get().refreshStatusAndCatalog(false);
      const auth = effectiveAuthConfig(get().config, status);
      if (auth.token.trim() || auth.useServerToken) {
        await get().refreshThreads({ silent: false });
      }
    })();

    if (typeof window !== "undefined" && !sharedPollTimer) {
      sharedPollTimer = setInterval(() => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        const st = get();
        if (!st.config.autoPoll) return;
        const auth = effectiveAuthConfig(st.config, st.cliStatus);
        if (!auth.token.trim() && !auth.useServerToken) return;
        void st.refreshThreads({ silent: true });
      }, 20_000);
    }
  },
}));

export function hasEffectiveAmpAuth(state: Pick<AmpStoreState, "config" | "cliStatus">): boolean {
  return state.config.token.trim().length > 0 || Boolean(state.cliStatus?.hasServerToken);
}
