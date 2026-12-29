import { isAbsolute, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { LightningcssLoaderOptions } from '@rspack/core'
import { moduleResolve } from 'import-meta-resolve'
import { tagRspackItem } from './semantic-registry'

const missingStyleLoader = fileURLToPath(
  import.meta.resolve('#style-loader/missing-style'),
)
const preprocessors = [
  { name: 'less', extensions: ['less'], packages: ['less'] },
  {
    name: 'sass',
    extensions: ['sass', 'scss'],
    packages: ['sass-embedded', 'sass'],
  },
  { name: 'stylus', extensions: ['stylus', 'styl'], packages: ['stylus'] },
] as const

export interface CssLoaderOptions {
  lightningcss?: LightningcssLoaderOptions
  sourceMap?: boolean
  less?: Record<string, unknown>
  sass?: Record<string, unknown>
  stylus?: Record<string, unknown>
}

interface StyleLoader {
  loader: string
  options: Record<string, unknown>
}

// Resolve from the application without importing a compiler during inspect.
// sass-loader uses import(), and Dart Sass's require entry lacks named exports.
function resolveCompiler(
  parent: URL,
  candidates: readonly string[],
  configPath?: string,
) {
  for (const candidate of candidates) {
    const specifier = isAbsolute(candidate)
      ? pathToFileURL(candidate).href
      : candidate
    try {
      return fileURLToPath(moduleResolve(specifier, parent))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND')
        continue
      if (!configPath) throw error
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(
        `无法解析 ${configPath} "${candidate}"。原始错误: ${message}`,
        { cause: error },
      )
    }
  }
}

function sassOptionsFor(extension: string, options: unknown) {
  // Vue SFCs keep the .vue resource path, so the loader can't infer the syntax.
  const syntax = extension === 'sass' ? 'indented' : 'scss'
  if (typeof options === 'function') {
    return (context: unknown) => ({ syntax, ...options(context) })
  }
  return { syntax, ...(options && typeof options === 'object' ? options : {}) }
}

export function buildCssLoaders(
  context: string,
  isDev: boolean,
  css: CssLoaderOptions = {},
) {
  const parent = pathToFileURL(join(context, 'package.json'))
  const lightning: StyleLoader = {
    loader: 'builtin:lightningcss-loader',
    options: { ...css.lightningcss },
  }

  function styleRule(extension: string, loader?: StyleLoader) {
    return tagRspackItem(`style:${extension}`, {
      test: new RegExp(`\\.${extension}$`),
      use: loader ? [lightning, loader] : [lightning],
      type: 'css/auto',
    })
  }

  const rules = preprocessors.flatMap(({ name, extensions, packages }) => {
    const options = css[name]
    const explicit = options?.implementation
    const configPath = `bundle.rspack.css.${name}.implementation`
    const implementation =
      typeof explicit === 'string'
        ? resolveCompiler(parent, [explicit], configPath)
        : (explicit ?? resolveCompiler(parent, packages))

    if (implementation == null) {
      return extensions.map((extension) => {
        const message =
          typeof explicit === 'string'
            ? `Rspack .${extension} 无法解析 ${explicit}，请检查 ${configPath} 和应用依赖。`
            : `Rspack .${extension} 需要 ${packages.join(' 或 ')}。请在应用目录运行 pnpm add -D ${packages[0]} 后重试。`
        return styleRule(extension, {
          loader: missingStyleLoader,
          options: { message },
        })
      })
    }

    const loader = fileURLToPath(import.meta.resolve(`#style-loader/${name}`))
    return extensions.map((extension) => {
      const loaderOptions: StyleLoader['options'] = {
        sourceMap: css.sourceMap ?? isDev,
        ...options,
        implementation,
      }
      if (name === 'sass') {
        loaderOptions.sassOptions = sassOptionsFor(
          extension,
          options?.sassOptions,
        )
      }
      return styleRule(extension, { loader, options: loaderOptions })
    })
  })

  return [...rules, styleRule('css')]
}
