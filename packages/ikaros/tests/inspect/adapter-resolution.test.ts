import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { inspectConfig } from '../../src/node/inspect/inspect-config'

it.each([
  ['web', '@ikaros-cli/ikaros-bundler-vite'],
  ['desktopClient', '@ikaros-cli/ikaros-platform-desktop-client'],
] as const)(
  'preserves blocked adapter exports during %s inspect',
  async (platform, pkg) => {
    const context = await mkdtemp(join(tmpdir(), 'ikaros-adapter-'))
    try {
      const dir = join(context, 'node_modules', pkg)
      await mkdir(dir, { recursive: true })
      await writeFile(
        join(context, 'package.json'),
        '{"name":"fixture","version":"1.0.0"}',
      )
      await writeFile(
        join(dir, 'package.json'),
        JSON.stringify({ name: pkg, exports: { './other': './other.js' } }),
      )
      const configFile = join(context, 'ikaros.config.mjs')
      await writeFile(
        configFile,
        platform === 'web'
          ? "export default {bundle:{adapter:'vite'}}"
          : 'export default {}',
      )
      await expect(
        inspectConfig({ context, configFile, options: { platform } }),
      ).rejects.toMatchObject({
        message: expect.stringContaining(pkg),
        cause: expect.objectContaining({
          code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
        }),
      })
    } finally {
      await rm(context, { recursive: true, force: true })
    }
  },
)
