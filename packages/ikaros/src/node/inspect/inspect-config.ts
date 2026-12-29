import { isAbsolute, resolve } from 'node:path'

import fse from 'fs-extra'

import type { BuildPlan } from '../build-plan'
import { resolveBuildSession } from '../compile/resolve-build-session'
import {
  createFieldExplanation,
  type InspectExplanation,
} from './explain-field'
import type { BundlerAdapter } from '../bundler/types'
import {
  Command,
  createCompileContext,
  type CompileEnvInfo,
  type CompileContext,
  type CompileOptions,
} from '../compile/compile-context'
import { collectAdapterConfigFiles } from '../federation/build-plan'
import type { PluginTraceEntry } from '../core/plugin-manager'
import type { IkarosPluginHooks } from '../core/plugin-api'
import { resolveConfigPath } from '../config/config-loader'
import type { UserConfig } from '../config/user-config'
import {
  explainNormalizedConfig,
  type NormalizeConfigDiagnostics,
  type NormalizedConfig,
} from '../config/normalize-config'
import {
  resolveWatchdogWatchPlan,
  type WatchdogWatchPlan,
} from '../watchdog/watchdog'
import {
  serializeConfig,
  type SerializedInspectValue,
} from './serialize-config'

export type InspectHookDiagnostics = {
  [K in keyof IkarosPluginHooks]: string[]
}

export type InspectEnvDiagnostics = CompileEnvInfo
export type InspectWatchDiagnostics = WatchdogWatchPlan

export type InspectResolutionDiagnostics = NormalizeConfigDiagnostics

export interface InspectConfigParams {
  options: CompileOptions
  explain?: string
  command?: Command
  configFile?: string
  context?: string
  writeToDisk?: boolean
  outputFile?: string
}

export type SerializedBuildPlan = Pick<BuildPlan, 'id' | 'target' | 'bundler'> &
  Record<string, SerializedInspectValue>

function serializeById(
  values: Record<string, unknown>,
): Record<string, SerializedInspectValue> {
  return Object.fromEntries(
    Object.entries(values).map(([id, value]) => [id, serializeConfig(value)]),
  )
}

export interface InspectConfigResult {
  schemaVersion: 1
  explanation?: InspectExplanation
  command: Command
  context: string
  platform: CompileOptions['platform']
  mode?: string
  resolvedConfigPath?: string
  env: SerializedInspectValue
  preWarnings: SerializedInspectValue
  rawConfig: SerializedInspectValue
  currentConfig: SerializedInspectValue
  normalizedConfig: SerializedInspectValue
  buildPlans: SerializedBuildPlan[]
  bundlerConfigs: Record<string, SerializedInspectValue>
  diagnostics: {
    bundler: BundlerAdapter['name'] | 'mixed'
    frameworkPlugins: string[]
    hooks: InspectHookDiagnostics
    planBundlers: Record<string, BundlerAdapter['name']>
    planBundlerPluginNames: Record<string, string[]>
    planCapabilities: Record<string, SerializedInspectValue>
    planProvenance: Record<string, SerializedInspectValue>
    planDiagnostics: Record<string, SerializedInspectValue>
    pluginTraces: PluginTraceEntry[]
    resolution: InspectResolutionDiagnostics
    env: InspectEnvDiagnostics
    watch: InspectWatchDiagnostics
  }
  outputFile?: string
}

function createEnvDiagnostics(
  compileContext: CompileContext,
): InspectEnvDiagnostics {
  return (
    compileContext.envInfo ?? {
      filePaths: [],
      loadedFiles: [],
      keySources: {},
    }
  )
}

function readPluginName(plugin: unknown): string | undefined {
  if (
    plugin &&
    typeof plugin === 'object' &&
    'name' in plugin &&
    typeof plugin.name === 'string'
  ) {
    return plugin.name
  }

  if (
    plugin &&
    typeof plugin === 'object' &&
    'constructor' in plugin &&
    plugin.constructor &&
    typeof plugin.constructor === 'function'
  ) {
    return plugin.constructor.name
  }

  return undefined
}

function collectBundlerPluginNames(config: unknown): string[] {
  const names: string[] = []

  const collect = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        collect(item)
      }
      return
    }

    if (!value || typeof value !== 'object') {
      return
    }

    if ('plugins' in value && Array.isArray(value.plugins)) {
      for (const plugin of value.plugins) {
        const name = readPluginName(plugin)
        if (name) {
          names.push(name)
        }
      }
    }
  }

  collect(config)
  return names
}

function getPrimaryBundlerName(
  plans: BuildPlan[],
): BundlerAdapter['name'] | 'mixed' {
  const names = new Set(plans.map((plan) => plan.bundler))
  if (names.size === 1) {
    return plans[0]?.bundler ?? 'rspack'
  }

  return 'mixed'
}

function resolveInspectOutputFile(params: {
  context: string
  outputFile?: string
}): string {
  const { context, outputFile } = params

  if (!outputFile) {
    return resolve(context, 'ikaros.inspect.json')
  }

  return isAbsolute(outputFile) ? outputFile : resolve(context, outputFile)
}

function resolutionInput(config?: UserConfig): UserConfig {
  return {
    app: { target: config?.app?.target },
    output: { base: config?.output?.base },
    dev: { port: config?.dev?.port },
  }
}

export async function inspectConfig(
  params: InspectConfigParams,
): Promise<InspectConfigResult> {
  const command = params.command ?? Command.BUILD
  const field =
    params.explain === undefined
      ? undefined
      : createFieldExplanation(params.explain)
  let compileContext: CompileContext | undefined
  let sourceUserConfig: UserConfig | undefined

  try {
    compileContext = await createCompileContext(
      {
        command,
        options: params.options,
        configFile: params.configFile,
        context: params.context,
      },
      (input) => {
        field?.onConfigInput(input)
        sourceUserConfig = resolutionInput(input as UserConfig)
      },
    )

    const rawConfig = serializeConfig(compileContext.userConfig)
    const beforeConfigHooks = resolutionInput(compileContext.userConfig)
    let currentConfig: SerializedInspectValue = serializeConfig(undefined)
    let normalizedConfig: SerializedInspectValue = serializeConfig(undefined)
    let currentInput: UserConfig | undefined
    let baseNormalizedConfig: NormalizedConfig | undefined
    let resolution!: InspectResolutionDiagnostics
    const { pluginManager, plans, executor } = await resolveBuildSession(
      compileContext,
      {
        currentConfig: (config) => {
          currentConfig = serializeConfig(config)
          currentInput = resolutionInput(config)
        },
        beforeNormalizationHooks: (config) => {
          baseNormalizedConfig = { ...config }
        },
        normalized: (config) => {
          normalizedConfig = serializeConfig(config)
          resolution = explainNormalizedConfig({
            command,
            userConfig: currentInput,
            sourceUserConfig: sourceUserConfig ?? beforeConfigHooks,
            beforeConfigHooks,
            normalizedConfig: config,
            baseNormalizedConfig,
          })
        },
        platformPlans: field?.platformPlans,
        observeHook: field?.observeHook,
      },
    )
    const watchDiagnostics = await resolveWatchdogWatchPlan({
      context: compileContext.context,
      configFile: compileContext.configFile,
      mode: compileContext.options.mode,
      additionalConfigFiles: collectAdapterConfigFiles(plans),
    })
    const planBundlerConfigs: Record<string, unknown> = Object.create(null)
    for (const plan of plans) {
      if (
        plan.capabilities.some(
          ({ id, status }) => id === 'federation' && status === 'unsupported',
        )
      )
        continue
      planBundlerConfigs[plan.id] = await executor.createConfig(plan)
    }

    const planBundlerPluginNames = Object.fromEntries(
      Object.entries(planBundlerConfigs).map(([id, config]) => [
        id,
        collectBundlerPluginNames(config),
      ]),
    )

    const envInfo = createEnvDiagnostics(compileContext)
    const result: InspectConfigResult = {
      schemaVersion: 1,
      ...(field
        ? {
            explanation: field.finish(
              plans,
              planBundlerConfigs,
              planBundlerPluginNames,
              normalizedConfig,
              envInfo.keySources,
              resolution,
            ),
          }
        : {}),
      command,
      context: compileContext.context,
      platform: compileContext.options.platform,
      mode: compileContext.options.mode,
      resolvedConfigPath: await resolveConfigPath({
        configFile: compileContext.configFile,
        context: compileContext.context,
      }),
      env: serializeConfig(compileContext.env),
      preWarnings: serializeConfig(compileContext.preWarnings),
      rawConfig,
      currentConfig,
      normalizedConfig,
      buildPlans: serializeConfig(plans) as SerializedBuildPlan[],
      bundlerConfigs: serializeById(planBundlerConfigs),
      diagnostics: {
        bundler: getPrimaryBundlerName(plans),
        frameworkPlugins: pluginManager.getPluginNames(),
        hooks: pluginManager.getHookTapNames(),
        planBundlers: Object.fromEntries(
          plans.map((plan) => [plan.id, plan.bundler]),
        ),
        planBundlerPluginNames,
        planCapabilities: serializeById(
          Object.fromEntries(plans.map((plan) => [plan.id, plan.capabilities])),
        ),
        planProvenance: serializeById(
          Object.fromEntries(plans.map((plan) => [plan.id, plan.provenance])),
        ),
        planDiagnostics: serializeById(
          Object.fromEntries(plans.map((plan) => [plan.id, plan.diagnostics])),
        ),
        pluginTraces: pluginManager.getPluginTraces(),
        resolution,
        env: envInfo,
        watch: watchDiagnostics,
      },
    }

    if (params.writeToDisk) {
      const outputFile = resolveInspectOutputFile({
        context: compileContext.context,
        outputFile: params.outputFile,
      })
      result.outputFile = outputFile
      await fse.outputFile(outputFile, JSON.stringify(result, null, 2))
    }

    return result
  } finally {
    compileContext?.envCleanup()
  }
}
