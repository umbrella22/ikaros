# @ikaros-cli/plugin-less

在 ikaros 的 Rspack 构建中编译 `.less` 文件。插件自带 `less-loader` 和 `less`。

```sh
pnpm add -D @ikaros-cli/plugin-less
```

在应用所在的目录安装后，ikaros 会自动启用插件。需要设置 loader 选项时，可以在 `ikaros.config.mjs` 中显式注册。

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import { less } from '@ikaros-cli/plugin-less'

export default defineConfig({
  plugins: [less({ lessOptions: { math: 'always' } })],
})
```

已有的 `bundle.rspack.css.less` 配置继续生效。显式传给 `less()` 的同名 loader 选项优先。
