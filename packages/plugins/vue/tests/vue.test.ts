import { describe, expect, it, vi } from 'vitest'

import { vue } from '../src'

async function register() {
  const api = {
    modifyRspackRules: vi.fn(),
    modifyRspackConfig: vi.fn(),
    modifyRspackPlugins: vi.fn(),
  }
  await vue().setup(api as never)
  return {
    modifyRules: api.modifyRspackRules.mock.calls[0][0],
    modifyConfig: api.modifyRspackConfig.mock.calls[0][0],
    modifyPlugins: api.modifyRspackPlugins.mock.calls[0][0],
  }
}

const renderer = { bundler: 'rspack', target: 'electron-renderer' }

describe('vue', () => {
  it('在渲染目标注册 SFC 规则、Vize 插件和 loader 别名', async () => {
    const { modifyRules, modifyConfig, modifyPlugins } = await register()
    const rules = { values: () => [], append: vi.fn() }
    modifyRules(rules, { plan: renderer })
    expect(rules.append).toHaveBeenCalledWith(
      'vue:sfc',
      expect.objectContaining({
        loader: expect.stringContaining('@vizejs/rspack-plugin'),
      }),
    )

    const plugins = { append: vi.fn() }
    modifyPlugins(plugins, { plan: renderer })
    expect(plugins.append).toHaveBeenCalledWith('vue:vize', expect.anything())

    const existing = /react/
    const config = modifyConfig(
      {
        module: { noParse: [existing] },
        resolveLoader: { alias: { 'custom-loader': '/custom-loader.mjs' } },
      },
      { plan: renderer },
    )
    expect(config.module.noParse[0]).toBe(existing)
    expect(config.module.noParse[1].test('vue-router')).toBe(true)
    expect(config.resolveLoader.alias).toMatchObject({
      '@vizejs/rspack-plugin/loader': expect.stringContaining(
        '@vizejs/rspack-plugin',
      ),
      '@vizejs/rspack-plugin/jsx-loader': expect.stringContaining(
        '@vizejs/rspack-plugin',
      ),
      '@vizejs/rspack-plugin/style-loader': expect.stringContaining(
        '@vizejs/rspack-plugin',
      ),
      '@vizejs/rspack-plugin/scope-loader': expect.stringContaining(
        '@vizejs/rspack-plugin',
      ),
      'custom-loader': '/custom-loader.mjs',
    })
  })

  it('保留已有的 Vize loader rule', async () => {
    const { modifyRules } = await register()
    const rules = {
      values: () => [{ loader: '@vizejs/rspack-plugin/loader' }],
      append: vi.fn(),
    }
    modifyRules(rules, { plan: renderer })
    expect(rules.append).not.toHaveBeenCalled()
  })

  it.each([
    { ...renderer, target: 'electron-main' },
    { ...renderer, target: 'electron-preload' },
    { ...renderer, bundler: 'vite' },
  ])('跳过 $bundler / $target 计划', async (plan) => {
    const { modifyRules, modifyConfig, modifyPlugins } = await register()
    const rules = { values: () => [], append: vi.fn() }
    const plugins = { append: vi.fn() }
    modifyRules(rules, { plan })
    modifyPlugins(plugins, { plan })
    expect(rules.append).not.toHaveBeenCalled()
    expect(plugins.append).not.toHaveBeenCalled()
    expect(modifyConfig({}, { plan })).toBeUndefined()
  })
})
