import type { Configuration } from '@rspack/core'
import { rspack } from '@rspack/core'

import type { BuildPlan } from '../../build-plan'

function createRspackOptimization(
  plan: BuildPlan,
): Configuration['optimization'] {
  if (plan.command === 'server') {
    return {
      minimize: false,
      removeEmptyChunks: false,
      splitChunks: false,
    }
  }

  // Each main/preload compiler emits a fixed entry filename. A separate
  // initial vendor chunk would try to write to that same file.
  if (plan.target === 'electron-main' || plan.target === 'electron-preload') {
    return {
      minimize: true,
      minimizer: [new rspack.SwcJsMinimizerRspackPlugin()],
      splitChunks: false,
    }
  }

  return {
    minimize: true,
    minimizer: [
      new rspack.LightningCssMinimizerRspackPlugin({
        minimizerOptions: {
          targets: plan.source.browserslist,
        },
      }),
      new rspack.SwcJsMinimizerRspackPlugin(),
    ],
    splitChunks: {
      chunks: 'all',
      minSize: 30000,
      minChunks: 1,
      maxAsyncRequests: 5,
      maxInitialRequests: 3,
      cacheGroups: {
        vendor: {
          test: /[\\/]node_modules[\\/]/,
          name: 'vendors',
          priority: 10,
          chunks: 'all',
        },
        common: {
          name: 'common',
          minChunks: 2,
          priority: 5,
          reuseExistingChunk: true,
        },
      },
    },
  }
}

export function createRspackPerformanceConfig(
  plan: BuildPlan,
): Pick<Configuration, 'optimization'> & Partial<Pick<Configuration, 'cache'>> {
  const usePersistentCache = plan.command === 'build' && plan.output.cache

  return {
    optimization: createRspackOptimization(plan),
    ...(usePersistentCache
      ? {
          cache: {
            type: 'persistent',
          },
        }
      : {}),
  }
}
