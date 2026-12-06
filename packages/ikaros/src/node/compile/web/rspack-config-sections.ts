import type { Configuration } from '@rspack/core'
import { escapeRegExp, isString } from 'es-toolkit'
import { join, posix } from 'node:path'

import type { BuildPlan } from '../../build-plan'
import {
  ASSET_PATHS,
  DEFAULT_HTML_TEMPLATE,
  DEFAULT_OUT_DIR,
  DEFAULT_PUBLIC_DIR,
  ELECTRON_DEFAULT_OUTPUT,
  ELECTRON_RENDERER_SUBDIR,
  extensions,
  resolveCLI,
} from '../../shared/constants'

function getOutDirPath(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): string {
  const { electron } = plan
  const outDirName = plan.output.dir

  if (plan.target === 'electron-renderer') {
    return electron?.build?.outDir
      ? join(resolveContext(electron.build.outDir), ELECTRON_RENDERER_SUBDIR)
      : resolveContext(ELECTRON_DEFAULT_OUTPUT)
  }

  if (isString(outDirName)) {
    return resolveContext(outDirName)
  }

  return resolveContext(DEFAULT_OUT_DIR)
}

function formatAssetsPath(assetsDir: string, path: string): string {
  return [assetsDir, path].filter(Boolean).join('/').replace(/\/+/g, '/')
}

function formatUrlPath(...parts: string[]): string {
  const joined = posix.join(...parts)
  return joined.startsWith('/') ? joined : `/${joined}`
}

export function createRspackTarget(plan: BuildPlan): Configuration['target'] {
  return plan.target === 'electron-renderer'
    ? 'electron-renderer'
    : ['web', 'es2015', `browserslist:${plan.source.browserslist}`]
}

export function createRspackResolveConfig(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): Configuration['resolve'] {
  return {
    alias: plan.source.alias,
    extensions: plan.source.extensions || extensions,
    modules: [
      'node_modules',
      resolveContext('node_modules'),
      resolveCLI('node_modules'),
    ],
  }
}

export function createRspackOutputConfig(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): Configuration['output'] {
  const isDev = plan.command === 'server'
  const assetsDir = plan.output.assetsDir

  return {
    clean: !isDev,
    path: getOutDirPath(plan, resolveContext),
    publicPath:
      plan.target === 'electron-renderer' && !isDev ? './' : plan.output.base,
    filename: isDev ? '[name].js' : formatAssetsPath(assetsDir, ASSET_PATHS.js),
    chunkFilename: isDev
      ? '[name].chunk.js'
      : formatAssetsPath(assetsDir, ASSET_PATHS.jsChunk),
    cssFilename: isDev
      ? '[name].css'
      : formatAssetsPath(assetsDir, ASSET_PATHS.css),
    cssChunkFilename: isDev
      ? '[name].chunk.css'
      : formatAssetsPath(assetsDir, ASSET_PATHS.cssChunk),
    chunkLoadingGlobal: `${plan.contextPkg?.name || 'ikaros'}_chunk`,
    pathinfo: false,
  }
}

export function createRspackDevServerConfig(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): Configuration['devServer'] {
  const { base } = plan.output
  const { port, https, proxy } = plan.dev

  return {
    hot: true,
    port,
    server: (() => {
      if (!https) {
        return 'http'
      }

      if (https === true) {
        return 'https'
      }

      return {
        type: 'https',
        options: https,
      }
    })(),
    allowedHosts: 'all',
    proxy: proxy as Exclude<
      Configuration['devServer'],
      false | undefined
    >['proxy'],
    historyApiFallback: {
      rewrites: [
        {
          from: /\.(js|css|json|png|jpe?g|gif|svg|ico|woff2?|eot|ttf|otf|mp4|webm|ogg|mp3|wav|flac|aac|map)(\?.*)?$/,
          to: (context: { parsedUrl: { pathname: string | null } }) =>
            context.parsedUrl.pathname ?? '',
        },
        {
          from: new RegExp(`^${escapeRegExp(base)}`),
          to: formatUrlPath(base, DEFAULT_HTML_TEMPLATE),
        },
      ],
    },
    headers: {
      'Access-Control-Allow-Origin': '*',
    },
    static: {
      directory: resolveContext(DEFAULT_PUBLIC_DIR),
      publicPath: base,
    },
    client: {
      logging: 'none',
      overlay: {
        errors: true,
        warnings: false,
        runtimeErrors: false,
      },
      webSocketURL: `auto://0.0.0.0:${port}/ws`,
    },
  }
}

export function createRspackWatchOptions(): Configuration['watchOptions'] {
  return {
    aggregateTimeout: 500,
    ignored: /node_modules/,
  }
}
