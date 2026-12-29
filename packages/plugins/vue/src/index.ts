import { createRequire } from 'node:module'

import { VizePlugin } from '@vizejs/rspack-plugin'

import type { BuildPlan, IkarosPlugin } from '@ikaros-cli/ikaros/plugin'

const require = createRequire(import.meta.url)
const VIZE_LOADER = '@vizejs/rspack-plugin/loader'
const VIZE_LOADER_ALIASES = Object.fromEntries(
  [
    VIZE_LOADER,
    '@vizejs/rspack-plugin/jsx-loader',
    '@vizejs/rspack-plugin/style-loader',
    '@vizejs/rspack-plugin/scope-loader',
  ].map((loader) => [loader, require.resolve(loader)]),
)
const VIZE_LOADER_PATH = VIZE_LOADER_ALIASES[VIZE_LOADER]

function isRspackRenderer(plan?: BuildPlan): boolean {
  return (
    plan?.bundler === 'rspack' &&
    (plan.target === 'web' || plan.target === 'electron-renderer')
  )
}

const hasVizeLoader = (loaders: unknown[]): boolean =>
  loaders.some(
    (loader) =>
      loader &&
      typeof loader === 'object' &&
      'loader' in loader &&
      (loader.loader === VIZE_LOADER || loader.loader === VIZE_LOADER_PATH),
  )

/**
 * Opt-in Vue SFC support for the Rspack adapter, powered by Vize. The loader
 * is only appended when the project has not already supplied its own rule.
 */
export const vue = (): IkarosPlugin => ({
  name: 'plugin-vue',
  setup(api) {
    api.modifyRspackRules((rules, { plan }) => {
      if (!isRspackRenderer(plan) || hasVizeLoader(rules.values())) return

      rules.append('vue:sfc', { test: /\.vue$/, loader: VIZE_LOADER_PATH })
    })

    api.modifyRspackPlugins((plugins, { plan }) => {
      if (isRspackRenderer(plan)) {
        plugins.append('vue:vize', new VizePlugin())
      }
    })

    api.modifyRspackConfig((config, { plan }) => {
      if (!isRspackRenderer(plan)) return
      const noParse = config.module?.noParse
      const vueRuntime = /^(vue|vue-router|vuex|vuex-router-sync)$/
      const existingAliases = config.resolveLoader?.alias

      return {
        ...config,
        module: {
          ...config.module,
          noParse:
            noParse === undefined ? vueRuntime : [noParse, vueRuntime].flat(),
        },
        resolveLoader: {
          ...config.resolveLoader,
          alias: {
            ...VIZE_LOADER_ALIASES,
            ...(existingAliases && typeof existingAliases === 'object'
              ? existingAliases
              : {}),
          },
        },
      }
    })
  },
})
