import { createRequire } from 'node:module'
import {
  installRspackStylePreprocessor,
  type IkarosPlugin,
} from '@ikaros-cli/ikaros/plugin'

const require = createRequire(import.meta.url)
const loader = require.resolve('less-loader')
const implementation = require.resolve('less')

export const less = (options: Record<string, unknown> = {}): IkarosPlugin => ({
  name: '@ikaros-cli/plugin-less',
  setup(api) {
    installRspackStylePreprocessor(api, {
      preprocessor: 'less',
      loader,
      options: (_extension, config) => ({
        implementation,
        ...config,
        ...options,
      }),
    })
  },
})

export default less
