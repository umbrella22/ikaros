import { describe, expect, it } from 'vitest'

import {
  applyAdapterCapabilities,
  assertBuildPlansFromPlatform,
  BuildPlanShapeError,
} from '../../src/node/build-plan'
import type { BuildPlan } from '../../src/node/build-plan'

const createPlan = (bundler: BuildPlan['bundler']): BuildPlan => ({
  id: 'web',
  command: 'build',
  platform: 'web',
  target: 'web',
  bundler,
  context: '/test/project',
  env: {},
  entries: {},
  source: {
    define: {},
    alias: {},
    extensions: ['.ts'],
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
    gzip: true,
    sourceMap: false,
    report: true,
    cache: true,
    checkCycles: true,
  },
  adapterOptions: {},
  app: { target: 'pc' },
  log: { level: 'normal' },
  capabilities: [],
  provenance: [],
  diagnostics: [],
})

describe('applyAdapterCapabilities', () => {
  it('Vite 应报告 output.cache 未支持，其余标准输出能力可用', () => {
    const [plan] = applyAdapterCapabilities([createPlan('vite')])

    expect(plan.capabilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'output.cache',
          status: 'unsupported',
        }),
        expect.objectContaining({ id: 'output.gzip', status: 'supported' }),
        expect.objectContaining({ id: 'output.report', status: 'supported' }),
        expect.objectContaining({
          id: 'output.checkCycles',
          status: 'supported',
        }),
      ]),
    )
    expect(plan.diagnostics).toEqual([
      expect.objectContaining({
        level: 'warning',
        source: 'adapter-capabilities',
        message: expect.stringContaining('output.cache'),
      }),
    ])
  })

  it('Rspack 不应为同一组输出选项生成能力告警', () => {
    const [plan] = applyAdapterCapabilities([createPlan('rspack')])

    expect(plan.capabilities.every((item) => item.status === 'supported')).toBe(
      true,
    )
    expect(plan.diagnostics).toEqual([])
  })

  it('仅在最终开发服务计划配置 dev.static 时检查对应适配器能力', () => {
    const plan = createPlan('vite')
    plan.output.cache = false
    plan.dev.static = { directory: 'files' }
    expect(applyAdapterCapabilities([plan])[0].diagnostics).toEqual([])
    const [vite] = applyAdapterCapabilities([{ ...plan, command: 'server' }])
    expect(vite.diagnostics).toMatchObject([
      {
        level: 'warning',
        message: expect.stringMatching(/dev\.static.*publicDir/),
      },
    ])
    const [rspack] = applyAdapterCapabilities([{ ...vite, bundler: 'rspack' }])
    expect(rspack.diagnostics).toEqual([])
    expect(rspack.capabilities).toContainEqual(
      expect.objectContaining({ id: 'dev.static', status: 'supported' }),
    )
  })
})

describe('BuildPlan CLI boundary', () => {
  it('rejects malformed platform output with a typed error', () => {
    expect(() => assertBuildPlansFromPlatform([null])).toThrowError(
      expect.objectContaining({
        name: 'BuildPlanShapeError',
        code: 'BUILD_PLAN_INVALID',
        entry: 'platform.createPlans',
      }),
    )
  })

  it('rejects plans missing app or log instead of guessing defaults', () => {
    const plan = { ...createPlan('rspack'), app: undefined, log: undefined }
    expect(() => assertBuildPlansFromPlatform([plan])).toThrow(
      /app\.target.*log\.level/,
    )
  })

  it('accepts the plan shape produced by the platform adapters', () => {
    expect(() =>
      assertBuildPlansFromPlatform([createPlan('rspack')]),
    ).not.toThrow()
    expect(BuildPlanShapeError).toBeTypeOf('function')
  })
})
