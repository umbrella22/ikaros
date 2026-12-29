import type { Configuration } from '@rspack/core'
import type { BuildPlan } from '../build-plan'
import {
  assertBuildPlanShape,
  assertBuildPlansShape,
} from '../build-plan/build-plan-shape'
import type { CompileContext } from '../compile/compile-context'
import type { NormalizedConfig } from '../config/normalize-config'
import type {
  IkarosPlugin,
  ResolvedUserConfig,
  UserConfig,
} from '../config/user-config'
import {
  createIkarosPluginAPI,
  type IkarosAfterBuildContext,
  type IkarosLifecycleContext,
  type IkarosPluginTraceEntry,
  type IkarosPluginHooks,
  type ModifyBuildPlanContext,
  type ModifyBuildPlansContext,
  type ModifyBundlerConfigContext,
  type ModifyIkarosConfigContext,
  type ModifyNormalizedConfigContext,
  type ViteConfigLike,
} from './plugin-api'
import {
  createAsyncHook,
  createAsyncWaterfallHook,
  type ObserveWaterfall,
} from './hooks'
import type {
  RspackPluginRegistry,
  RspackRuleRegistry,
} from '../bundler/rspack/semantic-registry'
import { applyRspackSemanticHooks } from '../bundler/rspack/apply-rspack-semantics'
import { isFederationDeliveryPlugin } from '../federation/bundle-remotes'
import { BROWSERSLIST } from '../shared/constants'
import { logger } from '../shared/logger'

export interface CreatePluginManagerOptions {
  compileContext: CompileContext
  observeHook?: (
    hook: keyof IkarosPluginHooks,
    planId?: string,
  ) => ObserveWaterfall
  builtinPlugins?: IkarosPlugin[]
  plugins?: IkarosPlugin[]
}

export interface PluginManagerDiagnostics {
  plugins: string[]
  hooks: {
    [K in keyof IkarosPluginHooks]: string[]
  }
}

type PluginOrigin = 'builtin' | 'user'

type PluginRecord = {
  plugin: IkarosPlugin
  origin: PluginOrigin
  index: number
}

export type PluginTraceEntry = IkarosPluginTraceEntry

export class PluginSetMutationError extends Error {
  readonly code = 'PLUGIN_SET_IMMUTABLE'

  constructor() {
    super(
      '[ikaros] plugin set is fixed when the CLI compilation session starts; register plugins in the loaded config instead of modifyIkarosConfig',
    )
    this.name = 'PluginSetMutationError'
  }
}

type BuildPlanBrowserSettings = {
  target: BuildPlan['app']['target']
  browserslist: string
}

function getPlanBrowserSettings(plan: BuildPlan): BuildPlanBrowserSettings {
  return {
    target: plan.app.target,
    browserslist: plan.source.browserslist,
  }
}

function updatePlanBrowserPreset(
  plan: BuildPlan,
  previous?: BuildPlanBrowserSettings,
): BuildPlan {
  const target = plan.app.target
  if (
    !previous ||
    previous.target === target ||
    previous.browserslist !== plan.source.browserslist ||
    previous.browserslist !== BROWSERSLIST[previous.target].join(',')
  ) {
    return plan
  }

  return {
    ...plan,
    source: { ...plan.source, browserslist: BROWSERSLIST[target].join(',') },
  }
}

export class PluginManager {
  private readonly compileContext: CompileContext
  private readonly observeHook: CreatePluginManagerOptions['observeHook']
  private readonly pluginRecords: PluginRecord[] = []
  private readonly configuredUserPlugins: IkarosPlugin[]
  private readonly userPluginsWereConfigured: boolean

  private userConfig: ResolvedUserConfig | undefined
  private normalizedConfig: NormalizedConfig | undefined
  private initialized = false
  private readonly traces: PluginTraceEntry[] = []

  private readonly hooks: IkarosPluginHooks = {
    modifyIkarosConfig: createAsyncWaterfallHook<
      UserConfig | undefined,
      ModifyIkarosConfigContext
    >(),
    modifyNormalizedConfig: createAsyncWaterfallHook<
      NormalizedConfig,
      ModifyNormalizedConfigContext
    >(),
    modifyRspackConfig: createAsyncWaterfallHook<
      Configuration,
      ModifyBundlerConfigContext<Configuration>
    >(),
    modifyViteConfig: createAsyncWaterfallHook<
      ViteConfigLike,
      ModifyBundlerConfigContext<ViteConfigLike>
    >(),
    modifyBuildPlans: createAsyncWaterfallHook<
      BuildPlan[],
      ModifyBuildPlansContext
    >(),
    modifyBuildPlan: createAsyncWaterfallHook<
      BuildPlan,
      ModifyBuildPlanContext
    >(),
    modifyRspackRules: createAsyncHook<{
      rules: RspackRuleRegistry
      context: IkarosLifecycleContext
    }>(),
    modifyRspackPlugins: createAsyncHook<{
      plugins: RspackPluginRegistry
      context: IkarosLifecycleContext
    }>(),
    onBeforeCreateCompiler: createAsyncHook<IkarosLifecycleContext>(),
    onBeforeBuild: createAsyncHook<IkarosLifecycleContext>(),
    onAfterBuild: createAsyncHook<IkarosAfterBuildContext>(),
    onCloseBuild: createAsyncHook<IkarosLifecycleContext>(),
    onBeforeStartDevServer: createAsyncHook<IkarosLifecycleContext>(),
    onAfterStartDevServer: createAsyncHook<IkarosLifecycleContext>(),
    onCloseDevServer: createAsyncHook<IkarosLifecycleContext>(),
  }

  constructor(options: CreatePluginManagerOptions) {
    this.compileContext = options.compileContext
    this.observeHook = options.observeHook
    this.userConfig = options.compileContext.userConfig
    this.configuredUserPlugins = [...(options.plugins ?? [])]
    this.userPluginsWereConfigured = options.plugins !== undefined

    this.registerPlugins(options.builtinPlugins ?? [], 'builtin')
    this.registerPlugins(this.configuredUserPlugins, 'user')
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return
    }

    this.initialized = true

    for (const { plugin } of this.getSortedPluginRecords()) {
      await this.setupPlugin(plugin)
    }
    this.sortHookTaps()
  }

  private findPluginRecord(pluginName: string): PluginRecord | undefined {
    return this.pluginRecords.find(({ plugin }) => plugin.name === pluginName)
  }

  getPluginNames(): string[] {
    return this.getSortedPluginRecords().map(({ plugin }) => plugin.name)
  }

  getHookTapNames(): PluginManagerDiagnostics['hooks'] {
    return Object.fromEntries(
      Object.entries(this.hooks).map(([name, hook]) => [
        name,
        hook.getTapNames(),
      ]),
    ) as PluginManagerDiagnostics['hooks']
  }

  async applyIkarosConfig(
    config: UserConfig | undefined,
  ): Promise<ResolvedUserConfig | undefined> {
    const nextConfig = await this.hooks.modifyIkarosConfig.call(
      config,
      {
        compileContext: this.compileContext,
      },
      this.observeHook?.('modifyIkarosConfig'),
    )

    if (!nextConfig) {
      this.userConfig = nextConfig
      return nextConfig
    }

    const requestedPlugins = nextConfig.plugins ?? []
    const changedPluginSet =
      requestedPlugins.length !== this.configuredUserPlugins.length ||
      requestedPlugins.some(
        (plugin, index) => plugin !== this.configuredUserPlugins[index],
      )

    if (changedPluginSet) {
      throw new PluginSetMutationError()
    }

    this.userConfig = {
      ...nextConfig,
      plugins: this.userPluginsWereConfigured
        ? [...this.configuredUserPlugins]
        : undefined,
    }

    return this.userConfig
  }

  async applyNormalizedConfig(
    config: NormalizedConfig,
  ): Promise<NormalizedConfig> {
    this.normalizedConfig = await this.hooks.modifyNormalizedConfig.call(
      config,
      {
        compileContext: this.compileContext,
        userConfig: this.userConfig,
      },
      this.observeHook?.('modifyNormalizedConfig'),
    )

    return this.normalizedConfig
  }

  async applyBundlerConfig<TConfig>(
    bundler: 'rspack' | 'vite',
    bundlerConfig: TConfig,
    plan?: BuildPlan,
  ): Promise<TConfig> {
    if (Array.isArray(bundlerConfig)) {
      const nextConfigs = []

      for (const item of bundlerConfig) {
        nextConfigs.push(await this.applyBundlerConfig(bundler, item, plan))
      }

      return nextConfigs as TConfig
    }

    const config = this.requireNormalizedConfig()
    const hookContext = {
      compileContext: this.compileContext,
      config,
      bundler,
      bundlerConfig,
      plan,
    }

    if (bundler === 'vite') {
      const nextConfig = (await this.hooks.modifyViteConfig.call(
        bundlerConfig as ViteConfigLike,
        hookContext as ModifyBundlerConfigContext<ViteConfigLike>,
        this.observeHook?.('modifyViteConfig', plan?.id),
      )) as TConfig
      return nextConfig
    }

    const semanticConfig = await applyRspackSemanticHooks(
      bundlerConfig as Configuration,
      this,
      plan,
    )
    const nextConfig = await this.hooks.modifyRspackConfig.call(
      semanticConfig,
      {
        ...hookContext,
        bundlerConfig: semanticConfig,
      } as ModifyBundlerConfigContext<Configuration>,
      this.observeHook?.('modifyRspackConfig', plan?.id),
    )
    if (
      plan?.command === 'build' &&
      plan.federation?.bundleRemotes?.length &&
      !nextConfig.plugins?.some(isFederationDeliveryPlugin)
    ) {
      throw new Error(
        'federation.bundleRemotes requires the federation-delivery plugin. Refusing to clean unverified output paths.',
      )
    }
    return nextConfig as TConfig
  }

  async applyBuildPlans(plans: BuildPlan[]): Promise<BuildPlan[]> {
    const context = {
      ...this.createLifecycleContext(),
      plans,
    }
    const originalBrowserSettings = new Map(
      plans.map((plan) => [plan.id, getPlanBrowserSettings(plan)]),
    )
    const nextPlans = await this.hooks.modifyBuildPlans.call(
      plans,
      context,
      this.observeHook?.('modifyBuildPlans'),
    )
    assertBuildPlansShape(nextPlans, 'plugin.modifyBuildPlans')
    const result: BuildPlan[] = []

    for (const groupPlan of nextPlans) {
      const plan = updatePlanBrowserPreset(
        groupPlan,
        originalBrowserSettings.get(groupPlan.id),
      )
      const previousBrowserSettings = getPlanBrowserSettings(plan)
      const nextPlan = await this.hooks.modifyBuildPlan.call(
        plan,
        {
          ...this.createLifecycleContext(),
          plan,
        },
        this.observeHook?.('modifyBuildPlan', plan.id),
      )
      assertBuildPlanShape(nextPlan, 'plugin.modifyBuildPlan')
      result.push(updatePlanBrowserPreset(nextPlan, previousBrowserSettings))
    }

    // Individual plan hooks may replace ids; validate the final collection as
    // a whole so downstream adapters never receive ambiguous plan identities.
    assertBuildPlansShape(result, 'plugin.modifyBuildPlans')
    return result
  }

  async applyRspackRules(
    rules: RspackRuleRegistry,
    plan?: BuildPlan,
  ): Promise<void> {
    await this.hooks.modifyRspackRules.call({
      rules,
      context: this.createLifecycleContext(plan),
    })
  }

  async applyRspackPlugins(
    plugins: RspackPluginRegistry,
    plan?: BuildPlan,
  ): Promise<void> {
    await this.hooks.modifyRspackPlugins.call({
      plugins,
      context: this.createLifecycleContext(plan),
    })
  }

  getPluginTraces(): PluginTraceEntry[] {
    return [...this.traces]
  }

  recordTrace(entry: PluginTraceEntry): void {
    this.traces.push(entry)
  }

  async callBeforeCreateCompiler(): Promise<void> {
    await this.hooks.onBeforeCreateCompiler.call(this.createLifecycleContext())
  }

  async callBeforeBuild(): Promise<void> {
    await this.hooks.onBeforeBuild.call(this.createLifecycleContext())
  }

  async callAfterBuild(result?: string): Promise<void> {
    await this.hooks.onAfterBuild.call({
      ...this.createLifecycleContext(),
      result,
    })
  }

  async callOnCloseBuild(): Promise<void> {
    await this.hooks.onCloseBuild.call(this.createLifecycleContext())
  }

  async callBeforeStartDevServer(): Promise<void> {
    await this.hooks.onBeforeStartDevServer.call(this.createLifecycleContext())
  }

  async callAfterStartDevServer(): Promise<void> {
    await this.hooks.onAfterStartDevServer.call(this.createLifecycleContext())
  }

  async callOnCloseDevServer(): Promise<void> {
    await this.hooks.onCloseDevServer.call(this.createLifecycleContext())
  }

  private createLifecycleContext(plan?: BuildPlan): IkarosLifecycleContext {
    return {
      compileContext: this.compileContext,
      config: this.requireNormalizedConfig(),
      plan,
    }
  }

  private async setupPlugin(plugin: IkarosPlugin): Promise<void> {
    await plugin.setup(
      createIkarosPluginAPI({
        pluginName: plugin.name,
        compileContext: this.compileContext,
        hooks: this.hooks,
        getIkarosConfig: () => this.userConfig as UserConfig | undefined,
        getNormalizedConfig: () => this.normalizedConfig,
        recordTrace: (entry) => this.recordTrace(entry),
      }),
    )
  }

  private requireNormalizedConfig(): NormalizedConfig {
    if (!this.normalizedConfig) {
      throw new Error('[ikaros] normalized config is not ready')
    }

    return this.normalizedConfig
  }

  private registerPlugins(plugins: IkarosPlugin[], origin: PluginOrigin): void {
    for (const plugin of plugins) {
      const existing = this.findPluginRecord(plugin.name)
      if (existing) {
        if (existing.plugin !== plugin) {
          const message = `插件 ${plugin.name} 已由 ${existing.origin} 注册，跳过来自 ${origin} 的同名插件。建议运行 inspect 查看插件诊断。`
          logger.warning({ text: message })
          this.recordTrace({
            hook: 'registerPlugin',
            plugin: plugin.name,
            phase: 'warning',
            operation: 'skip-duplicate-plugin',
            target: `${existing.origin}->${origin}`,
            message,
          })
        }
        continue
      }

      const record = {
        plugin,
        origin,
        index: this.pluginRecords.length,
      }
      this.pluginRecords.push(record)
    }
  }

  private getSortedPluginRecords(): PluginRecord[] {
    return this.sortPluginRecords(this.pluginRecords)
  }

  private sortPluginRecords(records: PluginRecord[]): PluginRecord[] {
    return [...records].sort((left, right) => {
      const leftRank = getPluginRank(left)
      const rightRank = getPluginRank(right)

      if (leftRank !== rightRank) {
        return leftRank - rightRank
      }

      const leftOrder = left.plugin.order ?? 0
      const rightOrder = right.plugin.order ?? 0
      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder
      }

      return left.index - right.index
    })
  }

  private sortHookTaps(): void {
    const names = this.getSortedPluginRecords().map(({ plugin }) => plugin.name)

    for (const hook of Object.values(this.hooks)) {
      hook.sort(names)
    }
  }
}

function getPluginRank(record: PluginRecord): number {
  const enforce = record.plugin.enforce

  if (record.origin === 'builtin' && enforce === 'pre') return 0
  if (record.origin === 'user' && enforce === 'pre') return 1
  if (enforce === undefined) return 2
  if (record.origin === 'user' && enforce === 'post') return 3
  return 4
}

export function createPluginManager(
  options: CreatePluginManagerOptions,
): PluginManager {
  return new PluginManager(options)
}
