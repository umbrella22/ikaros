import { createRequire } from 'node:module'
import {
  installRspackStylePreprocessor,
  type IkarosPlugin,
} from '@ikaros-cli/ikaros/plugin'

const require = createRequire(import.meta.url)
const loader = require.resolve('sass-loader')
const implementation = require.resolve('sass-embedded')

export const sass = (options: Record<string, unknown> = {}): IkarosPlugin => ({
  name: '@ikaros-cli/plugin-sass',
  setup(api) {
    installRspackStylePreprocessor(api, {
      preprocessor: 'sass',
      loader,
      options(extension, config) {
        const merged: Record<string, unknown> = {
          implementation,
          ...config,
          ...options,
        }
        // Vue SFC requests keep the .vue resource path, so sass-loader cannot
        // infer indented syntax from the extension of the underlying file.
        const syntax = extension === 'sass' ? 'indented' : 'scss'
        const sassOptions = merged.sassOptions
        if (typeof sassOptions === 'function') {
          return {
            ...merged,
            sassOptions: (context: unknown) => ({
              syntax,
              ...sassOptions(context),
            }),
          }
        }
        return {
          ...merged,
          sassOptions: {
            syntax,
            ...(sassOptions && typeof sassOptions === 'object'
              ? sassOptions
              : {}),
          },
        }
      },
    })
  },
})

export default sass
