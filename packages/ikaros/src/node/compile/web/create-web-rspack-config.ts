import { join } from 'node:path'

import type { Configuration } from '@rspack/core'
import { castArray } from 'es-toolkit/compat'

import {
  CreateLoader,
  createMpaEntry,
} from '../../bundler/rspack/loader-plugin-helper'
import {
  createRspackDevServerConfig,
  createRspackOutputConfig,
  createRspackResolveConfig,
  createRspackTarget,
  createRspackWatchOptions,
} from './rspack-config-sections'
import type { BuildPlan } from '../../build-plan'

export function createWebRspackConfig(plan: BuildPlan): Configuration {
  const resolveContext = (...paths: string[]) => join(plan.context, ...paths)
  const { mode, context } = plan
  const env = plan.command === 'server' ? 'development' : 'production'
  const rspackConfig = plan.adapterOptions.rspack
  const renderer =
    plan.bundler === 'rspack' && plan.target === 'electron-renderer'
      ? plan.electron?.renderer
      : undefined

  const loaderHelper = new CreateLoader({
    env,
    mode,
    context,
  })

  const entry = createMpaEntry(plan.entries, plan.dev.pages)

  const rules = loaderHelper.createDefaultRules({
    rspackExperiments: rspackConfig?.experiments,
    swc: rspackConfig?.swc as Record<string, unknown> | undefined,
    css: {
      ...rspackConfig?.css,
      lightningcss: {
        targets: plan.source.browserslist,
        ...rspackConfig?.css?.lightningcss,
      },
    },
    extraLoaders: [
      ...(rspackConfig?.loaders ?? []),
      ...castArray(renderer?.loaders ?? []),
    ],
  })

  return {
    mode: env,
    context,
    entry,
    target: createRspackTarget(plan),
    resolve: createRspackResolveConfig(plan, resolveContext),
    output: createRspackOutputConfig(plan, resolveContext),
    stats: 'none',
    watchOptions: createRspackWatchOptions(),
    module: { rules },
    plugins: [...castArray(renderer?.plugins ?? [])],
    devServer: createRspackDevServerConfig(plan, resolveContext),
  } satisfies Configuration
}
