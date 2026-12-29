import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import os, { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createBuildPlan,
  type BuildTargetKind,
} from '../../src/node/build-plan'
import { RspackAdapter } from '../../src/node/bundler/rspack/rspack-adapter'
import { runRspackBuild } from '../../src/node/bundler/rspack/rspack-runner'
import { Command } from '../../src/node/compile/compile-context'
import { createRspackPerformanceConfig } from '../../src/node/compile/web/rspack-performance-config'
import { normalizeConfig } from '../../src/node/config/normalize-config'
import StatsPlugin from '../../src/node/plugins/stats-plugin'

describe('Rspack desktop targets', () => {
  let context: string

  beforeEach(async () => {
    context = await mkdtemp(join(tmpdir(), 'ikaros-rspack-targets-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(context, { recursive: true, force: true })
  })

  async function planFor(target: BuildTargetKind) {
    const command = Command.BUILD
    const isElectron = target !== 'web'
    const config = await normalizeConfig({
      context,
      resolveContext: (...parts) => join(context, ...parts),
      command,
      isElectron,
      userConfig: {
        electron: {
          main: { entry: 'index.js' },
          preload: { entries: { bridge: 'index.js' } },
        },
      },
    })
    return createBuildPlan({
      id: target,
      platform: isElectron ? 'desktopClient' : 'web',
      target,
      command,
      config,
      env: {},
      context,
    })
  }

  it.each(['electron-main', 'electron-preload'] as const)(
    '%s keeps a large dependency in the fixed-name entry asset',
    async (target) => {
      const dependency = join(context, 'node_modules', 'large-package')
      await mkdir(dependency, { recursive: true })
      // Both the vendor and remaining entry must clear the 30 kB split threshold.
      await writeFile(
        join(dependency, 'index.js'),
        "module.exports = '" + 'x'.repeat(40000) + "'",
      )
      await writeFile(
        join(context, 'index.js'),
        "console.log(require('large-package'), '" + 'y'.repeat(40000) + "')",
      )
      const plan = await planFor(target)
      const config = new RspackAdapter().createConfig(plan)
      const single = Array.isArray(config) ? config[0] : config
      await runRspackBuild({
        ...single,
        ...createRspackPerformanceConfig(plan),
      })
      const main = target === 'electron-main'
      expect(
        await readdir(
          join(context, 'dist/electron', main ? 'main' : 'preload'),
        ),
      ).toEqual([main ? 'main.js' : 'bridge.js'])
      plan.output.cache = true
      expect(createRspackPerformanceConfig(plan)).toMatchObject({
        optimization: { minimize: true, splitChunks: false },
        cache: { type: 'persistent' },
      })
    },
  )

  it.each(['web', 'electron-renderer'] as const)(
    '%s keeps browser vendor splitting',
    async (target) => {
      const { optimization } = createRspackPerformanceConfig(
        await planFor(target),
      )
      expect(optimization?.splitChunks).toMatchObject({
        chunks: 'all',
        cacheGroups: { vendor: { name: 'vendors' } },
      })
    },
  )

  it.each([undefined, false, { port: 'auto' }, { port: 19842 }] as const)(
    'only reports entry URLs for an active development server with a known port (%j)',
    async (devServer) => {
      const interfaces = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
        lo: [
          {
            family: 'IPv4',
            address: '127.0.0.1',
            internal: true,
            cidr: '127.0.0.1/8',
            netmask: '255.0.0.0',
            mac: '00:00:00:00:00:00',
          },
        ],
      })
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      const clear = vi.spyOn(console, 'clear').mockImplementation(() => {})
      await writeFile(join(context, 'index.js'), 'console.log(42)')
      await runRspackBuild({
        context,
        mode: 'development',
        entry: './index.js',
        target: devServer ? 'web' : 'electron-main',
        devServer,
        plugins: [new StatsPlugin()],
      })
      const output = log.mock.calls.flat().join('\n')
      expect(output).toContain('success')
      if (devServer && devServer.port === 19842) {
        expect(output).toContain('http://localhost:19842/')
      } else {
        expect(output).not.toContain('entry address')
        expect(clear).not.toHaveBeenCalled()
        expect(interfaces).not.toHaveBeenCalled()
      }
    },
  )
})
