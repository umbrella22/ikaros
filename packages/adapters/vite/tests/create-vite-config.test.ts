import { describe, expect, it } from 'vitest'

import { createViteConfig } from '../src/config/create-vite-config'
import { createMinimalPlan } from './test-utils'

describe('createViteConfig', () => {
  it('should not throw with minimal params', () => {
    expect(() => createViteConfig(createMinimalPlan())).not.toThrow()
  })

  it('should set root to context', () => {
    const config = createViteConfig(createMinimalPlan())
    expect(config.root).toBe('/test/project')
  })

  it('should set base from params', () => {
    const config = createViteConfig(
      createMinimalPlan({
        output: { base: '/app/' },
      }),
    )
    expect(config.base).toBe('/app/')
  })

  it('should set mode from params', () => {
    const config = createViteConfig(createMinimalPlan({ mode: 'production' }))
    expect(config.mode).toBe('production')
  })

  it('should configure dev server for command=server', () => {
    const config = createViteConfig(
      createMinimalPlan({
        command: 'server',
        dev: { port: 5173 },
      }),
    )
    expect(config.server).toBeDefined()
    expect(config.server?.host).toBe('0.0.0.0')
    expect(config.server?.port).toBe(5173)
    expect(config.server?.strictPort).toBe(true)
  })

  it('should not configure server for command=build', () => {
    const config = createViteConfig(createMinimalPlan({ command: 'build' }))
    expect(config.server).toBeUndefined()
  })

  it('uses the final dev.host without mapping Rspack static paths onto Vite', () => {
    const config = createViteConfig(
      createMinimalPlan({
        dev: {
          host: '127.0.0.1',
          static: { directory: 'files', publicPath: '/cdn/' },
        },
      }),
    )
    expect(config.server?.host).toBe('127.0.0.1')
    expect(config.publicDir).toBeUndefined()
  })

  it('should set appType to spa for single page', () => {
    const config = createViteConfig(createMinimalPlan())
    expect(config.appType).toBe('spa')
  })

  it('should set appType to mpa for multiple pages', () => {
    const config = createViteConfig(
      createMinimalPlan({
        entries: {
          index: { html: '/index.html', import: '/src/index.ts' },
          about: { html: '/about.html', import: '/src/about.ts' },
        },
      }),
    )
    expect(config.appType).toBe('mpa')
  })

  it('should set default @ alias', () => {
    const config = createViteConfig(createMinimalPlan())
    expect(config.resolve?.alias).toHaveProperty('@', '/test/project/src')
  })

  it('should merge user aliases with default', () => {
    const config = createViteConfig(
      createMinimalPlan({
        source: { alias: { '~': '/custom/path' } },
      }),
    )
    expect(config.resolve?.alias).toHaveProperty('@', '/test/project/src')
    expect(config.resolve?.alias).toHaveProperty('~', '/custom/path')
  })

  it('should expand rspack extension spread syntax for Vite', () => {
    const config = createViteConfig(
      createMinimalPlan({
        source: {
          extensions: ['...', '.mjs', '.jsx', '.ts', '.tsx'],
        },
      }),
    )

    expect(config.resolve?.extensions).toContain('.js')
  })

  it('should set outDir for electron renderer', () => {
    const config = createViteConfig(
      createMinimalPlan({
        platform: 'desktopClient',
        target: 'electron-renderer',
      }),
    )
    expect(config.build?.outDir).toBe('/test/project/dist/electron/renderer')
  })

  it('should set custom outDir', () => {
    const config = createViteConfig(
      createMinimalPlan({
        output: { dir: 'output' },
      }),
    )
    expect(config.build?.outDir).toBe('/test/project/output')
  })

  it('should normalize define values', () => {
    const config = createViteConfig(
      createMinimalPlan({
        env: { MODE: 'development' },
        source: { define: { APP_NAME: 'test' } },
      }),
    )
    expect(config.define).toHaveProperty(
      'import.meta.env.MODE',
      '"development"',
    )
    expect(config.define).not.toHaveProperty('MODE')
    expect(config.define).toHaveProperty('APP_NAME', '"test"')
  })

  it('should properly serialize object define values', () => {
    const config = createViteConfig(
      createMinimalPlan({
        source: { define: { PKG: { name: 'app', version: '1.0' } } },
      }),
    )
    expect(config.define).toHaveProperty(
      'PKG',
      '{"name":"app","version":"1.0"}',
    )
  })

  it('should set sourcemap from userConfig', () => {
    const config = createViteConfig(
      createMinimalPlan({
        command: 'build',
        output: { sourceMap: true },
      }),
    )
    expect(config.build?.sourcemap).toBe(true)
  })

  it('should default sourcemap to false', () => {
    const config = createViteConfig(createMinimalPlan({ command: 'build' }))
    expect(config.build?.sourcemap).toBe(false)
  })

  it('should include ikaros build plugin for build command', () => {
    const config = createViteConfig(createMinimalPlan({ command: 'build' }))
    const pluginNames = (config.plugins as Array<{ name?: string }>)
      .filter((p) => p && typeof p === 'object' && 'name' in p)
      .map((p) => p.name)
    expect(pluginNames).toContain('ikaros:vite-build')
  })

  it('should not include ikaros build plugin for server command', () => {
    const config = createViteConfig(createMinimalPlan({ command: 'server' }))
    const pluginNames = (config.plugins as Array<{ name?: string }>)
      .filter((p) => p && typeof p === 'object' && 'name' in p)
      .map((p) => p.name)
    expect(pluginNames).not.toContain('ikaros:vite-build')
  })

  it('should accept mode and contextPkg without error', () => {
    const config = createViteConfig(
      createMinimalPlan({
        contextPkg: { name: 'test-app', version: '1.0.0' },
      }),
    )
    expect(config).toBeDefined()
  })

  it('should configure proxy for dev server', () => {
    const config = createViteConfig(
      createMinimalPlan({
        command: 'server',
        dev: {
          proxy: { '/api': 'http://localhost:8080' },
        },
      }),
    )
    expect(config.server?.proxy).toEqual({ '/api': 'http://localhost:8080' })
  })

  it('should configure https for dev server', () => {
    const config = createViteConfig(
      createMinimalPlan({
        command: 'server',
        dev: { https: true },
      }),
    )
    expect(config.server?.https).toEqual({})
  })

  it('should merge raw Vite options after generated defaults', () => {
    const config = createViteConfig(
      createMinimalPlan({
        vite: {
          config: {
            server: {
              host: '127.0.0.1',
            },
            build: {
              target: 'esnext',
            },
          },
        },
      }),
    )

    expect(config.server?.host).toBe('127.0.0.1')
    expect(config.server?.strictPort).toBe(true)
    expect(config.build?.target).toBe('esnext')
  })

  it('should resolve the configured native Vite config file', () => {
    const config = createViteConfig(
      createMinimalPlan({
        vite: {
          configFile: './vite.config.ts',
        },
      }),
    )

    expect(config.configFile).toBe('/test/project/vite.config.ts')
  })
})
