# @ikaros-cli/plugin-sass

在 ikaros 的 Rspack 构建中编译 `.scss` 和 `.sass` 文件。插件自带 `sass-loader` 和 `sass-embedded`。

```sh
pnpm add -D @ikaros-cli/plugin-sass
```

在应用所在的目录安装后，ikaros 会自动启用插件。需要设置 loader 选项时，可以在 `ikaros.config.mjs` 中显式注册。

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import { sass } from '@ikaros-cli/plugin-sass'

export default defineConfig({
  plugins: [sass({ api: 'modern-compiler' })],
})
```

已有的 `bundle.rspack.css.sass` 配置继续生效。显式传给 `sass()` 的同名 loader 选项优先。
