import type { Configuration } from '@rspack/core'
import { escapeRegExp, isString } from 'es-toolkit'
import { join, posix, resolve } from 'node:path'

import {
  federationPublicPath,
  isFederationEnabled,
} from '../../federation/build-plan'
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

export function rspackTsConfig(plan: BuildPlan) {
  return plan.source.tsconfig
    ? { tsConfig: resolve(plan.context, plan.source.tsconfig) }
    : {}
}

export function createRspackResolveConfig(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): Configuration['resolve'] {
  return {
    alias: plan.source.alias,
    ...rspackTsConfig(plan),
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
  const federationName = isFederationEnabled(plan)
    ? plan.federation?.name
    : undefined
  const defaultPublicPath =
    plan.target === 'electron-renderer' && !isDev ? './' : plan.output.base

  return {
    clean: !isDev,
    path: getOutDirPath(plan, resolveContext),
    publicPath: federationPublicPath(plan, defaultPublicPath),
    ...(federationName ? { uniqueName: federationName } : {}),
    // A context-isolated renderer has browser globals even with an Electron target.
    ...(plan.target === 'electron-renderer'
      ? { globalObject: 'globalThis' }
      : {}),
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
    chunkLoadingGlobal: `${federationName ?? (plan.contextPkg?.name || 'ikaros')}_chunk`,
    pathinfo: false,
  }
}

export function createRspackDevServerConfig(
  plan: BuildPlan,
  resolveContext: (...paths: string[]) => string,
): Configuration['devServer'] {
  const { base } = plan.output
  const { port, host, https, proxy, static: assets } = plan.dev

  return {
    hot: true,
    port,
    ...(host !== undefined ? { host } : {}),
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
      directory: assets?.directory
        ? resolve(plan.context, assets.directory)
        : resolveContext(DEFAULT_PUBLIC_DIR),
      publicPath: assets?.publicPath ?? base,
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
