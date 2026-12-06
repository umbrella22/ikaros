import { createRequire } from 'node:module'
import type { LightningcssLoaderOptions } from '@rspack/core'
import type { IkarosPluginAPI } from '../../core/plugin-api'
import { tagRspackItem } from './semantic-registry'

const missingStyleLoader = createRequire(import.meta.url).resolve(
  '#missing-style-loader',
)

export const STYLE_EXTENSIONS = {
  less: ['less'],
  sass: ['sass', 'scss'],
  stylus: ['stylus', 'styl'],
} as const

export interface CssLoaderOptions {
  lightningcss?: LightningcssLoaderOptions
  sourceMap?: boolean
  less?: Record<string, unknown>
  sass?: Record<string, unknown>
  stylus?: Record<string, unknown>
}

export function buildCssLoaders(options?: CssLoaderOptions) {
  const lightningcssLoader: {
    loader: string
    options: Record<string, unknown>
  } = {
    loader: 'builtin:lightningcss-loader',
    options: { ...options?.lightningcss },
  }

  const extensions = Object.entries(STYLE_EXTENSIONS).flatMap(
    ([preprocessor, extensions]) =>
      extensions.map((extension) => {
        const plugin = `@ikaros-cli/plugin-${preprocessor}`
        return {
          extension,
          use: [
            lightningcssLoader,
            {
              loader: missingStyleLoader,
              options: {
                message:
                  `Rspack .${extension} 样式需要 ${plugin}。` +
                  `请运行 pnpm add -D ${plugin} 后重试。`,
              },
            },
          ],
        }
      }),
  )

  return [...extensions, { extension: 'css', use: [lightningcssLoader] }].map(
    ({ extension, use }) =>
      tagRspackItem(`style:${extension}`, {
        test: new RegExp(`\\.${extension}$`),
        use,
        type: 'css/auto',
      }),
  )
}

export function installRspackStylePreprocessor(
  api: IkarosPluginAPI,
  registration: {
    preprocessor: keyof typeof STYLE_EXTENSIONS
    loader: string
    options: (
      extension: string,
      options: Record<string, unknown>,
    ) => Record<string, unknown>
  },
): void {
  const { preprocessor, loader, options } = registration

  api.modifyRspackRules((rules, { plan }) => {
    if (!plan) return

    const css = plan.adapterOptions.rspack?.css
    for (const extension of STYLE_EXTENSIONS[preprocessor]) {
      const id = `style:${extension}`
      const rule = rules.get(id)
      if (!rule?.use || !Array.isArray(rule.use)) continue

      const use = rule.use
      const fallback = use.findIndex(
        (item) =>
          item &&
          typeof item === 'object' &&
          item.loader === missingStyleLoader,
      )
      if (fallback < 0) continue

      const nextUse = [...use]
      nextUse[fallback] = {
        loader,
        options: options(extension, {
          sourceMap: css?.sourceMap ?? plan.command === 'server',
          ...css?.[preprocessor],
        }),
      }
      rules.set(id, { ...rule, use: nextUse })
    }
  })
}
