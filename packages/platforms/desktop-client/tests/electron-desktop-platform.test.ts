import { afterEach, describe, expect, it, vi } from 'vitest'

const runnerMocks = vi.hoisted(() => {
  const runDesktopClientBuild = vi.fn(
    async (params: {
      buildMain: () => Promise<unknown>
      buildPreload: () => Promise<unknown>
      buildRenderer: () => Promise<unknown>
    }) => {
      await params.buildMain()
      await Promise.all([params.buildPreload(), params.buildRenderer()])
    },
  )

  return {
    runDesktopClientDev: vi.fn(async () => undefined),
    runDesktopClientBuild,
  }
})

const fsMocks = vi.hoisted(() => ({
  rm: vi.fn(async () => undefined),
  mkdir: vi.fn(async () => undefined),
  cp: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined),
}))

vi.mock('../src/runner', () => runnerMocks)
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    promises: {
      ...actual.promises,
      rm: fsMocks.rm,
      mkdir: fsMocks.mkdir,
      cp: fsMocks.cp,
      writeFile: fsMocks.writeFile,
    },
  }
})

import { Command, normalizeConfig } from '@ikaros-cli/ikaros/testing'
import { ElectronDesktopPlatform } from '../src/platform/electron-desktop-platform'
import type {
  BuildPlan,
  BuildPlanExecutor,
  CompileContext,
} from '@ikaros-cli/ikaros/adapter'

const createPlan = (
  target: BuildPlan['target'],
  bundler: BuildPlan['bundler'] = 'rspack',
): BuildPlan => ({
  id: target,
  command: 'server',
  platform: 'desktopClient',
  target,
  bundler,
  context: '/test/project',
  env: {},
  entries: {},
  source: {
    define: {},
    alias: {},
    extensions: ['.ts', '.js'],
    framework: 'none',
    browserslist: 'defaults',
  },
  dev: {
    port: 3000,
    https: false,
    pages: false,
  },
  output: {
    base: '/',
    dir: 'dist',
    assetsDir: '',
    gzip: false,
    sourceMap: false,
    report: false,
    cache: false,
    checkCycles: false,
  },
  adapterOptions: {},
  app: { target: 'pc' },
  log: { level: 'normal' },
  capabilities: [],
  provenance: [],
  diagnostics: [],
})

describe('ElectronDesktopPlatform', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('联邦交付插件缺失时在清理任何输出前停止', async () => {
    const renderer = createPlan('electron-renderer')
    renderer.federation = {
      name: 'shell',
      role: 'host',
      bundleRemotes: [{ name: 'catalog', from: { dir: 'dist/main/stored' } }],
    }
    const plans = [
      createPlan('electron-main'),
      createPlan('electron-preload'),
      renderer,
    ]
    for (const plan of plans) plan.command = 'build'
    const executor: BuildPlanExecutor = {
      createConfig: vi.fn(async (plan: BuildPlan) => ({
        output: {
          path: '/test/project/dist/' + plan.target.slice('electron-'.length),
        },
        plugins: [],
      })),
      runDev: vi.fn(),
      runDevConfig: vi.fn(),
      runBuild: vi.fn(),
      runBuildConfig: vi.fn(),
      watchBuild: vi.fn(),
      watchBuildConfig: vi.fn(),
    }
    await expect(
      new ElectronDesktopPlatform().run({
        command: 'build',
        plans,
        compileContext: { context: '/test/project' } as CompileContext,
        pluginManager: {} as never,
        executor,
        logger: {
          info: vi.fn(),
          done: vi.fn(),
          error: vi.fn(),
          warning: vi.fn(),
          okay: vi.fn(),
        },
      }),
    ).rejects.toThrow(/Cannot preflight federation.bundleRemotes/)
    expect(fsMocks.rm).not.toHaveBeenCalled()
    expect(executor.runBuildConfig).not.toHaveBeenCalled()
  })

  it('保留 Electron 三个 target 的入口、引擎和混合框架', async () => {
    const context = '/test/project'
    const resolveContext = (...paths: string[]) => [context, ...paths].join('/')
    const config = await normalizeConfig({
      command: Command.BUILD,
      context,
      resolveContext,
      isElectron: true,
      userConfig: {
        app: { target: 'mobile' },
        log: { level: 'quiet' },
      },
    })
    const platform = new ElectronDesktopPlatform()
    const plans = await platform.createPlans({
      command: Command.BUILD,
      compileContext: {
        context,
        options: { mode: 'production' },
        env: {},
      } as CompileContext,
      config: { ...config, bundler: 'vite', isReact: true, isVue: true },
    })

    expect(plans.map((plan) => [plan.target, plan.bundler])).toEqual([
      ['electron-main', 'rspack'],
      ['electron-preload', 'rspack'],
      ['electron-renderer', 'vite'],
    ])
    expect(plans[0].entries).toEqual({})
    expect(plans[1].entries).toEqual({})
    expect(plans[2].entries.index.html).toBe(
      '/test/project/src/renderer/index.html',
    )
    for (const plan of plans) {
      expect(plan.app.target).toBe('mobile')
      expect(plan.log.level).toBe('quiet')
      expect(plan.source.framework).toBe('mixed')
    }
  })

  it('dev 模式应透传 electron.build inspectPort 与 electronArgs', async () => {
    const platform = new ElectronDesktopPlatform()
    const plans = [
      createPlan('electron-main'),
      createPlan('electron-preload'),
      createPlan('electron-renderer', 'vite'),
    ]
    const executor: BuildPlanExecutor = {
      createConfig: vi.fn(async (plan: BuildPlan) => {
        if (plan.target === 'electron-main') {
          return {
            target: 'electron-main',
            output: {
              path: '/test/project/dist/electron/main',
              filename: 'main.js',
            },
          }
        }
        if (plan.target === 'electron-preload') {
          return [
            {
              target: 'electron-preload',
              output: {
                path: '/test/project/dist/electron/preload',
                filename: 'preload.js',
              },
            },
          ]
        }
        return {}
      }),
      runDev: vi.fn(),
      runDevConfig: vi.fn(),
      runBuild: vi.fn(),
      runBuildConfig: vi.fn(),
      watchBuild: vi.fn(),
      watchBuildConfig: vi.fn(),
    }

    await platform.run({
      command: 'server',
      plans,
      compileContext: {
        context: '/test/project',
        userConfig: {
          electron: {
            build: {
              debug: true,
              inspectPort: 9333,
              electronArgs: ['--foo', 'bar'],
            },
          },
        },
        contextPkg: {
          name: 'test-app',
          version: '1.0.0',
        },
        resolveContext: (...paths: string[]) =>
          ['/test/project', ...paths].join('/'),
        loadContextModule: vi.fn(),
        registerCleanup: vi.fn(),
      } as unknown as CompileContext,
      pluginManager: {} as never,
      executor,
      logger: {
        info: vi.fn(),
        done: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        okay: vi.fn(),
      },
    })

    expect(runnerMocks.runDesktopClientDev).toHaveBeenCalledWith(
      expect.objectContaining({
        entryFile: '/test/project/dist/electron/main/main.js',
        controlledRestart: true,
        inspectPort: 9333,
        electronArgs: ['--foo', 'bar'],
      }),
    )
  })

  it('build hotReload + vite renderer 应复制 renderer 产物到 resources', async () => {
    const platform = new ElectronDesktopPlatform()
    const plans = [
      { ...createPlan('electron-main'), command: 'build' as const },
      { ...createPlan('electron-preload'), command: 'build' as const },
      { ...createPlan('electron-renderer', 'vite'), command: 'build' as const },
    ]
    const executor: BuildPlanExecutor = {
      createConfig: vi.fn(async (plan: BuildPlan) => {
        if (plan.target === 'electron-main') {
          return {
            target: 'electron-main',
            output: {
              path: '/test/project/dist/electron/main',
              filename: 'main.js',
            },
          }
        }
        if (plan.target === 'electron-preload') {
          return [
            {
              target: 'electron-preload',
              output: {
                path: '/test/project/dist/electron/preload',
                filename: 'preload.js',
              },
            },
          ]
        }
        return {
          build: {
            outDir: '/test/project/dist/electron/renderer',
          },
        }
      }),
      runDev: vi.fn(),
      runDevConfig: vi.fn(),
      runBuild: vi.fn(async () => 'renderer built'),
      runBuildConfig: vi.fn(async () => 'main built'),
      watchBuild: vi.fn(),
      watchBuildConfig: vi.fn(),
    }

    await platform.run({
      command: 'build',
      plans,
      compileContext: {
        context: '/test/project',
        userConfig: {
          electron: {
            build: {
              hotReload: true,
            },
          },
        },
        contextPkg: {
          name: 'test-app',
          version: '1.0.0',
        },
        resolveContext: (...paths: string[]) =>
          ['/test/project', ...paths].join('/'),
        loadContextModule: vi.fn(),
        registerCleanup: vi.fn(),
      } as unknown as CompileContext,
      pluginManager: {} as never,
      executor,
      logger: {
        info: vi.fn(),
        done: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        okay: vi.fn(),
      },
    })

    expect(fsMocks.writeFile).toHaveBeenCalledWith(
      '/test/project/build/resources/package.json',
      expect.stringContaining('"main": "dist/main/main.js"'),
    )
    expect(fsMocks.cp).toHaveBeenCalledWith(
      '/test/project/dist/electron/main',
      '/test/project/build/resources/dist/main',
      expect.any(Object),
    )
    expect(fsMocks.cp).toHaveBeenCalledWith(
      '/test/project/dist/electron/preload',
      '/test/project/build/resources/dist/preload',
      expect.any(Object),
    )
    expect(fsMocks.cp).toHaveBeenCalledWith(
      '/test/project/dist/electron/renderer',
      '/test/project/build/resources/dist/renderer',
      expect.any(Object),
    )
  })

  function runWithOutputs(
    command: 'server' | 'build',
    filename: string | (() => string),
    preloads: Array<string | (() => string)> = ['bridge.cjs'],
  ) {
    const plans = [
      createPlan('electron-main'),
      createPlan('electron-preload'),
      createPlan('electron-renderer'),
    ]
    for (const plan of plans) plan.command = command
    const path = '/test/project/out/shell'
    const executor: BuildPlanExecutor = {
      createConfig: vi.fn(async (plan: BuildPlan) => {
        if (plan.target === 'electron-main') {
          return {
            target: plan.target,
            entry: { main: './main.ts' },
            output: { path, filename },
          }
        }
        if (plan.target === 'electron-preload') {
          return preloads.map((name, index) => ({
            target: plan.target,
            entry: { ['preload' + index]: './preload.ts' },
            output: { path, filename: name },
          }))
        }
        return { output: { path: '/test/project/out/renderer' } }
      }),
      runDev: vi.fn(),
      runDevConfig: vi.fn(),
      runBuild: vi.fn(),
      runBuildConfig: vi.fn(),
      watchBuild: vi.fn(),
      watchBuildConfig: vi.fn(),
    }
    return new ElectronDesktopPlatform().run({
      command,
      plans,
      compileContext: {
        context: '/test/project',
        userConfig: { electron: { build: { hotReload: true } } },
        resolveContext: (...parts: string[]) =>
          ['/test/project', ...parts].join('/'),
      } as CompileContext,
      pluginManager: {} as never,
      executor,
      logger: {
        info: vi.fn(),
        done: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        okay: vi.fn(),
      },
    })
  }

  it.each([
    ['main.cjs', 'main.cjs'],
    ['nested/[name].cjs', 'nested/main.cjs'],
  ])(
    'dev 和热更新使用最终入口 %s，允许主进程和预加载共享目录',
    async (filename, resolved) => {
      await runWithOutputs('server', filename)
      expect(runnerMocks.runDesktopClientDev).toHaveBeenCalledWith(
        expect.objectContaining({
          entryFile: '/test/project/out/shell/' + resolved,
        }),
      )
      await runWithOutputs('build', filename)
      expect(fsMocks.writeFile).toHaveBeenCalledWith(
        '/test/project/build/resources/package.json',
        expect.stringContaining('"main": "dist/shell/' + resolved + '"'),
      )
    },
  )

  it.each(['server', 'build'] as const)(
    '%s 在启动或清理前拒绝同名入口',
    async (command) => {
      await expect(
        runWithOutputs(command, '[name].cjs', ['./main.cjs']),
      ).rejects.toThrow(/output conflict.*main.cjs/)
      await expect(
        runWithOutputs(command, 'main.cjs', ['[name].cjs', 'preload0.cjs']),
      ).rejects.toThrow(/output conflict.*preload0.cjs/)
      expect(runnerMocks.runDesktopClientDev).not.toHaveBeenCalled()
      expect(runnerMocks.runDesktopClientBuild).not.toHaveBeenCalled()
      expect(fsMocks.rm).not.toHaveBeenCalled()
    },
  )

  it('无法预知预加载文件名时不执行用户回调', async () => {
    const callback = vi.fn(() => 'bridge.cjs')
    await runWithOutputs('build', 'main.cjs', [callback])
    expect(callback).not.toHaveBeenCalled()
  })

  it.each([
    '../escape.js',
    '/escape.js',
    'C:\\escape.js',
    '[name].[hash].js',
    () => 'entry.js',
  ])('dev 和热更新拒绝无法在输出目录内定位的主入口 %s', async (filename) => {
    await expect(runWithOutputs('server', filename)).rejects.toThrow(
      /output.filename/,
    )
    await expect(runWithOutputs('build', filename)).rejects.toThrow(
      /output.filename/,
    )
    expect(fsMocks.rm).not.toHaveBeenCalled()
  })
})
