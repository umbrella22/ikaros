import { describe, expect, it } from 'vitest'

import { RspackAdapter } from '../../src/node/bundler/rspack'
import type { BuildPlan } from '../../src/node/build-plan'

const createPlan = (entryImport: string | string[]): BuildPlan => ({
  id: 'web',
  command: 'build',
  platform: 'web',
  target: 'web',
  bundler: 'rspack',
  context: '/test/project',
  env: {},
  entries: {
    index: {
      html: '/test/project/index.html',
      import: entryImport,
    },
  },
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

describe('RspackAdapter BuildPlan entries', () => {
  it('应保留 BuildPlan 多入口数组', () => {
    const config = new RspackAdapter().createConfig(
      createPlan(['/test/project/src/a.ts', '/test/project/src/b.ts']),
    )

    expect(config).toMatchObject({
      entry: {
        index: { import: ['/test/project/src/a.ts', '/test/project/src/b.ts'] },
      },
    })
  })
})
