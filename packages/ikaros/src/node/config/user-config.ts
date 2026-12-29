// config/user-config.ts — UserConfig 类型定义

import type {
  Plugin,
  Loader,
  DefinePluginOptions,
  SwcLoaderOptions,
} from '@rspack/core'
import type { IkarosPluginAPI } from '../core/plugin-api'
import type { Command } from '../compile/compile-context'
import type {
  Pages,
  RspackExperiments,
} from '../bundler/rspack/loader-plugin-helper'
import type { CssLoaderOptions } from '../bundler/rspack/css-loaders-helper'
import type { ImportMeta } from '../../types/env'
import type { FederationConfig } from '../federation/types'
import type { CdnPluginOptions } from '../plugins/cdn-plugin'

export type Bundler = 'rspack' | 'vite'

export interface IkarosPlugin {
  name: string
  enforce?: 'pre' | 'post'
  order?: number
  setup: (api: IkarosPluginAPI) => void | Promise<void>
}

// ─── Library Mode ────────────────────────────────────────────────────────────

/**
 * 库模式输出格式
 * - 'es': ESM (import/export)
 * - 'cjs': CommonJS (module.exports)
 * - 'umd': Universal Module Definition
 * - 'iife': Immediately Invoked Function Expression
 */
export type LibraryFormat = 'es' | 'cjs' | 'umd' | 'iife'

/**
 * 库模式配置（仅在 build 时生效）
 *
 * 启用后 ikaros 将以库模式构建，而非应用模式。
 * 统一适配 Vite build.lib 与 Rspack output.library，
 * 切换 bundler 时无需修改配置。
 *
 * @see Vite  https://cn.vitejs.dev/guide/build#library-mode
 * @see Rspack https://rspack.rs/zh/config/output#outputlibrary
 */
export interface LibraryConfig {
  /**
   * 库入口文件路径（相对于项目根目录）
   * @example 'src/index.ts'
   * @example ['src/index.ts']
   * @example { main: 'src/index.ts', utils: 'src/utils.ts' }
   */
  entry: string | string[] | Record<string, string>

  /**
   * 库的全局变量名（UMD/IIFE 格式必须指定）
   * @example 'MyLib'
   */
  name?: string

  /**
   * 输出格式
   * - 单入口默认: ['es', 'umd']
   * - 多入口默认: ['es', 'cjs']
   */
  formats?: LibraryFormat[]

  /**
   * 输出文件名（不含扩展名），可以是固定字符串或函数
   * @default 基于 package.json 的 name 字段
   */
  fileName?: string | ((format: LibraryFormat, entryName: string) => string)

  /**
   * CSS 输出文件名
   */
  cssFileName?: string

  /**
   * 不打包的外部依赖
   * @example ['vue', 'react', /^@shared\//]
   */
  externals?: (string | RegExp)[]

  /**
   * UMD/IIFE 格式下外部依赖的全局变量映射
   * @example { vue: 'Vue', react: 'React' }
   */
  globals?: Record<string, string>
}

export interface ElectronConfig {
  main?: {
    entry?: string
    output?: string
    /** Relative entry filename. [name] expands to main. */
    filename?: string
    /** Additional dependencies to load with require() at runtime. */
    externals?: (string | RegExp)[]
    plugins?: Plugin | Plugin[]
    loaders?: Loader[]
  }
  preload?: {
    entries?: string[] | Record<string, string>
    output?: string
    /** Relative entry filename. Use [name] for multiple preload entries. */
    filename?: string
    externals?: (string | RegExp)[]
    plugins?: Plugin | Plugin[]
    loaders?: Loader[]
  }
  renderer?: {
    plugins?: Plugin | Plugin[]
    loaders?: Loader | Loader[]
  }
  build?: {
    hotReload?: boolean
    debug?: boolean
    outDir?: string
    inspectPort?: number
    electronArgs?: string[]
  }
}

export interface RspackConfig {
  /**
   * Rspack 插件
   * @see {@link https://rspack.dev/zh/guide/features/plugin}
   */
  plugins?: Plugin | Plugin[]

  /**
   * 内置 `builtin:swc-loader` 的转换选项,深合并进所有脚本(ts/tsx/js/jsx)规则。
   *
   * ikaros 只负责按文件扩展名设置必要的 `jsc.parser`(如 tsx 的 `jsx: true`),
   * 不替你决定任何框架相关的转换。React 项目需在此显式提供 react 变换,例如:
   *
   * ```ts
   * bundle: { rspack: { swc: { jsc: { transform: { react: {
   *   runtime: 'automatic',
   *   development: true,  // 仅 dev
   *   refresh: true,      // 仅 dev，需配套 @rspack/plugin-react-refresh
   * } } } } } }
   * ```
   *
   * Vue / 非 React 项目不提供 react 变换即可,不会被强加 React JSX 语义。
   * @see {@link https://rspack.rs/guide/features/builtin-swc-loader}
   */
  swc?: SwcLoaderOptions

  /**
   * Rspack loader
   * @see {@link https://rspack.dev/zh/guide/features/loader}
   */
  loaders?: Loader[]

  /**
   * SWC 内置转换选项。
   * 通过 `transformImport` 配置按需导入。
   * @see {@link https://rspack.rs/guide/features/builtin-swc-loader#transformimport}
   */
  experiments?: RspackExperiments

  /**
   * CDN 配置
   */
  cdn?: CdnPluginOptions

  /**
   * css loader 配置
   */
  css?: CssLoaderOptions
}

export interface ViteConfig {
  /**
   * Vite 插件
   * @see {@link https://vite.dev/guide/api-plugin}
   */
  plugins?: unknown

  /**
   * 原生 Vite InlineConfig 高级出口。
   *
   * 该对象在 ikaros 生成的配置之后合并，因此可以覆盖底层 Vite 选项。
   * 如需类型提示，可从 @ikaros-cli/ikaros-bundler-vite 导入
   * `defineViteConfig`。
   */
  config?: Record<string, unknown>

  /**
   * 可选的原生 vite.config.* 文件。默认不加载，避免隐式引入第二套配置源。
   */
  configFile?: string | false
}

export interface AppConfig {
  target?: 'pc' | 'mobile'
}

export interface LogConfig {
  level?: 'normal' | 'quiet'
}

export interface BundleConfig {
  /**
   * 底层打包器。
   * @default 'rspack'
   */
  adapter?: Bundler
  rspack?: RspackConfig
  vite?: ViteConfig
}

export interface SourceConfig {
  /** Application-relative or absolute tsconfig file used by the Rspack resolver. */
  tsconfig?: string
  define?: DefinePluginOptions
  alias?: Record<string, string>
  extensions?: string[]
}

export interface DevConfig {
  port?: number
  /** 开发服务监听地址，默认沿用打包器设置。 */
  host?: string
  /** Rspack 开发服务的静态目录及挂载路径，默认使用 public 和 output.base。 */
  static?: {
    directory?: string
    publicPath?: string
  }
  proxy?: import('@rspack/dev-server').Configuration['proxy']
  https?: boolean | import('https').ServerOptions
  pages?: string[] | false
}

export interface OutputConfig {
  base?: string
  assetsDir?: string
  gzip?: boolean
  sourceMap?: boolean
  dir?: string
  report?: boolean
  cache?: boolean
  checkCycles?: boolean
}

export interface UserConfig {
  app?: AppConfig
  log?: LogConfig
  plugins?: IkarosPlugin[]
  bundle?: BundleConfig
  source?: SourceConfig
  pages?: Pages
  dev?: DevConfig
  output?: OutputConfig
  library?: LibraryConfig
  federation?: FederationConfig
  electron?: ElectronConfig
}

/**
 * 经过插件 modifyIkarosConfig 修改后的用户配置。
 *
 * 结构与 UserConfig 相同，但语义上代表「已被插件处理过」的中间状态。
 * 对齐 rsbuild 三阶段模型：RawUserConfig → ResolvedUserConfig → NormalizedConfig。
 */
export type ResolvedUserConfig = UserConfig

export type ConfigEnvPre = Readonly<{
  mode: string
  env: Omit<ImportMeta['env'], 'BASE'>
  command: Command
}>
export type UserConfigFn<C> = (envPre: ConfigEnvPre) => C | Promise<C>

export type UserConfigWebExport =
  UserConfig | Promise<UserConfig> | UserConfigFn<UserConfig>

/** 辅助工具函数 */
export const defineConfig = (config?: UserConfigWebExport) => config
