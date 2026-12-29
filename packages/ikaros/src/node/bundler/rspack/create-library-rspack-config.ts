// bundler/rspack/create-library-rspack-config.ts — Rspack 库模式配置生成

import { join } from 'node:path'

import type {
  Configuration,
  DefinePluginOptions,
  ExternalItemValue,
} from '@rspack/core'
import { rspack } from '@rspack/core'

import type { BuildPlan } from '../../build-plan'
import { rspackTsConfig } from '../../compile/web/rspack-config-sections'
import type { LibraryConfig, LibraryFormat } from '../../config/user-config'
import { DEFAULT_OUT_DIR, extensions } from '../../shared/constants'
import { CreateLoader, CreatePlugins } from './loader-plugin-helper'

// ─── Format Mapping ─────────────────────────────────────────────────────────

/**
 * 将统一的 LibraryFormat 映射为 Rspack output.library.type
 */
const mapFormatToRspackLibraryType = (
  format: LibraryFormat,
): 'module' | 'commonjs2' | 'umd' | 'iife' => {
  switch (format) {
    case 'es':
      return 'module'
    case 'cjs':
      return 'commonjs2'
    case 'umd':
      return 'umd'
    case 'iife':
      return 'iife'
  }
}

/**
 * 根据格式推断输出文件扩展名
 */
const getFormatExtension = (format: LibraryFormat): string => {
  switch (format) {
    case 'es':
      return '.mjs'
    case 'cjs':
      return '.cjs'
    case 'umd':
      return '.umd.cjs'
    case 'iife':
      return '.iife.js'
  }
}

// ─── Entry Resolution ───────────────────────────────────────────────────────

const resolveEntry = (
  entry: LibraryConfig['entry'],
  resolveContext: (...paths: string[]) => string,
): Record<string, string> | string => {
  if (typeof entry === 'string') {
    return resolveContext(entry)
  }

  if (Array.isArray(entry)) {
    if (entry.length === 1) {
      return resolveContext(entry[0])
    }
    return Object.fromEntries(
      entry.map((e, i) => [`entry${i}`, resolveContext(e)]),
    )
  }

  // Record<string, string>
  return Object.fromEntries(
    Object.entries(entry).map(([name, path]) => [name, resolveContext(path)]),
  )
}

const isMultiEntry = (entry: LibraryConfig['entry']): boolean => {
  if (typeof entry === 'string') return false
  if (Array.isArray(entry)) return entry.length > 1
  return Object.keys(entry).length > 1
}

// ─── Externals Resolution ───────────────────────────────────────────────────

const resolveExternals = (
  externals: LibraryConfig['externals'],
  globals: LibraryConfig['globals'],
  format: LibraryFormat,
): Configuration['externals'] | undefined => {
  if (!externals?.length) return undefined

  // 对于 UMD/IIFE 格式，需要映射到全局变量
  if ((format === 'umd' || format === 'iife') && globals) {
    const result: Record<string, ExternalItemValue> = {}
    const regexExternals: RegExp[] = []

    for (const ext of externals) {
      if (ext instanceof RegExp) {
        regexExternals.push(ext)
        continue
      }

      const globalName = globals[ext]
      result[ext] = globalName
        ? {
            root: globalName,
            commonjs: ext,
            commonjs2: ext,
            amd: ext,
          }
        : ext
    }

    if (regexExternals.length > 0) {
      return [result, ...regexExternals]
    }

    return result
  }

  // 对于 ES/CJS 格式，直接使用字符串和正则
  return [...externals]
}

// ─── File Name Resolution ───────────────────────────────────────────────────

const resolveFileName = (
  fileName: LibraryConfig['fileName'],
  format: LibraryFormat,
  entryName: string,
  multiEntry: boolean,
  pkgName?: string,
): string => {
  const resolvedEntryName = multiEntry ? '[name]' : entryName

  if (typeof fileName === 'function') {
    const result = fileName(format, resolvedEntryName)
    const nextFileName = /\.[cm]?[jt]sx?$/.test(result)
      ? result
      : `${result}.js`

    return multiEntry && !nextFileName.includes('[name]')
      ? appendEntryNamePlaceholder(nextFileName)
      : nextFileName
  }

  const baseName = fileName ?? pkgName ?? 'index'
  const outputName =
    multiEntry && !baseName.includes('[name]') ? `${baseName}.[name]` : baseName

  return `${outputName}${getFormatExtension(format)}`
}

function appendEntryNamePlaceholder(fileName: string): string {
  const extension = fileName.match(/\.[cm]?[jt]sx?$/)?.[0]
  if (!extension) {
    return `${fileName}.[name]`
  }

  return `${fileName.slice(0, -extension.length)}.[name]${extension}`
}

// ─── Output Path ────────────────────────────────────────────────────────────

const getOutDirPath = (
  outDirName: string,
  resolveContext: (...paths: string[]) => string,
): string => {
  if (typeof outDirName === 'string' && outDirName) {
    return resolveContext(outDirName)
  }

  return resolveContext(DEFAULT_OUT_DIR)
}

// ─── Single Format Config ───────────────────────────────────────────────────

const createSingleFormatConfig = (params: {
  format: LibraryFormat
  library: LibraryConfig
  plan: BuildPlan
  resolveContext: (...paths: string[]) => string
}): Configuration => {
  const { format, library, plan, resolveContext } = params
  const { mode, context, contextPkg, env, source, output } = plan
  const rspackConfig = plan.adapterOptions.rspack

  const isEsm = format === 'es'
  const multi = isMultiEntry(library.entry)
  const entry = resolveEntry(library.entry, resolveContext)
  const outDir = getOutDirPath(output.dir, resolveContext)
  const needsName = format === 'umd' || format === 'iife'
  const loaderHelper = new CreateLoader({
    env: 'production',
    mode,
    context,
  })
  const rules = loaderHelper.createDefaultRules({
    rspackExperiments: rspackConfig?.experiments,
    swc: rspackConfig?.swc as Record<string, unknown> | undefined,
    css: {
      ...rspackConfig?.css,
      lightningcss: {
        targets: source.browserslist,
        ...rspackConfig?.css?.lightningcss,
      },
    },
    extraLoaders: rspackConfig?.loaders,
  })

  const fileName = resolveFileName(
    library.fileName,
    format,
    typeof entry === 'string' ? 'index' : Object.keys(entry)[0],
    multi,
    contextPkg?.name,
  )

  return {
    mode: 'production',
    context,
    entry,
    target: isEsm
      ? ['web', 'es2015']
      : ['web', 'es2015', `browserslist:${source.browserslist}`],
    resolve: {
      ...rspackTsConfig(plan),
      alias: {
        ...source.alias,
      },
      extensions: source.extensions || extensions,
    },
    output: {
      clean: false,
      path: outDir,
      filename: fileName,
      ...(isEsm ? { module: true } : {}),
      library: {
        ...(needsName && library.name ? { name: library.name } : {}),
        type: mapFormatToRspackLibraryType(format),
      },
      globalObject: format === 'umd' ? 'this' : undefined,
    },
    externals: resolveExternals(library.externals, library.globals, format),
    externalsType: isEsm ? 'module' : undefined,
    optimization: {
      minimize: true,
      minimizer: [
        new rspack.LightningCssMinimizerRspackPlugin({
          minimizerOptions: {
            targets: source.browserslist,
          },
        }),
        new rspack.SwcJsMinimizerRspackPlugin(),
      ],
    },
    plugins: [
      ...(Object.keys(env).length > 0 || Object.keys(source.define).length > 0
        ? new CreatePlugins({ env: 'production', mode, context })
            .useDefaultEnvPlugin({
              env: env as DefinePluginOptions,
              extEnv: source.define,
            })
            .end()
        : []),
      ...(rspackConfig?.plugins ?? []),
    ],
    module: { rules },
    devtool: output.sourceMap ? 'source-map' : false,
    stats: 'none',
  } as Configuration
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * 为 Rspack 库模式创建一组配置（每个格式一个配置）
 *
 * @returns 如果只有一个格式返回单个 Configuration，多格式返回 Configuration[]
 */
export function createLibraryRspackConfigs(
  plan: BuildPlan,
): Configuration | Configuration[] {
  const resolveContext = (...paths: string[]) => join(plan.context, ...paths)
  const library = plan.library
  if (!library) {
    throw new Error('[ikaros] library config is required for library mode')
  }

  const multi = isMultiEntry(library.entry)
  const formats = library.formats ?? (multi ? ['es', 'cjs'] : ['es', 'umd'])

  const configs = formats.map((format) =>
    createSingleFormatConfig({ format, library, plan, resolveContext }),
  )

  return configs.length === 1 ? configs[0] : configs
}
