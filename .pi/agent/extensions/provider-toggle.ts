import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext, type ScopedModel } from "@earendil-works/pi-coding-agent";

const planEntry = "provider-toggle-plan";
const tierConfigurationPath = join(getAgentDir(), "model-tiers.json");
type ProviderPlan = "claude" | "codex";
interface PlanTiers {
  fast: string;
  default: string;
  large: string;
  extraScopedModels?: string[];
}

function loadPlanTiers(plan: ProviderPlan): PlanTiers {
  const configuration: PlanTiers & { codex?: Partial<PlanTiers> } = JSON.parse(readFileSync(tierConfigurationPath, "utf8"));
  if (plan === "codex" && !configuration.codex) throw new Error("model-tiers.json has no Codex plan");
  return plan === "codex" ? { ...configuration, ...configuration.codex } : configuration;
}

function modelReference(model: NonNullable<ExtensionContext["model"]>) {
  return `${model.provider}/${model.id}`;
}

// Pi 1.10 exposes the live scope array to extensions but has no public
// setter. Change that array in place so native cycling and /scoped-models agree.
function mutableSessionScope(context: ExtensionContext): ScopedModel[] | undefined {
  const scope = context.scopedModels;
  return Array.isArray(scope) && Object.isExtensible(scope) ? scope : undefined;
}

export default function providerToggle(pi: ExtensionAPI) {
  let activePlan: ProviderPlan = "claude";
  let switchingPlan = false;
  const description = "Switch the chat plan, scoped models, and shared model tiers";

  function modelsForPlan(plan: ProviderPlan, tiers: PlanTiers, context: ExtensionContext): ScopedModel[] {
    const configuredClaudeScope = (pi.getSettings().enabledModels ?? [])
      .filter((reference) => !reference.startsWith("openai-codex/"));
    const references = plan === "codex"
      ? [tiers.default, tiers.fast, tiers.large, ...(tiers.extraScopedModels ?? [])]
      : [...configuredClaudeScope, tiers.large, tiers.fast, tiers.default];
    const availableModels = new Map(context.modelRegistry.getAvailable().map((model) => [modelReference(model), model]));
    return [...new Set(references)].flatMap((reference) => {
      const model = availableModels.get(reference);
      return model ? [{ model }] : [];
    });
  }

  function restorePlan(context: ExtensionContext, preserveStartupScope = false) {
    const storedPlan = context.sessionManager.getBranch()
      .findLast((entry) => entry.type === "custom" && entry.customType === planEntry);
    const plan = storedPlan?.type === "custom" ? storedPlan.data : undefined;
    activePlan = plan === "codex" || plan === "claude"
      ? plan
      : context.model?.provider === "openai-codex" ? "codex" : "claude";
    if (preserveStartupScope && !plan && activePlan === "claude") return;
    const scope = mutableSessionScope(context);
    const models = modelsForPlan(activePlan, loadPlanTiers(activePlan), context);
    if (scope && models.length > 0) scope.splice(0, scope.length, ...models);
  }

  pi.on("session_start", (event, context) => restorePlan(context, event.reason === "startup"));
  pi.on("session_tree", (_event, context) => restorePlan(context));

  async function toggleProvider(context: ExtensionContext) {
    if (switchingPlan || !context.isIdle()) {
      context.ui.notify("Wait for the current operation to finish before switching plans.", "warning");
      return;
    }

    const scope = mutableSessionScope(context);
    if (!scope) {
      context.ui.notify("This Pi version does not support changing the scoped models from the toggle.", "warning");
      return;
    }

    const nextPlan = activePlan === "codex" ? "claude" : "codex";
    const previousModel = context.model;
    let modelChanged = false;
    switchingPlan = true;
    try {
      const tiers = loadPlanTiers(nextPlan);
      const models = modelsForPlan(nextPlan, tiers, context);
      const defaultModel = models.find(({ model }) => modelReference(model) === tiers.default)?.model;
      if (!defaultModel) {
        const provider = nextPlan === "codex" ? "openai-codex" : "anthropic";
        context.ui.notify(`Cannot find ${tiers.default}. Check /model or sign in with /login ${provider}.`, "warning");
        return;
      }
      const keepFastModel = previousModel && modelReference(previousModel) === tiers.fast;
      if (!keepFastModel) {
        if (!(await pi.setModel(defaultModel))) {
          context.ui.notify(`Sign in with /login ${defaultModel.provider} before switching.`, "warning");
          return;
        }
        const activeModel = context.sessionManager.buildSessionProjection().model;
        if (activeModel?.provider !== defaultModel.provider || activeModel.modelId !== defaultModel.id) return;
        modelChanged = true;
      }

      const dotfilesDirectory = resolve(dirname(realpathSync(tierConfigurationPath)), "../..");
      const result = await pi.exec(join(dotfilesDirectory, "tasks", "model-tiers"), ["--plan", nextPlan], {
        cwd: dotfilesDirectory,
        timeout: 20_000,
        maxBuffer: 16_384,
      });
      if (result.code !== 0) {
        throw new Error(result.stderr.trim() || `model-tiers exited with code ${result.code}`);
      }

      scope.splice(0, scope.length, ...models);
      activePlan = nextPlan;
      pi.appendEntry(planEntry, activePlan);
      const label = activePlan === "codex" ? "Codex" : "Claude";
      const selectedModel = keepFastModel ? tiers.fast : modelReference(defaultModel);
      context.ui.notify(`${label} plan: ${selectedModel}. Shared tiers updated; /reload when subagents are idle.`, "info");
    } catch (error) {
      context.ui.notify(`Could not switch plans: ${error instanceof Error ? error.message : String(error)}`, "error");
      if (modelChanged && previousModel) {
        const restored = await pi.setModel(previousModel).catch(() => false);
        if (!restored) context.ui.notify("Could not restore the previous model. Select it with /model.", "warning");
      }
    } finally {
      switchingPlan = false;
    }
  }

  pi.registerCommand("provider-toggle", { description, handler: (_arguments, context) => toggleProvider(context) });
  pi.registerShortcut("alt+m", { description, handler: toggleProvider });
}
