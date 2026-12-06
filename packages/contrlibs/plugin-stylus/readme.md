# @ikaros-cli/plugin-stylus

在 ikaros 的 Rspack 构建中编译 `.styl` 和 `.stylus` 文件。插件自带 `stylus-loader` 和 `stylus`。

```sh
pnpm add -D @ikaros-cli/plugin-stylus
```

在应用所在的目录安装后，ikaros 会自动启用插件。需要设置 loader 选项时，可以在 `ikaros.config.mjs` 中显式注册。

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import { stylus } from '@ikaros-cli/plugin-stylus'

export default defineConfig({
  plugins: [stylus({ stylusOptions: { compress: true } })],
})
```

已有的 `bundle.rspack.css.stylus` 配置继续生效。显式传给 `stylus()` 的同名 loader 选项优先。
