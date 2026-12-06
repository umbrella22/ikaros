import type { InlineConfig } from 'vite'

import type { BuildPlan, CreateConfigParams } from '../types'

export type ViteBuildPlan = Pick<
  BuildPlan,
  | 'command'
  | 'mode'
  | 'env'
  | 'context'
  | 'target'
  | 'log'
  | 'electron'
  | 'library'
> & {
  entries: Record<string, Pick<BuildPlan['entries'][string], 'html'>>
  source: Pick<BuildPlan['source'], 'alias' | 'extensions'> & {
    define: Record<string, unknown>
  }
  adapterOptions: {
    vite?: Omit<NonNullable<BuildPlan['adapterOptions']['vite']>, 'config'> & {
      config: Record<string, unknown> | InlineConfig
    }
  }
  dev: Omit<BuildPlan['dev'], 'pages'> &
    Partial<Pick<BuildPlan['dev'], 'pages'>>
  output: Pick<
    BuildPlan['output'],
    | 'dir'
    | 'base'
    | 'assetsDir'
    | 'gzip'
    | 'sourceMap'
    | 'report'
    | 'checkCycles'
  >
}

export function createLegacyVitePlan(
  { command, mode, env, context, config }: CreateConfigParams,
  base: string,
): ViteBuildPlan {
  const { build, server } = config
  return {
    command,
    mode,
    env,
    context,
    target: config.isElectron ? 'electron-renderer' : 'web',
    log: { level: config.quiet ? 'quiet' : 'normal' },
    entries: config.pages,
    source: {
      define: config.define,
      ...config.resolve,
    },
    dev: {
      port: config.port,
      proxy: server.proxy,
      https: server.https,
      pages: config.enablePages,
    },
    output: {
      base,
      dir: build.outDirName,
      assetsDir: build.assetsDir,
      gzip: build.gzip,
      sourceMap: build.sourceMap,
      report: build.outReport,
      checkCycles: build.dependencyCycleCheck,
    },
    library: config.library ?? undefined,
    adapterOptions: {
      vite: {
        plugins: config.vite?.plugins,
        config: config.vite?.config ?? {},
        configFile: config.vite?.configFile ?? false,
      },
    },
  }
}
