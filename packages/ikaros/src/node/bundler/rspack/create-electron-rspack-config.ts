import { basename, extname, join } from 'node:path'

import type {
  Configuration,
  DefinePluginOptions,
  RuleSetRule,
} from '@rspack/core'

import { Command } from '../../compile/compile-context'
import { extensions, resolveCLI } from '../../shared/constants'
import type { BuildPlan } from '../../build-plan'
import { CreateLoader, CreatePlugins } from './loader-plugin-helper'
import {
  createRspackWatchOptions,
  rspackTsConfig,
} from '../../compile/web/rspack-config-sections'

function entryFilename(
  target: 'main' | 'preload',
  name: string,
  pattern = '[name].js',
) {
  const file = pattern.replaceAll('[name]', () => name).replaceAll('\\', '/')
  if (
    /[\[\]:\0]/.test(file) ||
    file.split('/').some((part) => !part || part === '..' || part === '.')
  ) {
    throw new Error(
      `electron.${target}.filename 必须是输出目录内的相对文件名，仅支持 [name] 占位符: ${file}`,
    )
  }
  return file
}

function electronExternals(
  deps?: (string | RegExp)[],
): Pick<Configuration, 'externals' | 'externalsType'> {
  const electron = { electron: 'commonjs electron' }
  return deps?.length
    ? { externals: [electron, ...deps], externalsType: 'commonjs' }
    : { externals: electron }
}

function resolveMainEntry(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): string {
  const entry = plan.electron?.main?.entry
  return resolveContext(entry ?? 'src/main/index.ts')
}

function resolveMainOutputDir(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): string {
  if (plan.electron?.build?.outDir) {
    return join(resolveContext(plan.electron.build.outDir), 'main')
  }

  if (plan.electron?.main?.output) {
    return resolveContext(plan.electron.main.output)
  }

  return resolveContext('dist/electron/main')
}

function resolvePreloadOutputDir(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): string {
  if (plan.electron?.build?.outDir) {
    return join(resolveContext(plan.electron.build.outDir), 'preload')
  }

  if (plan.electron?.preload?.output) {
    return resolveContext(plan.electron.preload.output)
  }

  return resolveContext('dist/electron/preload')
}

function normalizeList<T>(value: T | T[] | undefined): T[] {
  if (!value) return []
  return Array.isArray(value) ? value : [value]
}

function resolvePreloadEntries(plan: BuildPlan): Record<string, string> {
  const defaultEntry = { 'main-preload': 'src/preload/index.ts' }
  const entriesRaw = plan.electron?.preload?.entries

  if (!entriesRaw) {
    return defaultEntry
  }

  if (Array.isArray(entriesRaw)) {
    const entries: Record<string, string> = {}
    for (const entry of entriesRaw) {
      const fileBase = basename(entry, extname(entry))
      const name = fileBase === 'index' ? 'main-preload' : fileBase
      if (entries[name]) {
        throw new Error(`preload.entries 存在重复文件名导致输出冲突: ${name}`)
      }
      entries[name] = entry
    }
    return entries
  }

  return entriesRaw
}

function createElectronResolve(plan: BuildPlan): Configuration['resolve'] {
  return {
    ...rspackTsConfig(plan),
    alias: {
      '@': join(plan.context, 'src'),
      ...plan.source.alias,
    },
    extensions: plan.source.extensions || extensions,
    modules: [
      'node_modules',
      join(plan.context, 'node_modules'),
      resolveCLI('node_modules'),
    ],
  }
}

function createElectronBaseConfig(plan: BuildPlan): {
  env: 'development' | 'production'
  command: Command
  resolveContext: (...paths: string[]) => string
  rules: RuleSetRule[]
  plugins: NonNullable<Configuration['plugins']>
} {
  const command = plan.command === 'server' ? Command.SERVER : Command.BUILD
  const env = command === Command.SERVER ? 'development' : 'production'
  const loaderHelper = new CreateLoader({
    env,
    mode: plan.mode,
    context: plan.context,
  })
  const pluginHelper = new CreatePlugins({
    env,
    mode: plan.mode,
    context: plan.context,
  })

  return {
    env,
    command,
    resolveContext: (...paths) => join(plan.context, ...paths),
    rules: loaderHelper.useDefaultScriptLoader().end() as RuleSetRule[],
    plugins: pluginHelper
      .useDefaultEnvPlugin({
        env: plan.env as DefinePluginOptions,
        extEnv: plan.source.define,
      })
      .end(),
  }
}

export function createElectronMainRspackConfig(plan: BuildPlan): Configuration {
  const { env, command, resolveContext, rules, plugins } =
    createElectronBaseConfig(plan)

  return {
    mode: env,
    target: 'electron-main',
    context: plan.context,
    entry: {
      main: resolveMainEntry(plan, resolveContext),
    },
    resolve: createElectronResolve(plan),
    output: {
      clean: command === Command.BUILD,
      path: resolveMainOutputDir(plan, resolveContext),
      filename: entryFilename('main', 'main', plan.electron?.main?.filename),
      pathinfo: false,
    },
    stats: 'none',
    watchOptions: createRspackWatchOptions(),
    module: {
      rules: [...rules, ...(plan.electron?.main?.loaders ?? [])],
    },
    plugins: [...plugins, ...normalizeList(plan.electron?.main?.plugins)],
    ...electronExternals(plan.electron?.main?.externals),
  }
}

export function createElectronPreloadRspackConfigs(
  plan: BuildPlan,
): Configuration[] {
  const { env, command, resolveContext, rules, plugins } =
    createElectronBaseConfig(plan)
  const outputDir = resolvePreloadOutputDir(plan, resolveContext)

  const files = new Set<string>()
  return Object.entries(resolvePreloadEntries(plan)).map(
    ([name, entryPath]) => {
      const filename = entryFilename(
        'preload',
        name,
        plan.electron?.preload?.filename,
      )
      if (files.has(filename)) {
        throw new Error(
          `electron.preload.filename 输出冲突: ${filename}，多个入口请使用 [name]`,
        )
      }
      files.add(filename)
      return {
        mode: env,
        target: 'electron-preload',
        context: plan.context,
        entry: {
          [name]: resolveContext(entryPath),
        },
        resolve: createElectronResolve(plan),
        output: {
          clean: command === Command.BUILD,
          path: outputDir,
          filename,
          pathinfo: false,
        },
        stats: 'none',
        watchOptions: createRspackWatchOptions(),
        module: {
          rules: [...rules, ...(plan.electron?.preload?.loaders ?? [])],
        },
        plugins: [
          ...plugins,
          ...normalizeList(plan.electron?.preload?.plugins),
        ],
        ...electronExternals(plan.electron?.preload?.externals),
      }
    },
  )
}
