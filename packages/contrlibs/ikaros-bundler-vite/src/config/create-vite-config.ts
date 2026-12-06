import { join } from 'node:path'

import type { InlineConfig, PluginOption } from 'vite'

import { createIkarosViteBuildPlugin } from '../plugins/vite-build-plugin'
import type { CreateConfigParams } from '../types'
import {
  getOutDirPath,
  normalizeDefine,
  normalizeEnvDefine,
  resolveRollupInput,
  sanitizeViteExtensions,
  toPluginsArray,
  toViteHttps,
  toViteProxy,
} from './normalize'
import { applyViteAdvancedConfig } from './apply-vite-advanced-config'
import { createLegacyVitePlan, type ViteBuildPlan } from './vite-build-plan'

/** 保留使用 CreateConfigParams 调用的 Vite 应用配置入口。 */
export const createViteConfig = (params: CreateConfigParams): InlineConfig => {
  return createViteWebConfig(
    createLegacyVitePlan(params, params.config.base),
    params.resolveContext,
  )
}

export function createViteWebConfig(
  plan: ViteBuildPlan,
  resolveContext = (...paths: string[]) => join(plan.context, ...paths),
): InlineConfig {
  const { command, mode, env, context, output, source, target, dev } = plan

  const isDev = command === 'server'

  const userVitePlugins = plan.adapterOptions.vite?.plugins as PluginOption
  const plugins = toPluginsArray(userVitePlugins)

  const ikarosBuildPlugin =
    command === 'build'
      ? createIkarosViteBuildPlugin({
          gzip: output.gzip,
          outReport: output.report,
          dependencyCycleCheck: output.checkCycles,
        })
      : undefined

  const rollupInput = resolveRollupInput({
    pages: plan.entries,
    enablePages: dev.pages,
    context,
  })

  const alias = source.alias

  // Electron 渲染进程经 file:// 加载,绝对路径资源无法解析,构建时 base 需置为相对路径。
  // 与 rspack output.publicPath 的 `isElectron && !isDev ? './' : output.base` 保持一致。
  const base =
    target === 'electron-renderer' && command === 'build' ? './' : output.base

  const generatedConfig: InlineConfig = {
    root: context,
    base,
    mode,
    ...(plan.log?.level === 'quiet' ? { logLevel: 'error' } : {}),
    appType: rollupInput ? 'mpa' : 'spa',
    plugins: [...plugins, ...(ikarosBuildPlugin ? [ikarosBuildPlugin] : [])],
    define: {
      ...normalizeEnvDefine(env),
      ...normalizeDefine(source.define),
    },
    resolve: {
      alias,
      extensions: sanitizeViteExtensions(source.extensions),
    },
    server: isDev
      ? {
          host: '0.0.0.0',
          port: dev.port,
          strictPort: true,
          proxy: toViteProxy(dev.proxy),
          https: toViteHttps(dev.https),
        }
      : undefined,
    build: {
      outDir: getOutDirPath(plan, resolveContext),
      sourcemap: output.sourceMap,
      assetsDir: output.assetsDir || undefined,
      rollupOptions: rollupInput
        ? {
            input: rollupInput,
          }
        : undefined,
    },
  }

  return applyViteAdvancedConfig(generatedConfig, plan)
}
