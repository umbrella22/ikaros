import {
  applyAdapterCapabilities,
  assertBuildPlansFromPlatform,
  createBuildPlanExecutor,
  type BuildPlan,
} from '../build-plan'
import type { NormalizedConfig } from '../config/normalize-config'
import type { UserConfig } from '../config/user-config'
import { createBuiltinPlugins } from '../core/builtin-plugins'
import {
  createPluginManager,
  type CreatePluginManagerOptions,
} from '../core/plugin-manager'
import { resolveFederationPlans } from '../federation/build-plan'
import { createPlatformAdapter } from '../platform/platform-factory'
import type { CompileContext } from './compile-context'
import { resolveWebPreConfig } from './web/resolve-web-preconfig'

interface ResolutionObserver {
  currentConfig: (config: UserConfig | undefined) => void
  beforeNormalizationHooks: (config: NormalizedConfig) => void
  normalized: (config: NormalizedConfig) => void
  platformPlans?: (plans: BuildPlan[]) => void
  observeHook?: CreatePluginManagerOptions['observeHook']
}

// Inspect and execution must consume the same post-hook plans. Only inspect
// snapshots intermediate values, before subsequent hooks can mutate them.
export async function resolveBuildSession(
  ctx: CompileContext,
  observer?: ResolutionObserver,
) {
  const pluginManager = createPluginManager({
    compileContext: ctx,
    builtinPlugins: createBuiltinPlugins(ctx),
    plugins: ctx.userConfig?.plugins ?? [],
    observeHook: observer?.observeHook,
  })
  await pluginManager.init()
  const userConfig = await pluginManager.applyIkarosConfig(ctx.userConfig)
  observer?.currentConfig(userConfig)
  const compileContext = { ...ctx, userConfig }
  const platform = createPlatformAdapter(ctx.options.platform, {
    context: ctx.context,
  })
  const baseConfig = await resolveWebPreConfig({
    command: ctx.command,
    context: ctx.context,
    resolveContext: ctx.resolveContext,
    getUserConfig: async () => userConfig,
    isElectron: platform.name === 'desktopClient',
  })
  observer?.beforeNormalizationHooks(baseConfig)
  const normalizedConfig = await pluginManager.applyNormalizedConfig(baseConfig)
  observer?.normalized(normalizedConfig)
  const basePlans = await platform.createPlans({
    command: ctx.command,
    compileContext,
    config: normalizedConfig,
  })
  assertBuildPlansFromPlatform(basePlans)
  observer?.platformPlans?.(basePlans)
  const plans = await resolveFederationPlans(
    applyAdapterCapabilities(await pluginManager.applyBuildPlans(basePlans)),
  )
  const executor = createBuildPlanExecutor({ compileContext, pluginManager })
  return {
    platform,
    compileContext,
    pluginManager,
    plans,
    executor,
  }
}
