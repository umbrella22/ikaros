import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  applyAdapterCapabilities,
  createBuildPlan,
} from '../../src/node/build-plan'
import * as optionalDependency from '../../src/node/shared/optional-dependency'
import { Command } from '../../src/node/compile/compile-context'
import { runCompile } from '../../src/node/compile/compile-pipeline'
import { createRspackOutputConfig } from '../../src/node/compile/web/rspack-config-sections'
import { configSchema } from '../../src/node/config/config-schema'
import { normalizeConfig } from '../../src/node/config/normalize-config'
import type { UserConfig } from '../../src/node/config/user-config'
import { inspectConfig } from '../../src/node/inspect/inspect-config'

const projectDirs: string[] = []

async function project(userConfig: UserConfig, setup?: string) {
  const context = await mkdtemp(join(tmpdir(), 'ikaros-federation-plan-'))
  projectDirs.push(context)
  const configFile = join(context, 'ikaros.config.mjs')
  const config = JSON.stringify(userConfig)
  await writeFile(
    configFile,
    setup
      ? `export default { ...${config}, plugins: [{ name: 'test-plugin', setup(api) { ${setup} } }] }`
      : `export default ${config}`,
  )
  await writeFile(
    join(context, 'package.json'),
    '{"name":"fixture","version":"1.0.0"}',
  )
  return { context, configFile, options: { platform: 'web' as const } }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(
    projectDirs.splice(0).map((context) =>
      rm(context, {
        recursive: true,
        force: true,
      }),
    ),
  )
})

describe('semantic federation configuration', () => {
  it.each(['constructor', '__proto__', 'toString', 'Prototype', 'SHOP'])(
    'rejects reserved or colliding delivery name %s at its config path',
    (name) => {
      const result = configSchema.safeParse({
        federation: {
          name: 'shell',
          bundleRemotes: [
            { name: 'shop', from: { dir: './shop' } },
            { name, from: { dir: './other' } },
          ],
        },
      })
      expect(result.error?.issues).toContainEqual(
        expect.objectContaining({
          path: ['federation', 'bundleRemotes', 1, 'name'],
          message: expect.stringContaining(name),
        }),
      )
    },
  )

  it('uses the inferred role consistently after a JS plugin injects a host', async () => {
    const fixture = await project(
      {},
      "api.modifyBuildPlan(plan => ({ ...plan, federation: { name: 'shell' } }))",
    )
    const result = await inspectConfig(fixture)
    expect(result.buildPlans).toMatchObject([
      { federation: { role: 'host', entryStrategy: { publicPath: '/' } } },
    ])
    expect(result.bundlerConfigs).toMatchObject({
      web: { output: { publicPath: '/' } },
    })
  })

  it.each([
    [
      { exposes: { './Panel': './src/panel.js' } },
      { remotes: { shop: 'shop@/shop/mf-manifest.json' } },
    ],
    [
      { remotes: { shop: 'shop@/shop/mf-manifest.json' } },
      { exposes: { './Panel': './src/panel.js' } },
    ],
  ])(
    'recomputes the inferred role when a plan plugin extends %j',
    async (initial, additions) => {
      const fixture = await project(
        { federation: { name: 'catalog', ...initial } },
        `api.modifyBuildPlan(p => ({
          ...p, federation: { ...p.federation, ...${JSON.stringify(additions)} }
        }))`,
      )
      const result = await inspectConfig(fixture)
      expect(result.buildPlans).toMatchObject([
        {
          federation: {
            role: 'dual',
            entryStrategy: {
              exposes: true,
              staticNames: ['shop'],
              publicPath: 'auto',
            },
          },
        },
      ])
      expect(result.bundlerConfigs).toMatchObject({
        web: { output: { publicPath: 'auto' } },
      })
    },
  )

  it('keeps an explicit role constraint after a plugin adds remotes', async () => {
    const fixture = await project(
      {
        federation: {
          name: 'catalog',
          role: 'remote',
          exposes: { './Panel': './src/panel.js' },
        },
      },
      `api.modifyBuildPlan(p => {
        p.federation.remotes = { shop: 'shop@/shop/mf-manifest.json' }
      })`,
    )
    await expect(inspectConfig(fixture)).rejects.toThrow(/Use the dual role/)
  })

  it('rejects a final config that removed the declared delivery plugin', async () => {
    const fixture = await project(
      {
        federation: {
          name: 'shell',
          bundleRemotes: [{ name: 'catalog', from: { dir: 'dist/release' } }],
        },
      },
      "api.modifyRspackPlugins(plugins => plugins.remove('federation-delivery'))",
    )
    await expect(inspectConfig(fixture)).rejects.toThrow(
      /requires the federation-delivery plugin/,
    )
  })

  it('uses a deployment base set by a group plan hook in both inspect views', async () => {
    const fixture = await project(
      {
        federation: {
          name: 'catalog',
          exposes: { './Panel': './src/panel.js' },
        },
      },
      "api.modifyBuildPlans(plans => { plans[0].output.base = '/suite/' })",
    )
    const result = await inspectConfig(fixture)
    expect(result.buildPlans).toMatchObject([
      {
        output: { base: '/suite/' },
        federation: {
          role: 'remote',
          entryStrategy: { publicPath: '/suite/' },
        },
      },
    ])
    expect(result.bundlerConfigs).toMatchObject({
      web: { output: { publicPath: '/suite/' } },
    })
  })

  it.each([
    { bundle: { rspack: { moduleFederation: { name: 'raw-remote' } } } },
    {
      federation: { name: 'host' },
      bundle: { rspack: { moduleFederation: [] } },
    },
  ])('rejects the removed Rspack federation option in %j', (config) => {
    expect(configSchema.safeParse(config).error?.issues).toContainEqual({
      code: 'unrecognized_keys',
      keys: ['moduleFederation'],
      path: ['bundle', 'rspack'],
      message: 'Unrecognized key: "moduleFederation"',
    })
  })

  it.each([
    { name: 'bad name' },
    { name: 'host', unknown: true },
    { name: 'host', shared: { vue: { invalid: true } } },
    { name: 'host', role: 'host', exposes: { './x': './x.ts' } },
    { name: 'host', role: 'remote' },
    {
      name: 'host',
      role: 'remote',
      exposes: { './x': './x.ts' },
      bundleRemotes: [{ name: 'remote', from: { dir: 'dist' } }],
    },
  ])('rejects invalid roles and fields for %j', (federation) => {
    expect(configSchema.safeParse({ federation }).success).toBe(false)
  })

  it.each([
    '..',
    { package: './vendor' },
    { package: 'catalog', subpath: '../dist/mf-manifest.json' },
    { package: 'catalog', subpath: '/mf-manifest.json' },
  ])(
    'requires package references to resolve through exports for %j',
    (sharedContract) => {
      expect(
        configSchema.safeParse({
          federation: { name: 'host', sharedContract },
        }).success,
      ).toBe(false)
      expect(
        configSchema.safeParse({
          federation: {
            name: 'host',
            sharedContract: { file: '../contract.json' },
          },
        }).success,
      ).toBe(true)
    },
  )

  it.each([
    'catalog@./remotes/mf-manifest.json',
    'catalog@../remotes/mf-manifest.json',
    'catalog@//cdn.example.com/mf-manifest.json',
    'catalog@file:///tmp/mf-manifest.json',
    'catalog',
  ])('rejects ambiguous or unsupported static remote %s', (entry) => {
    expect(() =>
      configSchema.parse({
        federation: { name: 'host', remotes: { catalog: entry } },
      }),
    ).toThrow(/Use name@https:\/\/host/)
  })

  it('derives the dual role and keeps static entries and explicit base', async () => {
    const userConfig = configSchema.parse({
      output: { base: '/' },
      federation: {
        name: 'catalog',
        exposes: { './catalog': './src/catalog.ts' },
        remotes: {
          inventory: 'inventory@/suite/inventory/mf-manifest.json',
          profile: 'profile@https://cdn.example.com/mf-manifest.json',
        },
      },
    }) as UserConfig
    const { context } = await project(userConfig)
    const resolveContext = (...paths: string[]) => join(context, ...paths)
    const config = await normalizeConfig({
      command: Command.BUILD,
      context,
      resolveContext,
      userConfig,
    })
    const plan = createBuildPlan({
      id: 'web',
      target: 'web',
      platform: 'web',
      context,
      env: {},
      command: Command.BUILD,
      config,
    })
    expect(plan.federation).toMatchObject({
      role: 'dual',
      remotes: userConfig.federation?.remotes,
    })
    expect(createRspackOutputConfig(plan, resolveContext)).toMatchObject({
      publicPath: '/',
      uniqueName: 'catalog',
      chunkLoadingGlobal: 'catalog_chunk',
    })
    expect(
      createRspackOutputConfig(
        {
          ...plan,
          output: { ...plan.output, explicitBase: undefined },
        },
        resolveContext,
      )?.publicPath,
    ).toBe('auto')
  })

  it('reports unsupported library builds before requiring the optional peer', async () => {
    const fixture = await project({
      federation: { name: 'catalog' },
      library: { entry: './index.ts' },
    })
    const result = await inspectConfig(fixture)
    expect(result.diagnostics.planCapabilities).toMatchObject({
      web: expect.arrayContaining([
        expect.objectContaining({ id: 'federation', status: 'unsupported' }),
      ]),
    })
    expect(JSON.stringify(result.diagnostics.planDiagnostics)).toContain(
      'requires an application build',
    )
    await expect(
      runCompile({ ...fixture, command: Command.BUILD }),
    ).rejects.toThrow(/requires an application build/)
  })

  it('reports Vite as unsupported without requiring either optional peer', async () => {
    const fixture = await project({
      bundle: { adapter: 'vite' },
      federation: { name: 'catalog' },
    })
    const result = await inspectConfig({ ...fixture, command: Command.SERVER })
    expect(result.diagnostics.planBundlers).toEqual({ web: 'vite' })
    expect(JSON.stringify(result.diagnostics.planDiagnostics)).toContain(
      'requires Rspack',
    )
    await expect(
      runCompile({ ...fixture, command: Command.SERVER }),
    ).rejects.toThrow(/requires Rspack/)
  })

  it('reports target and local shared contract details before requiring the optional peer', async () => {
    vi.spyOn(optionalDependency, 'resolveOptionalDependency').mockReturnValue(
      undefined,
    )
    const fixture = await project({
      federation: {
        name: 'catalog',
        strictVersionCheck: 'error',
        sharedContract: { file: './contract.json' },
      },
    })
    await writeFile(
      join(fixture.context, 'contract.json'),
      JSON.stringify({
        schemaVersion: 1,
        contractName: 'catalog-contract',
        contractVersion: '1.0.0',
        shared: { 'missing-provider': { requiredVersion: '^1.0.0' } },
      }),
    )
    const result = await inspectConfig(fixture)
    expect(result.buildPlans).toMatchObject([
      {
        target: 'web',
        federation: {
          role: 'host',
          entryStrategy: {
            exposes: false,
            staticNames: [],
            bundledNames: [],
            publicPath: '/',
          },
          sharedResolution: {
            contract: {
              path: join(fixture.context, 'contract.json'),
              contractVersion: '1.0.0',
            },
            entries: [
              {
                name: 'missing-provider',
                effective: { requiredVersion: '^1.0.0' },
              },
            ],
          },
        },
      },
    ])
    expect(JSON.stringify(result.diagnostics.watch)).toContain('contract.json')
    expect(JSON.stringify(result.diagnostics.planDiagnostics)).toContain(
      'pnpm add -D @module-federation/enhanced',
    )
    await expect(
      runCompile({ ...fixture, command: Command.BUILD }),
    ).rejects.toThrow(/missing-provider/)
    await expect(
      runCompile({ ...fixture, command: Command.SERVER }),
    ).rejects.toThrow(/missing-provider/)
  })

  it('uses the actual command and target for support', async () => {
    const fixture = await project({})
    const resolveContext = (...paths: string[]) =>
      join(fixture.context, ...paths)
    const config = await normalizeConfig({
      command: Command.SERVER,
      context: fixture.context,
      resolveContext,
      userConfig: {
        federation: { name: 'catalog', exposes: { './index': './index.ts' } },
        library: { entry: './index.ts' },
      },
    })
    const params = {
      ...fixture,
      config,
      command: Command.SERVER,
      platform: 'desktopClient' as const,
      id: 'test',
      env: {},
    }
    const renderer = createBuildPlan({ ...params, target: 'electron-renderer' })
    const main = createBuildPlan({ ...params, target: 'electron-main' })
    const preload = createBuildPlan({ ...params, target: 'electron-preload' })
    const vite = { ...renderer, bundler: 'vite' as const }
    const [rendererPlan, mainPlan, preloadPlan, vitePlan] =
      applyAdapterCapabilities([renderer, main, preload, vite])
    expect(rendererPlan.capabilities).toContainEqual(
      expect.objectContaining({ id: 'federation', status: 'supported' }),
    )
    expect(rendererPlan.federation?.role).toBe('remote')
    expect(mainPlan.federation).toBeUndefined()
    expect(preloadPlan.federation).toBeUndefined()
    expect(vitePlan.diagnostics).toContainEqual(
      expect.objectContaining({
        level: 'error',
        message: expect.stringContaining('requires Rspack'),
      }),
    )
  })
})
