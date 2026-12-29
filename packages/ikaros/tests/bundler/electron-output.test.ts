import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyAdapterCapabilities,
  createBuildPlan,
} from '../../src/node/build-plan'
import { RspackAdapter } from '../../src/node/bundler/rspack/rspack-adapter'
import { runRspackBuild } from '../../src/node/bundler/rspack/rspack-runner'
import { Command } from '../../src/node/compile/compile-context'
import { configSchema } from '../../src/node/config/config-schema'
import { normalizeConfig } from '../../src/node/config/normalize-config'
import type { ElectronConfig } from '../../src/node/config/user-config'

describe('Electron entry output', () => {
  let context: string
  const adapter = new RspackAdapter()
  beforeEach(async () => {
    context = await mkdtemp(join(tmpdir(), 'ikaros-entry-'))
  })
  afterEach(async () => {
    await rm(context, { recursive: true, force: true })
  })

  async function plans(electron: ElectronConfig) {
    const command = Command.BUILD
    const config = await normalizeConfig({
      context,
      command,
      isElectron: true,
      resolveContext: (...paths) => join(context, ...paths),
      userConfig: { source: { tsconfig: 'paths.json' }, electron },
    })
    return (
      ['electron-main', 'electron-preload', 'electron-renderer'] as const
    ).map((target) =>
      createBuildPlan({
        id: target,
        platform: 'desktopClient',
        target,
        command,
        config,
        env: {},
        context,
      }),
    )
  }

  it('compiles CommonJS entries with runtime externals and tsconfig aliases', async () => {
    await writeFile(
      join(context, 'paths.json'),
      JSON.stringify({
        compilerOptions: { paths: { '@shared': ['./shared.ts'] } },
      }),
    )
    await writeFile(join(context, 'shared.ts'), 'export const value = 1234')
    await writeFile(
      join(context, 'index.ts'),
      "import {value} from '@shared'; console.log(value,require('electron'),require('external-lib'))",
    )
    const [main, preload, renderer] = await plans({
      main: {
        entry: 'index.ts',
        filename: 'main.cjs',
        externals: ['external-lib'],
      },
      preload: {
        entries: { bootstrap: 'index.ts', app: 'index.ts' },
        filename: '[name].cjs',
        externals: [/^external-/],
      },
    })
    expect(adapter.createConfig(renderer)).toHaveProperty(
      'resolve.tsConfig',
      join(context, 'paths.json'),
    )
    expect(
      applyAdapterCapabilities([{ ...renderer, bundler: 'vite' }])[0]
        .diagnostics,
    ).toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining('source.tsconfig'),
      }),
    )
    for (const plan of [main, preload]) {
      const configs = [adapter.createConfig(plan)].flat()
      for (const config of configs) {
        expect(config.resolve?.tsConfig).toBe(join(context, 'paths.json'))
        await runRspackBuild({
          ...config,
          output: { ...config.output, clean: false },
        })
      }
    }
    for (const path of [
      'main/main.cjs',
      'preload/bootstrap.cjs',
      'preload/app.cjs',
    ]) {
      const js = await readFile(join(context, 'dist/electron', path), 'utf8')
      expect(js).toMatch(/require\(["']external-lib["']\)/)
      expect(js).toMatch(/require\(["']electron["']\)/)
      expect(js).toContain('1234')
    }
  })
  it('rejects duplicate preload filenames and invalid entry templates', async () => {
    const [main, preload] = await plans({
      preload: { entries: { a: 'a.ts', b: 'b.ts' }, filename: 'preload.cjs' },
    })
    expect(() => adapter.createConfig(preload)).toThrow(
      'electron.preload.filename',
    )
    for (const filename of [
      '../bad.js',
      'C:\\bad.js',
      '[hash].js',
      '/absolute.js',
    ]) {
      main.electron = { main: { filename } }
      expect(() => adapter.createConfig(main)).toThrow('electron.main.filename')
    }
    expect(
      configSchema.safeParse({ electron: { main: { externals: 'invalid' } } })
        .success,
    ).toBe(false)
    expect(configSchema.safeParse({ source: { tsconfig: '' } }).success).toBe(
      false,
    )
  })
})
