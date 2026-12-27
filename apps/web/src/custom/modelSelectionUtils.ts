import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  ProviderOptionSelection,
  SelectProviderOptionDescriptor,
} from "@t3tools/contracts/model";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";

export interface ModelOptionSelection {
  id: string;
  value: string | boolean;
}

export interface ModelEndpointSpec {
  providerInstanceId: string;
  model: string;
  effortHint?: string | undefined;
  options?: ModelOptionSelection[] | undefined;
}

export function resolveReasoningDescriptor(
  model: ServerProviderModel | null | undefined,
): SelectProviderOptionDescriptor | null {
  const descriptors = model?.capabilities?.optionDescriptors;
  if (!descriptors || descriptors.length === 0) return null;
  for (const d of descriptors) {
    if (d.type === "select" && d.role === "reasoning") return d;
  }
  for (const d of descriptors) {
    if (d.type === "select" && /effort|thought|reason|thinking|variant/i.test(d.id)) return d;
  }
  return null;
}

/**
 * Resolves a configured provider/model/effort against the live ServerProvider list
 * for an environment. Handles cross-provider reasoning option IDs (`thought_level` on Antigravity,
 * `effort` on Claude, `reasoningEffort` on Codex) automatically without hardcoding.
 */
export function resolveSeatModelSelection(
  spec: ModelEndpointSpec,
  providers: readonly ServerProvider[],
): {
  selection: ModelSelection;
  resolvedProvider: ServerProvider | null;
  resolvedModel: ServerProviderModel | null;
  effortLabel: string | null;
} {
  const enabledProviders = providers.filter((p) => p.enabled && p.models.length > 0);
  const exactProvider =
    providers.find((p) => String(p.instanceId) === spec.providerInstanceId) ??
    enabledProviders.find((p) => String(p.driver) === spec.providerInstanceId) ??
    enabledProviders[0] ??
    null;

  const instanceId = (exactProvider?.instanceId ??
    spec.providerInstanceId) as ModelSelection["instanceId"];

  const exactModel =
    exactProvider?.models.find((m) => m.slug === spec.model) ??
    exactProvider?.models.find((m) => m.aliases?.includes(spec.model)) ??
    exactProvider?.models.find((m) => m.isDefault) ??
    exactProvider?.models[0] ??
    null;

  const modelSlug = exactModel?.slug ?? spec.model;

  const explicitOptions: ProviderOptionSelection[] = (spec.options ?? []).map((opt) => ({
    id: opt.id,
    value: opt.value,
  }));

  const reasoningDesc = resolveReasoningDescriptor(exactModel);
  let effortLabel: string | null = null;

  if (reasoningDesc) {
    const existingOpt = explicitOptions.find((o) => o.id === reasoningDesc.id);
    if (existingOpt) {
      const matchedChoice = reasoningDesc.options.find(
        (c) => c.id === String(existingOpt.value),
      );
      effortLabel = matchedChoice?.label ?? String(existingOpt.value);
    } else if (spec.effortHint) {
      const target = spec.effortHint.toLowerCase();
      const matchedChoice =
        reasoningDesc.options.find((c) => c.id.toLowerCase() === target) ??
        reasoningDesc.options.find((c) => c.label.toLowerCase() === target) ??
        reasoningDesc.options.find((c) => c.id.toLowerCase().includes(target));
      if (matchedChoice) {
        explicitOptions.push({ id: reasoningDesc.id, value: matchedChoice.id });
        effortLabel = matchedChoice.label;
      }
    }
  } else if (spec.effortHint) {
    effortLabel = spec.effortHint;
  }

  const selection: ModelSelection =
    explicitOptions.length > 0
      ? { instanceId, model: modelSlug, options: explicitOptions }
      : { instanceId, model: modelSlug };

  return {
    selection,
    resolvedProvider: exactProvider,
    resolvedModel: exactModel,
    effortLabel,
  };
}
