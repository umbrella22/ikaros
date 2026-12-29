// platform/platform-factory.ts — 平台适配器工厂

import { pathToFileURL } from 'node:url'

import {
  createProjectRequire,
  isModuleNotFound,
} from '../shared/optional-dependency'
import type { PlatformAdapter } from './types'
import { WebPlatformAdapter } from './web/web-platform'

export interface CreatePlatformAdapterOptions {
  context?: string
}

/**
 * 动态类型：外部 desktop-client 包导出的 PlatformAdapter
 */
type ExternalPlatformAdapterModule = {
  adapterApiVersion?: number
  ElectronDesktopPlatformInstance?: PlatformAdapter
}

/**
 * 根据平台类型创建平台适配器实例
 *
 * 这是 platform 分支逻辑唯一存在的地方。
 * - 'web': 直接实例化内部的 WebPlatformAdapter
 * - 'desktopClient': 懒加载 @ikaros-cli/ikaros-platform-desktop-client 包
 */
export function createPlatformAdapter(
  platform: string,
  options: CreatePlatformAdapterOptions = {},
): PlatformAdapter {
  switch (platform) {
    case 'desktopClient':
      return createDesktopPlatformProxy(options.context)

    case 'web':
    default:
      return new WebPlatformAdapter()
  }
}

// ─── Desktop 平台懒加载 ────────────────────────────────────────────────────

/**
 * 创建 Desktop 平台代理
 *
 * 使用 Proxy 延迟加载外部包，确保：
 * 1. 首次调用方法时才触发 import
 * 2. 加载失败时给出明确的安装提示
 */
function createDesktopPlatformProxy(context?: string): PlatformAdapter {
  let cached: PlatformAdapter | undefined
  let adapterPromise: Promise<PlatformAdapter> | undefined

  const ensureAdapter = async (): Promise<PlatformAdapter> => {
    if (cached) return cached
    if (!adapterPromise) {
      adapterPromise = loadDesktopPlatformAdapter(context ?? process.cwd())
    }

    try {
      cached = await adapterPromise
      return cached
    } catch (error) {
      adapterPromise = undefined
      throw error
    }
  }

  return {
    name: 'desktopClient',

    async createPlans(ctx) {
      const adapter = await ensureAdapter()
      return adapter.createPlans(ctx)
    },

    async run(ctx) {
      const adapter = await ensureAdapter()
      return adapter.run(ctx)
    },
  }
}

/**
 * 从用户项目的 node_modules 加载 desktop-client 包的 PlatformAdapter 实现。
 *
 * 分别报告包缺失、模块加载失败与接口不兼容。
 */
async function loadDesktopPlatformAdapter(
  context: string,
): Promise<PlatformAdapter> {
  const pkg = '@ikaros-cli/ikaros-platform-desktop-client'

  const loadFailed = (cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    return new Error(
      `${pkg} 已安装但加载失败，请确认与 ikaros v4 兼容。原始错误: ${message}`,
      { cause },
    )
  }

  let resolved: string
  try {
    resolved = createProjectRequire(context).resolve(pkg)
  } catch (cause) {
    if (!isModuleNotFound(cause)) throw loadFailed(cause)
    throw new Error(
      [
        `你启用了 platform='desktopClient'，但未安装可选依赖 ${pkg}。`,
        '',
        '请安装后重试：',
        `  pnpm add -D ${pkg}`,
        '',
        `原始错误: ${cause instanceof Error ? cause.message : String(cause)}`,
      ].join('\n'),
      { cause },
    )
  }

  let exports: ExternalPlatformAdapterModule
  try {
    exports = await import(pathToFileURL(resolved).href)
  } catch (error) {
    throw loadFailed(error)
  }
  const adapter = exports.ElectronDesktopPlatformInstance
  if (
    !adapter ||
    typeof adapter.createPlans !== 'function' ||
    typeof adapter.run !== 'function'
  ) {
    throw new Error(
      [
        `${pkg} 已安装但加载失败：未找到有效的 ElectronDesktopPlatformInstance 导出。`,
        '请确认安装的版本与 @ikaros-cli/ikaros 兼容（需 v4）。',
      ].join('\n'),
    )
  }

  if (exports.adapterApiVersion !== 4) {
    throw new Error(
      `[ikaros] desktopClient 需要 v4 平台接口，请将 ${pkg} 升级到 v4 并与 @ikaros-cli/ikaros 一起使用。`,
    )
  }
  return adapter
}
