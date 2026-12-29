import type { Configuration, DefinePluginOptions, Plugin } from '@rspack/core'

import {
  createMpaHtmlPlugins,
  CreatePlugins,
} from '../bundler/rspack/loader-plugin-helper'
import { CreatePluginHelper } from '../bundler/rspack/plugin-factory'
import { createBuildPlan, type BuildPlan } from '../build-plan'
import type { CompileContext } from '../compile/compile-context'
import { createRspackPerformanceConfig } from '../compile/web/rspack-performance-config'
import { isFederationEnabled } from '../federation/build-plan'
import { createFederationDeliveryPlugin } from '../federation/bundle-remotes'
import type { IkarosLifecycleContext } from './plugin-api'
import type { IkarosPlugin } from '../config/user-config'
import { createCdnExternals } from '../plugins/cdn-plugin'
import { PreWarningsPlugin } from '../plugins/pre-warnings-plugin'
import StatsPlugin from '../plugins/stats-plugin'
import { createProjectRequire } from '../shared/optional-dependency'

function toPluginList(plugin: Plugin | Plugin[] | undefined): Plugin[] {
  if (!plugin) {
    return []
  }

  return Array.isArray(plugin) ? plugin : [plugin]
}

function appendRspackPlugins(
  bundlerConfig: Configuration,
  plugins: Array<Plugin | Plugin[] | undefined>,
): Configuration {
  const nextPlugins = [...(bundlerConfig.plugins ?? [])]

  for (const plugin of plugins) {
    nextPlugins.push(...toPluginList(plugin))
  }

  return {
    ...bundlerConfig,
    plugins: nextPlugins,
  }
}

function mergeRspackConfig(
  bundlerConfig: Configuration,
  overrides: Partial<Configuration>,
): Configuration {
  const {
    plugins: overridePlugins,
    experiments: overrideExperiments,
    ...rest
  } = overrides
  const merged: Configuration = {
    ...bundlerConfig,
    ...rest,
    experiments: overrideExperiments
      ? {
          ...(bundlerConfig.experiments ?? {}),
          ...overrideExperiments,
        }
      : bundlerConfig.experiments,
  }

  return overridePlugins === undefined
    ? merged
    : appendRspackPlugins(merged, [overridePlugins as Plugin | Plugin[]])
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function mergeRspackExternals(
  current: Configuration['externals'],
  next: Record<string, string>,
): Configuration['externals'] {
  if (current === undefined) {
    return next
  }

  if (isPlainRecord(current)) {
    return {
      ...current,
      ...next,
    } as Configuration['externals']
  }

  return current
}

function getPlan({
  plan,
  compileContext,
  config,
}: IkarosLifecycleContext): BuildPlan {
  if (plan) return plan
  // The testing API also accepts raw bundler configs without a platform plan.
  const target = config.isElectron ? 'electron-renderer' : 'web'
  return createBuildPlan({
    id: target,
    target,
    platform: config.isElectron ? 'desktopClient' : 'web',
    command: compileContext.command,
    mode: compileContext.options.mode,
    context: compileContext.context,
    contextPkg: compileContext.contextPkg,
    env: compileContext.env,
    config,
  })
}

function isLibraryBuild(plan: BuildPlan): boolean {
  return plan.command === 'build' && Boolean(plan.library)
}

function createRspackCoreFrameworkPlugin(
  compileContext: CompileContext,
): IkarosPlugin {
  return {
    name: 'ikaros:rspack-core',
    setup(api) {
      api.modifyRspackPlugins((plugins, context) => {
        const plan = getPlan(context)
        const isDev = plan.command === 'server'
        const env = isDev ? 'development' : 'production'
        const pluginHelper = new CreatePlugins({
          env,
          mode: plan.mode,
          context: plan.context,
        })
        const warnings = [...compileContext.preWarnings]

        pluginHelper.useDefaultEnvPlugin({
          extEnv: plan.source.define,
          env: plan.env as DefinePluginOptions,
        })

        if (
          !isLibraryBuild(plan) &&
          (plan.target === 'web' || plan.target === 'electron-renderer')
        ) {
          const mpaPlugins = createMpaHtmlPlugins(
            plan.entries,
            plan.dev.pages,
            warnings,
          )
          pluginHelper.useCopyPlugin()
          for (const [index, plugin] of mpaPlugins.entries()) {
            pluginHelper.addPlugin(`html:mpa:${index}`, plugin)
          }
        }

        pluginHelper.addPlugin(
          'pre-warnings',
          new PreWarningsPlugin(warnings, plan.log.level === 'quiet'),
        )

        for (const item of pluginHelper.endWithIds()) {
          plugins.append(item.id, item.value)
        }
      })
    },
  }
}

function createRspackPerformanceFrameworkPlugin(): IkarosPlugin {
  return {
    name: 'ikaros:rspack-performance',
    setup(api) {
      api.modifyRspackConfig((bundlerConfig, context) => {
        const plan = getPlan(context)
        if (isLibraryBuild(plan)) {
          return bundlerConfig
        }

        return mergeRspackConfig(
          bundlerConfig as Configuration,
          createRspackPerformanceConfig(plan),
        )
      })
    },
  }
}

function createRspackStatsFrameworkPlugin(): IkarosPlugin {
  return {
    name: 'ikaros:rspack-stats',
    setup(api) {
      api.modifyRspackPlugins((plugins, context) => {
        plugins.append('stats', new StatsPlugin(getPlan(context)))
      })
    },
  }
}

function createRspackOutputFrameworkPlugin(): IkarosPlugin {
  return {
    name: 'ikaros:rspack-output',
    setup(api) {
      api.modifyRspackPlugins((plugins, context) => {
        const plan = getPlan(context)
        const helper = new CreatePluginHelper(plan)

        plugins.append('sourcemap', helper.createSourceMapPlugin())
        plugins.append('css-extract', helper.createCssExtractPlugin())
        plugins.append('doctor', helper.createDoctorPlugin())
        plugins.append('gzip', helper.createGzipPlugin())
      })
    },
  }
}

function createRspackCdnFrameworkPlugin(): IkarosPlugin {
  return {
    name: 'ikaros:rspack-cdn',
    setup(api) {
      api.modifyRspackPlugins((plugins, context) => {
        const plan = getPlan(context)
        if (isLibraryBuild(plan)) {
          return
        }

        const helper = new CreatePluginHelper(plan)
        plugins.append('cdn', helper.createCdnPlugin())
      })

      api.modifyRspackConfig((bundlerConfig, context) => {
        const plan = getPlan(context)
        if (isLibraryBuild(plan)) {
          return bundlerConfig
        }

        const cdnModules = plan.adapterOptions.rspack?.cdn.modules
        if (!cdnModules?.length) {
          return bundlerConfig
        }

        return {
          ...bundlerConfig,
          externals: mergeRspackExternals(
            bundlerConfig.externals,
            createCdnExternals(cdnModules),
          ),
        }
      })
    },
  }
}

function createRspackEcosystemFrameworkPlugin(): IkarosPlugin {
  return {
    name: 'ikaros:rspack-ecosystem',
    setup(api) {
      api.modifyRspackPlugins((plugins, context) => {
        const plan = getPlan(context)
        const helper = new CreatePluginHelper(plan)

        if (isLibraryBuild(plan)) {
          plugins.append(
            'dependency-cycle',
            helper.createDependencyCyclePlugin(),
          )
          return
        }

        plugins.append(
          'module-federation',
          helper.createModuleFederationPlugin(),
        )
        const remotes = plan.federation?.bundleRemotes
        if (
          plan.command === 'build' &&
          isFederationEnabled(plan) &&
          remotes?.length
        ) {
          plugins.append(
            'federation-delivery',
            createFederationDeliveryPlugin(
              {
                context: plan.context,
                contextRequire: createProjectRequire(plan.context),
              },
              remotes,
              plan.federation,
            ),
          )
        }
        plugins.append('dependency-cycle', helper.createDependencyCyclePlugin())
        plugins.append(
          'user:rspack-plugins',
          plan.adapterOptions.rspack?.plugins,
        )
      })
    },
  }
}

export function createBuiltinPlugins(
  compileContext: CompileContext,
): IkarosPlugin[] {
  return [
    createRspackCoreFrameworkPlugin(compileContext),
    createRspackPerformanceFrameworkPlugin(),
    createRspackStatsFrameworkPlugin(),
    createRspackOutputFrameworkPlugin(),
    createRspackCdnFrameworkPlugin(),
    createRspackEcosystemFrameworkPlugin(),
  ]
}
