import { describe, expect, it } from 'vitest'

import { ViteBundlerAdapter } from '../src/vite-adapter'
import { createMinimalPlan } from './test-utils'

describe('ViteBundlerAdapter', () => {
  it('should have name = "vite"', () => {
    const adapter = new ViteBundlerAdapter()
    expect(adapter.name).toBe('vite')
  })

  it('should create config without throwing', () => {
    const adapter = new ViteBundlerAdapter()
    const config = adapter.createConfig(createMinimalPlan())
    expect(config).toBeDefined()
    expect(config.root).toBe('/test/project')
  })

  it('should create config for build command', () => {
    const adapter = new ViteBundlerAdapter()
    const config = adapter.createConfig(createMinimalPlan({ command: 'build' }))
    expect(config).toBeDefined()
    expect(config.server).toBeUndefined()
  })

  it('should accept all CreateConfigParams fields', () => {
    const adapter = new ViteBundlerAdapter()
    const config = adapter.createConfig(
      createMinimalPlan({
        mode: 'production',
        contextPkg: { name: 'my-app', version: '2.0.0' },
        config: {
          define: { __APP__: 'test' },
          resolve: { alias: { '~': '/custom' } },
          build: { sourceMap: true, cache: true },
          vite: { plugins: [] },
        },
      }),
    )
    expect(config).toBeDefined()
    expect(config.mode).toBe('production')
    expect(config.resolve?.alias).toHaveProperty('~', '/custom')
  })

  it('Vite 多页输入来自 HTML，保留多入口项目的页面选择', () => {
    const first = createMinimalPlan({ command: 'build' })
    const entryImport = ['/test/project/src/a.ts', '/test/project/src/b.ts']
    const config = new ViteBundlerAdapter().createConfig({
      ...first,
      entries: {
        ...first.entries,
        index: { ...first.entries.index, import: entryImport },
        admin: {
          import: [
            '/test/project/src/admin-a.ts',
            '/test/project/src/admin-b.ts',
          ],
        },
      },
      dev: { ...first.dev, pages: ['admin'] },
    })

    expect(config.build?.rollupOptions?.input).toEqual({ admin: 'admin.html' })
  })

  it('支持旧计划并从计划读取日志级别和 Electron 输出目录', () => {
    const base = createMinimalPlan({ command: 'build' })
    const adapter = new ViteBundlerAdapter()

    expect(adapter.createConfig(base).logLevel).toBeUndefined()
    expect(
      adapter.createConfig({
        ...base,
        target: 'electron-renderer',
        platform: 'desktopClient',
        log: { level: 'quiet' },
        electron: { build: { outDir: 'desktop' } },
      }),
    ).toMatchObject({
      base: './',
      logLevel: 'error',
      build: { outDir: '/test/project/desktop/renderer' },
    })
  })
})
