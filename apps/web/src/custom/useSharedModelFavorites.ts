import { useCallback, useMemo } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { usePrimaryEnvironment } from "../state/environments";
import {
  useEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "../hooks/useSettings";
import { providerModelKey } from "./swarmEngine";

/**
 * Resolves model favorites across ephemeral VM / linked environments by combining
 * the primary host's canonical favorites with any favorites on the active environment.
 * Toggling a star persists on the primary host (and mirrors unstar to the active
 * environment if locally starred there) so favorites carry over into ephemeral VMs
 * and survive VM teardown.
 */
export function useSharedModelFavorites(environmentId: EnvironmentId | null | undefined) {
  const primaryEnvironment = usePrimaryEnvironment();
  const primaryEnvId = (primaryEnvironment?.environmentId ?? environmentId ?? null) as EnvironmentId | null;
  const targetEnvId = (environmentId ?? null) as EnvironmentId | null;
  const isDistinctEnv = Boolean(primaryEnvId && targetEnvId && primaryEnvId !== targetEnvId);

  const { favorites: primaryFavorites } = useEnvironmentModelPreferences(primaryEnvId);
  const { favorites: envFavorites } = useEnvironmentModelPreferences(targetEnvId);
  const togglePrimaryFavorite = useToggleEnvironmentModelFavorite(primaryEnvId);
  const toggleEnvFavorite = useToggleEnvironmentModelFavorite(targetEnvId);

  const favorites = useMemo(() => {
    if (!isDistinctEnv) return envFavorites;
    if (envFavorites.length === 0) return primaryFavorites;
    if (primaryFavorites.length === 0) return envFavorites;
    const seen = new Set<string>();
    const merged: Array<(typeof primaryFavorites)[number]> = [];
    for (const fav of primaryFavorites) {
      const key = providerModelKey(fav.provider, fav.model);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(fav);
      }
    }
    for (const fav of envFavorites) {
      const key = providerModelKey(fav.provider, fav.model);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(fav);
      }
    }
    return merged;
  }, [isDistinctEnv, primaryFavorites, envFavorites]);

  const toggleFavorite = useCallback(
    (provider: Parameters<typeof togglePrimaryFavorite>[0], model: string) => {
      if (!isDistinctEnv) {
        toggleEnvFavorite(provider, model);
        return;
      }
      const key = providerModelKey(provider, model);
      const inPrimary = primaryFavorites.some(
        (fav) => providerModelKey(fav.provider, fav.model) === key,
      );
      const inEnv = envFavorites.some(
        (fav) => providerModelKey(fav.provider, fav.model) === key,
      );
      if (inPrimary || !inEnv) {
        togglePrimaryFavorite(provider, model);
      }
      if (inEnv) {
        toggleEnvFavorite(provider, model);
      }
    },
    [isDistinctEnv, primaryFavorites, envFavorites, togglePrimaryFavorite, toggleEnvFavorite],
  );

  return { favorites, toggleFavorite };
}
