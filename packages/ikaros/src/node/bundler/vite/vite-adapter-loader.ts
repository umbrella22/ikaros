import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'

import type {
  BundlerAdapter,
  BundlerBuildOptions,
  BundlerDevOptions,
} from '../types'
import type { BuildPlan } from '../../build-plan'
import { assertNodeVersion } from '../../shared/check-env'

/**
 * 可选 Vite 依赖加载的 adapter 接口
 *
 * 与 @ikaros-cli/ikaros-bundler-vite 导出的 ViteBundlerAdapter 结构对齐。
 */
type LoadedViteAdapter = BundlerAdapter<unknown>

/**
 * 自定义错误类，用于标识 Vite 适配器加载阶段的已知错误
 */
class ViteAdapterError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'ViteAdapterError'
  }
}

const createMissingViteError = (): ViteAdapterError => {
  const pkg = '@ikaros-cli/ikaros-bundler-vite'
  const lines = [
    `你启用了 bundle.adapter='vite'，但未安装可选依赖 ${pkg}。`,
    '',
    '请安装后重试：',
    `  pnpm add -D ${pkg}`,
  ]
  return new ViteAdapterError(lines.join('\n'))
}

const createLoadFailedViteError = (cause: unknown): ViteAdapterError => {
  const pkg = '@ikaros-cli/ikaros-bundler-vite'
  const message = cause instanceof Error ? cause.message : String(cause)
  return new ViteAdapterError(
    [
      `${pkg} 已安装但加载失败。`,
      '请确认依赖版本与当前 Node.js 版本兼容。',
      '',
      `原始错误: ${message}`,
    ].join('\n'),
    { cause },
  )
}

const createInvalidViteExportError = (): ViteAdapterError => {
  const pkg = '@ikaros-cli/ikaros-bundler-vite'
  return new ViteAdapterError(
    [
      `${pkg} 已安装但加载失败：未找到 ViteBundlerAdapter 导出。`,
      '请确认安装的版本与 @ikaros-cli/ikaros 兼容。',
    ].join('\n'),
  )
}

function resolveImportSpecifier(resolvedPath: string): string {
  return isAbsolute(resolvedPath)
    ? pathToFileURL(resolvedPath).href
    : resolvedPath
}

/**
 * Vite 编译器适配器（懒加载代理）
 *
 * 通过工作目录解析到的模块路径动态加载 @ikaros-cli/ikaros-bundler-vite，
 * 实例化其导出的 ViteBundlerAdapter，直接代理 BundlerAdapter 接口。
 *
 * adapter 实例由 BundlerFactory 创建并统一持有，无需外部手动缓存。
 */
export class ViteAdapterLoader implements BundlerAdapter<unknown> {
  readonly name = 'vite' as const

  private adapter: LoadedViteAdapter | undefined
  private adapterPromise: Promise<LoadedViteAdapter> | undefined
  private readonly resolveContextModule: (id: string) => string | undefined

  constructor(params: {
    resolveContextModule: (id: string) => string | undefined
  }) {
    this.resolveContextModule = params.resolveContextModule
  }

  private async ensureAdapter(): Promise<LoadedViteAdapter> {
    if (this.adapter) return this.adapter
    if (this.adapterPromise) {
      return this.adapterPromise
    }

    this.adapterPromise = this.loadAdapter()

    try {
      this.adapter = await this.adapterPromise
      return this.adapter
    } catch (err) {
      this.adapterPromise = undefined
      throw err
    }
  }

  private async loadAdapter(): Promise<LoadedViteAdapter> {
    assertNodeVersion()

    const pkg = '@ikaros-cli/ikaros-bundler-vite'
    let resolvedPath: string | undefined
    try {
      resolvedPath = this.resolveContextModule(pkg)
    } catch (cause) {
      throw createLoadFailedViteError(cause)
    }

    if (!resolvedPath) {
      throw createMissingViteError()
    }

    let mod: unknown

    try {
      mod = await import(resolveImportSpecifier(resolvedPath))
    } catch (err) {
      throw createLoadFailedViteError(err)
    }

    const { adapterApiVersion, ViteBundlerAdapter: AdapterClass } = mod as {
      adapterApiVersion?: number
      ViteBundlerAdapter?: new () => LoadedViteAdapter
    }

    if (typeof AdapterClass !== 'function') {
      throw createInvalidViteExportError()
    }

    if (adapterApiVersion !== 4) {
      throw new ViteAdapterError(
        `[ikaros] Vite 需要 v4 适配器接口，请将 ${pkg} 升级到 v4。`,
      )
    }
    return new AdapterClass()
  }

  supports(plan: BuildPlan): boolean {
    return plan.bundler === 'vite'
  }

  async createConfig(plan: BuildPlan): Promise<unknown> {
    return (await this.ensureAdapter()).createConfig(plan)
  }

  async runDev(config: unknown, options: BundlerDevOptions): Promise<void> {
    return (await this.ensureAdapter()).runDev(config, options)
  }

  async runBuild(
    config: unknown,
    options: BundlerBuildOptions,
  ): Promise<string | undefined> {
    return (await this.ensureAdapter()).runBuild(config, options)
  }
}
