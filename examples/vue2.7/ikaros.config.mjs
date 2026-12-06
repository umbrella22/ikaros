import { defineConfig } from '@ikaros-cli/ikaros'
import { VueLoaderPlugin } from 'vue-loader'

// Vue Loader 15 needs these flags to route SFC styles through native CSS.
const nativeCss = {
  name: 'vue2-native-css',
  setup(api) {
    api.modifyRspackConfig((config) => ({
      ...config,
      experiments: { ...config.experiments, css: true },
    }))
  },
}

export default defineConfig({
  plugins: [nativeCss],
  bundle: {
    rspack: {
      loaders: [
        {
          test: /\.vue$/,
          loader: 'vue-loader',
          options: {
            experimentalInlineMatchResource: true,
            compilerOptions: {
              preserveWhitespace: false,
            },
          },
        },
      ],
      plugins: [new VueLoaderPlugin()],
    },
  },
})
