import { useEffect, useRef } from "react";

import { useCustomWorkspaceStore } from "./workspaceStore";

const LOCAL_SYNC_TS_KEY = "t3_custom_workspace_sync_ts";

interface SyncPayload {
  updatedAt: number;
  configJson: string;
}

function isDesktopElectron(): boolean {
  return typeof window !== "undefined" && "desktopBridge" in window;
}

export function getSidecarBaseUrl(): string {
  if (typeof window === "undefined") return "";
  if (
    isDesktopElectron() ||
    window.location.protocol === "file:" ||
    window.location.protocol === "app:"
  ) {
    return "http://127.0.0.1:3774";
  }
  // When served via https://t3-sf.wyrdwerk.dev or http://<host>:3774, use same-origin relative path
  return "";
}

function getSyncEndpoint(): string | null {
  if (typeof window === "undefined") return null;
  const base = getSidecarBaseUrl();
  return `${base}/api/custom-workspace`;
}

function readLocalSyncTs(): number {
  try {
    const raw = window.localStorage.getItem(LOCAL_SYNC_TS_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeLocalSyncTs(ts: number): void {
  try {
    window.localStorage.setItem(LOCAL_SYNC_TS_KEY, String(ts));
  } catch {
    // ignore
  }
}

/**
 * Two-way sync of Projects, Groups, Labels, Notes, Favorites, Saved Lenses, and Swarm Spaces
 * across browsers & mobile devices via the Silver Falcon :3774 sidecar.
 * Fails silently when the sidecar endpoint is unavailable (e.g. direct :3773 stock access).
 */
export function useWorkspaceSync(): void {
  const applyingRemoteRef = useRef(false);
  const lastPushedJsonRef = useRef<string>("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const endpoint = getSyncEndpoint();
    if (!endpoint) return;

    let cancelled = false;

    const pushLocal = async (ts: number) => {
      const store = useCustomWorkspaceStore.getState();
      const configJson = store.exportConfigJson();
      if (configJson === lastPushedJsonRef.current) return;
      try {
        const res = await fetch(endpoint, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ updatedAt: ts, configJson } satisfies SyncPayload),
        });
        if (res.ok) {
          lastPushedJsonRef.current = configJson;
          writeLocalSyncTs(ts);
        }
      } catch {
        // Sidecar unreachable — stay purely local
      }
    };

    const pullRemote = async () => {
      try {
        const res = await fetch(endpoint, { method: "GET", cache: "no-store" });
        if (cancelled) return;
        if (res.status === 204 || res.status === 404) {
          if (readLocalSyncTs() > 0 || isDesktopElectron()) {
            await pushLocal(Date.now());
          }
          return;
        }
        if (!res.ok) return;
        const payload = (await res.json()) as Partial<SyncPayload>;
        if (
          !payload ||
          typeof payload.configJson !== "string" ||
          typeof payload.updatedAt !== "number"
        ) {
          return;
        }
        const localTs = readLocalSyncTs();
        if (payload.updatedAt > localTs) {
          applyingRemoteRef.current = true;
          try {
            const ok = useCustomWorkspaceStore.getState().importConfigJson(payload.configJson);
            if (ok) {
              lastPushedJsonRef.current = payload.configJson;
              writeLocalSyncTs(payload.updatedAt);
            }
          } finally {
            applyingRemoteRef.current = false;
          }
        } else if (localTs > payload.updatedAt) {
          await pushLocal(localTs);
        }
      } catch {
        // Sidecar unreachable — stay purely local
      }
    };

    void pullRemote();

    const unsubscribe = useCustomWorkspaceStore.subscribe((state, prev) => {
      if (applyingRemoteRef.current) return;
      const changed =
        state.groups !== prev.groups ||
        state.labels !== prev.labels ||
        state.threadLabels !== prev.threadLabels ||
        state.parentByThreadKey !== prev.parentByThreadKey ||
        state.threadLinks !== prev.threadLinks ||
        state.groupNotes !== prev.groupNotes ||
        state.savedLenses !== prev.savedLenses ||
        state.pinnedOverrides !== prev.pinnedOverrides ||
        state.swarmPresets !== prev.swarmPresets ||
        state.swarms !== prev.swarms ||
        state.sharedSwarmLaneLimits !== prev.sharedSwarmLaneLimits ||
        state.favoritePresets !== prev.favoritePresets ||
        state.projectConfigs !== prev.projectConfigs;
      if (!changed) return;

      const now = Date.now();
      writeLocalSyncTs(now);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void pushLocal(now);
      }, 600);
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void pullRemote();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisible);
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);
}
