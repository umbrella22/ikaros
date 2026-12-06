import { createRequire } from 'node:module'
import {
  installRspackStylePreprocessor,
  type IkarosPlugin,
} from '@ikaros-cli/ikaros/plugin'

const require = createRequire(import.meta.url)
const loader = require.resolve('stylus-loader')
const implementation = require.resolve('stylus')

export const stylus = (
  options: Record<string, unknown> = {},
): IkarosPlugin => ({
  name: '@ikaros-cli/plugin-stylus',
  setup(api) {
    installRspackStylePreprocessor(api, {
      preprocessor: 'stylus',
      loader,
      options: (_extension, config) => ({
        implementation,
        ...config,
        ...options,
      }),
    })
  },
})

export default stylus
