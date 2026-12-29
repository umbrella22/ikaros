import path from 'node:path'
import { promises as fsp } from 'node:fs'
import type { Configuration } from '@rspack/core'

import {
  createBuildPlan,
  preflightFederationDelivery,
} from '@ikaros-cli/ikaros/adapter'
import type {
  PlatformAdapter,
  PlatformPlanContext,
  PlatformRunContext,
  CompileContext,
  BuildStatus,
  BuildPlan,
  BuildPlanExecutor,
  AdapterLogger,
} from '@ikaros-cli/ikaros/adapter'

import { runDesktopClientDev, runDesktopClientBuild } from '../runner'

const disableOutputClean = (config: Configuration): Configuration => {
  const output = config.output
  if (!output || typeof output !== 'object') return config

  if ('clean' in output && output.clean) {
    return { ...config, output: { ...output, clean: false } }
  }

  return config
}

const tryCleanDir = async (logger: AdapterLogger, dir: string | undefined) => {
  if (!dir) return
  try {
    await fsp.rm(dir, { recursive: true, force: true })
  } catch (err: unknown) {
    if (
      err &&
      typeof err === 'object' &&
      'code' in err &&
      err.code !== 'ENOENT'
    ) {
      logger.warning({
        text: `清理目录失败 ${dir}: ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }
}

const extractOutputPath = (config: Configuration): string | undefined => {
  return config.output &&
    typeof config.output === 'object' &&
    'path' in config.output
    ? (config.output.path as string | undefined)
    : undefined
}

const collectOutputDirs = (configs: Configuration[]): string[] => {
  return [
    ...new Set(
      configs
        .map(extractOutputPath)
        .filter((dir): dir is string => Boolean(dir)),
    ),
  ]
}

const uniqueDirs = (dirs: Array<string | undefined>): string[] => [
  ...new Set(dirs.filter((dir): dir is string => Boolean(dir))),
]

// Resolve the final output after Rspack hooks, including a plugin's [name]
// template. A filename callback is only evaluated by Rspack during compilation.
const outputFilename = (config: Configuration) => {
  const { entry, output } = config
  const pattern =
    output && typeof output === 'object' ? output.filename : undefined
  if (typeof pattern !== 'string') return pattern
  const name =
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? (Object.keys(entry)[0] ?? 'main')
      : 'main'
  return pattern.replaceAll('[name]', () => name).replaceAll('\\', '/')
}

const resolveMainFilename = (config: Configuration): string => {
  const filename = outputFilename(config) ?? 'main.js'
  if (
    typeof filename !== 'string' ||
    /[\[\]:\0]/.test(filename) ||
    filename.split('/').some((part) => !part || part === '..' || part === '.')
  ) {
    throw new Error(
      '[ikaros] electron-main output.filename must be a fixed relative file within output.path. Only [name] is supported.',
    )
  }
  return filename
}

const assertDistinctEntryOutputs = (
  ctx: CompileContext,
  configs: Configuration[],
) => {
  const files = new Set<string>()
  for (const config of configs) {
    const dir = extractOutputPath(config)
    const filename = outputFilename(config)
    if (!dir || typeof filename !== 'string' || filename.includes('[')) continue
    const file = path.resolve(ctx.context, dir, filename)
    const key = process.platform === 'win32' ? file.toLowerCase() : file
    if (files.has(key)) {
      throw new Error(`[ikaros] Electron main/preload output conflict: ${file}`)
    }
    files.add(key)
  }
}

const cleanOutputDirs = async (
  logger: AdapterLogger,
  configs: Configuration[],
): Promise<void> => {
  const outputDirs = collectOutputDirs(configs)
  await Promise.all(outputDirs.map((dir) => tryCleanDir(logger, dir)))
}

const resolveRendererOutputDir = (
  ctx: CompileContext,
  plan: BuildPlan,
): string => {
  const electronOutDir = plan.electron?.build?.outDir
  if (electronOutDir) {
    return ctx.resolveContext(electronOutDir, 'renderer')
  }

  return ctx.resolveContext('dist/electron/renderer')
}

const asRspackConfigs = (config: unknown): Configuration[] => {
  return Array.isArray(config)
    ? (config as Configuration[])
    : [config as Configuration]
}

const asSingleRspackConfig = (
  config: unknown,
  target: string,
): Configuration => {
  const configs = asRspackConfigs(config)
  if (configs.length !== 1) {
    throw new Error(`[ikaros] ${target} plan should create one Rspack config`)
  }
  return configs[0]
}

const isControlledRestartEnabled = (ctx: CompileContext): boolean => {
  return Boolean(ctx.userConfig?.electron?.build?.debug)
}

const resolveHotUpdatePaths = (
  ctx: CompileContext,
  mainConfig: Configuration,
) => {
  if (!ctx.userConfig?.electron?.build?.hotReload) return

  const resourcesDir = ctx.resolveContext('build/resources')
  const mainDir = path.basename(extractOutputPath(mainConfig) ?? 'main')
  return {
    mainEntry: path.posix.join(
      'dist',
      mainDir,
      resolveMainFilename(mainConfig),
    ),
    resourcesDistDir: path.join(resourcesDir, 'dist'),
    packageFile: path.join(resourcesDir, 'package.json'),
  }
}

const writeJson = async (filePath: string, data: unknown): Promise<void> => {
  await fsp.mkdir(path.dirname(filePath), { recursive: true })
  await fsp.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`)
}

const collectPackageDependencies = (
  pkg: CompileContext['contextPkg'],
): Record<string, string> | undefined => {
  if (!pkg || typeof pkg !== 'object') return undefined
  const deps = (pkg as { dependencies?: Record<string, string> }).dependencies
  return deps && typeof deps === 'object' ? deps : undefined
}

const prepareHotUpdateResources = async (
  ctx: CompileContext,
  outputs: NonNullable<ReturnType<typeof resolveHotUpdatePaths>>,
  configs: Configuration[],
  extraOutputDirs: string[] = [],
): Promise<void> => {
  const { resourcesDistDir, packageFile, mainEntry } = outputs

  await fsp.rm(resourcesDistDir, { recursive: true, force: true })
  await fsp.mkdir(resourcesDistDir, { recursive: true })

  for (const dir of uniqueDirs([
    ...collectOutputDirs(configs),
    ...extraOutputDirs,
  ])) {
    const name = path.basename(dir)
    await fsp.cp(dir, path.join(resourcesDistDir, name), {
      recursive: true,
      force: true,
      errorOnExist: false,
    })
  }

  await writeJson(packageFile, {
    name: ctx.contextPkg?.name,
    version: ctx.contextPkg?.version,
    main: mainEntry,
    dependencies: collectPackageDependencies(ctx.contextPkg),
  })
}

const runBuildLifecycle = async <T>(
  logger: AdapterLogger,
  task: () => Promise<T>,
): Promise<T> => {
  logger.info({ text: '开始构建 Electron 应用...' })
  const startedAt = performance.now()
  try {
    return await task()
  } finally {
    logger.info({
      text: `Electron 构建耗时 ${(performance.now() - startedAt).toFixed(0)} ms`,
    })
  }
}

export class ElectronDesktopPlatform implements PlatformAdapter {
  readonly name = 'desktopClient' as const

  async createPlans(ctx: PlatformPlanContext): Promise<BuildPlan[]> {
    const { command, compileContext, config } = ctx
    return (
      ['electron-main', 'electron-preload', 'electron-renderer'] as const
    ).map((target) => {
      const renderer = target === 'electron-renderer'
      const plan = createBuildPlan({
        id: target,
        target,
        command,
        platform: 'desktopClient',
        bundler: renderer ? config.bundler : 'rspack',
        mode: compileContext.options.mode,
        context: compileContext.context,
        contextPkg: compileContext.contextPkg,
        env: compileContext.env,
        config,
      })

      return renderer ? plan : { ...plan, entries: {} }
    })
  }

  async run(params: PlatformRunContext): Promise<void> {
    const { command, plans } = params
    const mainPlan = plans.find((plan) => plan.target === 'electron-main')
    const preloadPlan = plans.find((plan) => plan.target === 'electron-preload')
    const rendererPlan = plans.find(
      (plan) => plan.target === 'electron-renderer',
    )
    if (!mainPlan) {
      throw new Error('[ikaros] electron main plan is missing')
    }
    if (!preloadPlan) {
      throw new Error('[ikaros] electron preload plan is missing')
    }
    if (!rendererPlan) {
      throw new Error('[ikaros] electron renderer plan is missing')
    }

    if (command === 'server') {
      await this.dev(params, {
        mainPlan,
        preloadPlan,
        rendererPlan,
      })
    } else {
      await this.build(params, {
        mainPlan,
        preloadPlan,
        rendererPlan,
      })
    }
  }

  // ─── Dev ──────────────────────────────────────────────────────────────────

  /**
   * 开发模式：
   * 1. 启动 renderer dev server（通过 BundlerAdapter）
   * 2. watch main + preload（始终用 rspack）
   * 3. 启动 Electron 进程
   */
  private async dev(
    params: PlatformRunContext,
    plans: {
      mainPlan: BuildPlan
      preloadPlan: BuildPlan
      rendererPlan: BuildPlan
    },
  ): Promise<void> {
    const { compileContext: ctx, executor, logger } = params
    const { mainPlan, preloadPlan, rendererPlan } = plans
    logger.info({ text: '🚀 开始启动 Electron 开发环境...' })

    try {
      const mainConfig = asSingleRspackConfig(
        await executor.createConfig(mainPlan),
        mainPlan.id,
      )
      const preloadConfigs = asRspackConfigs(
        await executor.createConfig(preloadPlan),
      )
      assertDistinctEntryOutputs(ctx, [mainConfig, ...preloadConfigs])

      let mainPreloadWatchPromise: Promise<unknown> | undefined
      let mainOnBuildStatus: ((status: BuildStatus) => void) | undefined
      let preloadOnBuildStatus: ((status: BuildStatus) => void) | undefined

      const startMainPreloadWatchOnce = () => {
        if (!mainPreloadWatchPromise) {
          mainPreloadWatchPromise = this.watchMainAndPreload(
            executor,
            mainConfig,
            preloadConfigs,
            {
              onBuildStatus: (status) => {
                mainOnBuildStatus?.(status)
                preloadOnBuildStatus?.(status)
              },
              registerCleanup: ctx.registerCleanup,
            },
          )
        }
        return mainPreloadWatchPromise
      }

      await runDesktopClientDev({
        entryFile: this.resolveMainOutputFile(mainConfig, ctx),
        loadContextModule: ctx.loadContextModule,
        registerCleanup: ctx.registerCleanup,
        controlledRestart: isControlledRestartEnabled(ctx),
        inspectPort: ctx.userConfig?.electron?.build?.inspectPort,
        electronArgs: ctx.userConfig?.electron?.build?.electronArgs,

        startRendererDev: () => {
          return new Promise<number>((resolve, reject) => {
            executor
              .runDev(rendererPlan, {
                port: rendererPlan.dev.port,
                onBuildStatus: (status) => {
                  if (status.success) {
                    resolve(status.port ?? rendererPlan.dev.port)
                  } else {
                    reject(new Error(status.message))
                  }
                },
                registerCleanup: ctx.registerCleanup,
              })
              .catch(reject)
          })
        },

        startMainDev: async (options) => {
          mainOnBuildStatus = options?.onBuildStatus
          await startMainPreloadWatchOnce()
        },

        startPreloadDev: async (options) => {
          preloadOnBuildStatus = options?.onBuildStatus
          await startMainPreloadWatchOnce()
        },
      })

      logger.done({ text: '🎉 Electron 开发环境启动完成！' })
    } catch (err) {
      logger.error({ text: `❌ Electron 开发环境启动失败: ${err}` })
      throw err
    }
  }

  private async build(
    params: PlatformRunContext,
    plans: {
      mainPlan: BuildPlan
      preloadPlan: BuildPlan
      rendererPlan: BuildPlan
    },
  ): Promise<void> {
    const { compileContext: ctx, executor, logger } = params
    const { mainPlan, preloadPlan, rendererPlan } = plans
    await runBuildLifecycle(logger, async () => {
      const mainConfig = asSingleRspackConfig(
        await executor.createConfig(mainPlan),
        mainPlan.id,
      )
      const preloadConfigs = asRspackConfigs(
        await executor.createConfig(preloadPlan),
      )
      assertDistinctEntryOutputs(ctx, [mainConfig, ...preloadConfigs])

      const rendererConfig = await executor.createConfig(rendererPlan)
      const hotUpdatePaths = resolveHotUpdatePaths(ctx, mainConfig)

      let unionBuild = false
      let builtConfigs: Configuration[] = []
      const extraHotUpdateDirs: string[] = []

      await runDesktopClientBuild({
        buildMain: async () => {
          const safeMainConfig = disableOutputClean(mainConfig)
          const safePreloadConfigs = preloadConfigs.map(disableOutputClean)

          if (rendererPlan.bundler === 'rspack') {
            const rendererConfigs = asRspackConfigs(rendererConfig)
            const mainPreloadConfigs = [safeMainConfig, ...safePreloadConfigs]
            let hasFederationDelivery = false
            if (rendererPlan.federation?.bundleRemotes?.length) {
              hasFederationDelivery = await preflightFederationDelivery(
                [...mainPreloadConfigs, ...rendererConfigs],
                hotUpdatePaths
                  ? [
                      hotUpdatePaths.resourcesDistDir,
                      hotUpdatePaths.packageFile,
                    ]
                  : [],
              )
              if (!hasFederationDelivery) {
                throw new Error(
                  'Cannot preflight federation.bundleRemotes before desktop cleanup. The federation-delivery plugin is missing or incompatible.',
                )
              }
            }
            const unionConfigs = [
              ...mainPreloadConfigs,
              ...(hasFederationDelivery
                ? rendererConfigs
                : rendererConfigs.map(disableOutputClean)),
            ]

            await cleanOutputDirs(
              logger,
              hasFederationDelivery ? mainPreloadConfigs : unionConfigs,
            )

            await executor.runBuildConfig('rspack', unionConfigs, {
              onBuildStatus: ctx.onBuildStatus,
            })
            unionBuild = true
            builtConfigs = unionConfigs
            return
          }

          const mainPreloadConfigs = [safeMainConfig, ...safePreloadConfigs]
          await cleanOutputDirs(logger, mainPreloadConfigs)

          await this.runRspackConfigsWithExecutor(
            executor,
            mainPreloadConfigs,
            ctx,
          )
          builtConfigs = mainPreloadConfigs
        },

        buildPreload: async () => undefined,

        buildRenderer: async () => {
          if (unionBuild) return

          await executor.runBuild(rendererPlan, {
            onBuildStatus: ctx.onBuildStatus,
          })
          extraHotUpdateDirs.push(resolveRendererOutputDir(ctx, rendererPlan))
        },
      })

      if (hotUpdatePaths) {
        await prepareHotUpdateResources(
          ctx,
          hotUpdatePaths,
          builtConfigs,
          extraHotUpdateDirs,
        )
      }
    })

    logger.done({ text: '🎉 Electron 应用构建完成！' })
  }

  private async watchMainAndPreload(
    executor: BuildPlanExecutor,
    mainConfig: Configuration,
    preloadConfigs: Configuration[],
    options: {
      onBuildStatus?: (status: BuildStatus) => void
      registerCleanup?: (cleanup: () => Promise<void> | void) => void
    },
  ): Promise<void> {
    const safeMainConfig = disableOutputClean(mainConfig)
    const safePreloadConfigs = preloadConfigs.map(disableOutputClean)

    await executor.watchBuildConfig(
      'rspack',
      [safeMainConfig, ...safePreloadConfigs],
      {
        onBuildStatus: options.onBuildStatus,
        registerCleanup: options.registerCleanup,
      },
    )
  }

  private async runRspackConfigsWithExecutor(
    executor: BuildPlanExecutor,
    configs: Configuration[],
    ctx: CompileContext,
  ): Promise<void> {
    await executor.runBuildConfig('rspack', configs, {
      onBuildStatus: ctx.onBuildStatus,
    })
  }

  private resolveMainOutputFile(
    mainConfig: Configuration,
    ctx: CompileContext,
  ): string {
    const outDir = extractOutputPath(mainConfig) ?? 'dist/electron/main'
    const fileName = resolveMainFilename(mainConfig)

    return path.isAbsolute(outDir)
      ? path.join(outDir, fileName)
      : ctx.resolveContext(outDir, fileName)
  }
}

export const ElectronDesktopPlatformInstance = new ElectronDesktopPlatform()
