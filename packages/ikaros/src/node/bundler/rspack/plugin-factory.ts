import { type Plugin, rspack } from '@rspack/core'
import { isEmpty } from 'es-toolkit/compat'
import type { BuildPlan } from '../../build-plan'
import CdnPlugin from '../../plugins/cdn-plugin'
import { ASSET_PATHS } from '../../shared/constants'
import { isFederationEnabled } from '../../federation/build-plan'
import {
  createProjectRequire,
  loadOptionalDependency,
  resolveOptionalDependency,
} from '../../shared/optional-dependency'

export class CreatePluginHelper {
  constructor(private plan: BuildPlan) {}

  private get isDev() {
    return this.plan.command === 'server'
  }

  /** 创建源映射插件 */
  createSourceMapPlugin(): Plugin | undefined {
    if (this.isDev) {
      return new rspack.EvalSourceMapDevToolPlugin({
        columns: false,
        module: true,
      })
    }

    if (this.plan.output.sourceMap) {
      return new rspack.SourceMapDevToolPlugin({
        test: [/.js/, /.mjs/],
        filename: '[file].map[query]',
      })
    }
  }

  /** 创建CSS提取插件 */
  createCssExtractPlugin(): Plugin | undefined {
    if (this.isDev) {
      return
    }

    return new rspack.CssExtractRspackPlugin({
      filename: this.joinAssetsDir(ASSET_PATHS.cssExtract),
      ignoreOrder: true,
    })
  }

  /** 创建Doctor插件 */
  createDoctorPlugin(): Plugin | undefined {
    if (this.isDev || !this.plan.output.report) {
      return
    }

    const { RsdoctorRspackPlugin } = loadOptionalDependency<
      typeof import('@rsdoctor/rspack-plugin')
    >(this.plan.context, '@rsdoctor/rspack-plugin', 'output.report')
    return new RsdoctorRspackPlugin()
  }

  /** 创建Gzip插件 */
  createGzipPlugin(): Plugin | undefined {
    if (this.isDev || !this.plan.output.gzip) {
      return
    }

    const CompressionPlugin = loadOptionalDependency<
      typeof import('compression-webpack-plugin')
    >(this.plan.context, 'compression-webpack-plugin', 'output.gzip')
    return new CompressionPlugin()
  }

  /** 创建CDN插件 */
  createCdnPlugin(): Plugin | undefined {
    const cdnOptions = this.plan.adapterOptions.rspack?.cdn
    if (!cdnOptions || isEmpty(cdnOptions.modules)) {
      return
    }
    return new CdnPlugin({
      ...cdnOptions,
      context: this.plan.context,
    })
  }

  /** 创建模块联邦插件 */
  createModuleFederationPlugin(): Plugin | undefined {
    const { federation } = this.plan
    if (!federation || !isFederationEnabled(this.plan)) return

    const dependency = '@module-federation/enhanced/rspack'
    if (
      federation.sharedResolution &&
      !resolveOptionalDependency(
        createProjectRequire(this.plan.context),
        dependency,
      )
    ) {
      // Inspect already has the missing-dependency diagnostic. Execution rejects it before creating config.
      return
    }

    const { ModuleFederationPlugin } = loadOptionalDependency<
      typeof import('@module-federation/enhanced/rspack')
    >(
      this.plan.context,
      dependency,
      'federation',
      '@module-federation/enhanced',
    )
    const exposes = federation.role === 'host' ? undefined : federation.exposes
    return new ModuleFederationPlugin({
      name: federation.name,
      filename: federation.filename ?? (exposes ? 'remoteEntry.js' : undefined),
      manifest: Boolean(exposes),
      exposes,
      remotes: federation.remotes,
      shared: federation.sharedResolution?.effectiveShared ?? federation.shared,
      dts: federation.dts ?? false,
    })
  }

  /** 创建依赖循环检查插件 */
  createDependencyCyclePlugin(): Plugin | undefined {
    if (this.isDev || !this.plan.output.checkCycles) {
      return
    }

    return new rspack.CircularDependencyRspackPlugin({
      exclude: /node_modules/,
      failOnError: false,
    })
  }

  /** 合并资源目录 */
  private joinAssetsDir(...paths: string[]): string {
    return [this.plan.output.assetsDir, ...paths].join('/').replace(/\/+/g, '/')
  }
}
