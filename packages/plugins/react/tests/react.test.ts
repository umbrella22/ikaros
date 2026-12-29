import { describe, expect, it, vi } from 'vitest'

import { react } from '../src'

async function register() {
  const api = {
    modifyBuildPlan: vi.fn(),
    modifyRspackConfig: vi.fn(),
    modifyRspackPlugins: vi.fn(),
  }
  await react().setup(api as never)
  return {
    modifyPlan: api.modifyBuildPlan.mock.calls[0][0],
    configHooks: api.modifyRspackConfig.mock.calls,
    modifyPlugins: api.modifyRspackPlugins.mock.calls[0][0],
  }
}

const web = {
  target: 'web',
  bundler: 'rspack',
  command: 'server',
  source: { define: {} },
  adapterOptions: {},
}

describe('react', () => {
  it('为 Rspack 渲染目标配置 JSX、框架常量及 Fast Refresh', async () => {
    const { modifyPlan, modifyPlugins } = await register()
    const plan = modifyPlan(web)
    expect(plan.adapterOptions.rspack.swc.jsc.transform.react).toEqual({
      runtime: 'automatic',
      development: true,
      refresh: true,
    })
    expect(plan.source.define.REACT_APP_ENABLE_DEVTOOLS).toBe(false)

    const plugins = { append: vi.fn() }
    modifyPlugins(plugins, { plan })
    expect(plugins.append).toHaveBeenCalledWith(
      'react-refresh',
      expect.anything(),
    )
  })

  it.each(['web', 'electron-renderer'])(
    '保留 %s 应用的 noParse 设置，允许 Rspack 解析 React 18 生产包的 require',
    async (target) => {
      const { modifyPlan, configHooks } = await register()
      const plan = modifyPlan({ ...web, target, command: 'build' })
      const existing = /vendor/
      let config = { module: { noParse: existing } }
      for (const [modify] of configHooks) {
        config = (await modify(config, { plan })) ?? config
      }
      expect(config.module.noParse).toBe(existing)
    },
  )

  it('用户的 define 和 SWC 配置优先，生产构建关闭 refresh', async () => {
    const { modifyPlan, modifyPlugins } = await register()
    const plan = modifyPlan({
      ...web,
      command: 'build',
      source: { define: { REACT_APP_ENABLE_DEVTOOLS: true } },
      adapterOptions: {
        rspack: {
          swc: { jsc: { transform: { react: { runtime: 'classic' } } } },
        },
      },
    })
    expect(plan.source.define.REACT_APP_ENABLE_DEVTOOLS).toBe(true)
    expect(plan.adapterOptions.rspack.swc.jsc.transform.react).toEqual({
      runtime: 'classic',
      development: false,
      refresh: false,
    })
    const plugins = { append: vi.fn() }
    modifyPlugins(plugins, { plan })
    expect(plugins.append).not.toHaveBeenCalled()
  })

  it.each([
    { ...web, target: 'electron-main' },
    { ...web, target: 'electron-preload' },
    { ...web, bundler: 'vite' },
  ])('跳过 $bundler / $target 计划', async (plan) => {
    const { modifyPlan, modifyPlugins } = await register()
    expect(modifyPlan(plan)).toBeUndefined()
    const plugins = { append: vi.fn() }
    modifyPlugins(plugins, { plan })
    expect(plugins.append).not.toHaveBeenCalled()
  })
})
