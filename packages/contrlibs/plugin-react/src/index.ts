import { ReactRefreshRspackPlugin } from '@rspack/plugin-react-refresh'

import type { BuildPlan, IkarosPlugin } from '@ikaros-cli/ikaros/plugin'

export type ReactPluginOptions = {
  refresh?: boolean
}

type PlainRecord = Record<string, unknown>

function isRspackRenderer(plan?: BuildPlan): plan is BuildPlan {
  return (
    plan?.bundler === 'rspack' &&
    (plan.target === 'web' || plan.target === 'electron-renderer')
  )
}

function asPlainRecord(value: unknown): PlainRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as PlainRecord)
    : {}
}

function mergeReactSwc(params: {
  swc: unknown
  isDev: boolean
  refresh: boolean
}): PlainRecord {
  const current = asPlainRecord(params.swc)
  const jsc = asPlainRecord(current.jsc)
  const transform = asPlainRecord(jsc.transform)
  const react = asPlainRecord(transform.react)

  return {
    ...current,
    jsc: {
      ...jsc,
      transform: {
        ...transform,
        react: {
          runtime: 'automatic',
          development: params.isDev,
          refresh: params.isDev && params.refresh,
          ...react,
        },
      },
    },
  }
}

/**
 * Opt-in React defaults for the Rspack adapter. Existing bundle.rspack.swc
 * values win over these defaults, so projects retain direct SWC control.
 */
export const react = (options: ReactPluginOptions = {}): IkarosPlugin => ({
  name: 'plugin-react',
  setup(api) {
    const refresh = options.refresh ?? true

    api.modifyBuildPlan((plan) => {
      if (!isRspackRenderer(plan)) return

      const rspack = plan.adapterOptions.rspack ?? {
        plugins: [],
        loaders: [],
        experiments: {},
        moduleFederation: [],
        cdn: { modules: [] },
        css: {},
      }
      return {
        ...plan,
        source: {
          ...plan.source,
          define: { REACT_APP_ENABLE_DEVTOOLS: false, ...plan.source.define },
        },
        adapterOptions: {
          ...plan.adapterOptions,
          rspack: {
            ...rspack,
            swc: mergeReactSwc({
              swc: rspack.swc,
              isDev: plan.command === 'server',
              refresh,
            }),
          },
        },
      }
    })

    api.modifyRspackConfig((config, { plan }) => {
      if (!isRspackRenderer(plan)) return
      const noParse = config.module?.noParse
      const reactProduction = /(react|react-dom|react-is)\.production\.min\.js$/
      return {
        ...config,
        module: {
          ...config.module,
          noParse:
            noParse === undefined
              ? reactProduction
              : [noParse, reactProduction].flat(),
        },
      }
    })

    if (refresh) {
      api.modifyRspackPlugins((plugins, { plan }) => {
        if (isRspackRenderer(plan) && plan.command === 'server') {
          plugins.append('react-refresh', new ReactRefreshRspackPlugin())
        }
      })
    }
  },
})
