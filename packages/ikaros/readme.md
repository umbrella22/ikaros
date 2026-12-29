# @ikaros-cli/ikaros

ikaros v4 以 Rspack 为默认引擎，为 Web 和 Electron 的每个构建目标生成可检查的 `BuildPlan`。运行 `ikaros inspect` 可查看插件修改轨迹、各目标的能力诊断和最终配置。使用顶层 `federation` 可校验共享依赖契约、组装预构建的 Remote 并生成交付索引。

Vite 适配器和 Electron 桌面平台按需从应用加载。核心、适配器、平台和框架插件应使用相同主版本。

## 安装

```bash
pnpm add -D @ikaros-cli/ikaros@4
```

运行 CLI 需要 Node.js 24.0.0 或更高版本。

## 样式

普通 CSS 使用 Lightning CSS。Rspack 已包含预处理 loader，应用只需安装用到的编译器。v4 升级时移除旧样式插件依赖和注册代码，将传给插件的参数放到 `bundle.rspack.css` 对应字段中。

| 样式文件           | 在应用目录安装                                    | Rspack 选项                |
| ------------------ | ------------------------------------------------- | -------------------------- |
| `.sass`、`.scss`   | `pnpm add -D sass-embedded` 或 `pnpm add -D sass` | `bundle.rspack.css.sass`   |
| `.less`            | `pnpm add -D less`                                | `bundle.rspack.css.less`   |
| `.styl`、`.stylus` | `pnpm add -D stylus`                              | `bundle.rspack.css.stylus` |

Rspack 的 Sass loader 支持 `sass-embedded` 和 `sass`。已验证 1.70.0、1.107.1 和 2.2.0。两者同时安装时默认使用 `sass-embedded`。以下配置显式选择 `sass`，并为 Less 设置计算模式。

```js
export default {
  bundle: {
    rspack: {
      css: {
        sass: { implementation: 'sass', sassOptions: { quietDeps: true } },
        less: { lessOptions: { math: 'parens-division' } },
      },
    },
  },
}
```

没有安装编译器时仍可检查配置和构建普通 CSS。实际导入相应文件时，构建会提示缺少的编译器。Vite 项目也在应用中安装编译器，选项通过 `bundle.vite.config.css.preprocessorOptions` 传给 Vite。请按所用 Vite 版本的 peer 范围选择编译器，本仓库的 Vite 8 示例使用 `sass-embedded@1`。

## 可选依赖

| 功能                               | 安装指令                                     |
| ---------------------------------- | -------------------------------------------- |
| Rspack 的 `output.report` 构建分析 | `pnpm add -D @rsdoctor/rspack-plugin@^1.6.5` |
| `output.gzip` 压缩                 | `pnpm add -D compression-webpack-plugin`     |
| `federation` 模块联邦              | `pnpm add -D @module-federation/enhanced`    |

## 模块联邦

Remote 和 Host 的项目各自安装 `@module-federation/enhanced`，在 `ikaros.config.mjs` 的顶层 `federation` 中定义容器。旧字段 `bundle.rspack.moduleFederation` 已移除，配置校验会报错。升级时按下方示例重新定义容器。

```js
export default {
  federation: {
    name: 'catalog',
    exposes: { './Panel': './src/Panel.ts' },
    sharedContract: { file: './shared.json' },
  },
}
```

`ikaros build` 输出标准 `mf-manifest.json`、`mf-stats.json`、`remoteEntry.js` 及其 JS/CSS。Remote 默认从实际入口推导资源路径。指定 `output.base` 可固定部署地址。需要组装到任意 Host 子目录的 Remote 使用默认值。容器名在同一页面中应唯一。可以用 `role: 'host' | 'remote' | 'dual'` 明确角色，或由 `exposes` 和消费配置推导。需要生成 MF 类型时可显式设置 `dts: true`。

### 共享依赖与应用启动

`shared.json` 由参与协作的仓库决定，也可以由 npm 包公开导出 `./ikaros-shared.json`，并在 `sharedContract` 中直接填写包名。自定义导出使用 `{ package, subpath }`。

```json
{
  "schemaVersion": 1,
  "contractName": "ui-contract",
  "contractVersion": "1.0.0",
  "shared": { "vue": { "singleton": true, "requiredVersion": "^3.5.0" } }
}
```

`federation.shared` 按依赖逐字段覆盖契约。支持 `singleton`、`requiredVersion`、`strictVersion`、`eager` 和 `import`。`strictVersionCheck` 默认为 `warn`，也可指定 `error` 在开发或构建时阻断，或 `off` 关闭本地和组装阶段的共享版本检查。仅从共享范围消费依赖时可设 `import: false`。运行 `ikaros inspect` 查看每个共享项的契约值、覆盖值、实际安装版本和最终配置。本地文件契约修改后，开发服务重新加载配置。

共享项可以用 `{ import: './src/shared.ts', requiredVersion: false }` 提供本地源码。相对路径和绝对路径由 Rspack 解析。若配置或共享契约指定了版本范围，预检会提示无法验证本地文件的版本。可用 `requiredVersion: false` 覆盖继承的范围。对于 npm 包，关闭版本范围检查后仍会诊断缺失的安装版本。

入口将业务启动移入动态导入。Vue 或 React 的导入放在 `bootstrap` 及其下游模块中：

```js
// src/index.js
import('./bootstrap.js')
```

### 固定部署地址

Host 可以使用 `remotes: { catalog: 'catalog@/suite/remotes/catalog/mf-manifest.json' }`，在 bootstrap 中执行 `await import('catalog/Panel')`。跨站 Remote 可使用包含协议和域名的完整地址。根路径包含 Host 的真实部署前缀。

### 离线目录与本地联调

通过 Host 配置把预构建产物组装到同一份交付目录。`bundleRemotes` 中的名称忽略大小写后必须唯一，且不能使用 `Object.prototype` 自有属性名或任意大小写的 `prototype`。运行 `ikaros inspect` 即可检查这些名称。

下面的应用由 `/suite/` 提供。

```js
export default {
  output: { base: '/suite/' },
  federation: {
    name: 'shell',
    role: 'host',
    sharedContract: { file: './shared.json' },
    bundleRemotes: [{ name: 'catalog', from: { dir: '../catalog/dist' } }],
  },
}
```

若 Remote 来自 npm 包，可用 `from: { package: '@example/catalog' }`。包需将 `./mf-manifest.json` 导出到其产物目录内的清单，也可用 `subpath` 指定其他公开导出。组装器从该清单所在目录收集完整资源，并要求清单的 `metaData.publicPath` 为 `auto`。空字符串会让部分懒加载资源相对当前页面取址，在深层路由上加载失败。构建后将整个 Host 输出目录部署到同一站点。交付索引 `remotes-manifest.json` 位于 Host 的输出根目录，条目引用 `./remotes/catalog/mf-manifest.json`。

组装时，Ikaros 读取 Remote 的 `mf-manifest.json`，检查两侧同名共享依赖的版本是否满足对方的 `requiredVersion`，并核对双方明确声明的 `singleton`。`strictVersionCheck: 'error'` 会在版本不兼容或有要求却无法验证时阻止发布索引。未指定版本范围、显式关闭范围以及只消费的一侧会跳过相应检查。此检查限于构建时选择的产物，运行时切换版本后仍需验证具体应用。

同目录的 `federation-delivery.json` 记录来源类型、版本、共享检查结果、索引和逐文件 SHA-256。可在 CI 中留存，用于核对部署目录。报告可能包含内部包名和文件清单，按需决定是否对外提供。运行时继续只读取 `remotes-manifest.json`。

部署方在 Host HTML 注入索引地址。访问深层路由时也使用这个挂载点：

```html
<meta name="remote-index" content="/suite/remotes-manifest.json" />
```

```js
// src/bootstrap.js
import { getInstance } from '@module-federation/enhanced/runtime'
import { loadFederationIndex } from '@ikaros-cli/ikaros/federation'

const indexURL = document.querySelector('[name="remote-index"]').content
const host = getInstance((instance) => instance.name === 'shell')
if (!host) throw new Error('找不到 shell 联邦实例')
const remotes = await loadFederationIndex(indexURL)
host.registerRemotes(remotes)
const panel = await host.loadRemote('catalog/Panel')
```

索引相对入口以 fetch 后的最终响应地址解析。开发者可在本地配置中给同一个调用传入 `{ overrides: { catalog: 'http://localhost:3000/mf-manifest.json' } }`，启动该 Remote 的 `ikaros` 服务后刷新 Host。其他 Remote 仍使用交付索引。未集成索引的静态 Host 可用 Module Federation 官方 DevTools 切换生产者。

首版支持 Rspack Web 应用及 Electron 通过 HTTP(S) 加载的 renderer。main 和 preload 独立构建。Vite 或库产物显式启用此配置会给出能力诊断；Electron 自定义协议和 `file://` 各自需要宿主提供可用的资源加载能力。

## CLI

开发服务：

```bash
pnpm exec ikaros --mode development
```

生产构建：

```bash
pnpm exec ikaros build --mode release
```

检查配置：

```bash
pnpm exec ikaros inspect -o ikaros.inspect.json
```

v4 直接读取当前配置格式，已移除 `migrate-config` 命令和迁移 API。请使用 `bundle.rspack.experiments.transformImport` 配置按需导入。

通用参数：

| 参数                    | 说明                                |
| ----------------------- | ----------------------------------- |
| `-m, --mode <name>`     | 运行模式，影响 env 文件和插件上下文 |
| `-p, --platform <type>` | 平台，`web` 或 `desktopClient`      |
| `-c, --config <file>`   | 指定配置文件                        |

## 配置

`defineConfig` 不要求写完整 schema。没有配置的字段会使用 CLI 内部默认值；只有需要改变默认行为时再写对应命名空间：

```js
import { defineConfig } from '@ikaros-cli/ikaros'

export default defineConfig({
  dev: {
    port: 3000,
  },
  output: {
    sourceMap: true,
  },
})
```

Vite 高级出口：

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import { defineViteConfig } from '@ikaros-cli/ikaros-bundler-vite'

export default defineConfig({
  bundle: {
    adapter: 'vite',
    vite: {
      config: defineViteConfig({
        server: { host: '127.0.0.1' },
        build: { target: 'esnext' },
      }),
      configFile: './vite.config.ts',
    },
  },
})
```

`vite.config` 在生成的 ikaros Vite 配置之后合并，可覆盖底层 Vite 选项。`configFile`
默认是 `false`；设置后会将指定的原生 Vite 配置文件交给 Vite 加载。`inspect` 输出
最终 Vite 配置和 watch plan；开发服务会在该文件变更后重启。

`app.target` 决定 Rspack 的 browserslist 预设。Vite 的浏览器编译目标可通过
`bundle.vite.config.build.target` 指定。`log.level: 'quiet'` 会将 Vite 的日志级别设为
`error`，显式设置 `bundle.vite.config.logLevel` 可以覆盖它。Vite 的缓存目录由
`bundle.vite.config.cacheDir` 控制，启用 `output.cache` 时 `inspect` 会给出能力提示。

Rspack 的 React/Vue 支持由可选插件提供：

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import { react } from '@ikaros-cli/plugin-react'

export default defineConfig({
  plugins: [react()],
})
```

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import { vue } from '@ikaros-cli/plugin-vue'

export default defineConfig({
  plugins: [vue()],
})
```

常见可配置命名空间：

| 字段         | 用途                                      |
| ------------ | ----------------------------------------- |
| `app`        | 应用目标，例如 `target: 'mobile'`         |
| `bundle`     | 选择 Rspack/Vite，并传入对应 adapter 配置 |
| `federation` | 模块联邦容器、共享契约与交付              |
| `source`     | define、alias、extensions                 |
| `pages`      | 多页面 html 与 entry                      |
| `dev`        | dev server 端口、代理、https、启用页面    |
| `output`     | base、输出目录、source map、gzip、报告等  |
| `library`    | 库模式                                    |
| `electron`   | desktopClient 平台配置                    |

配置函数：

```js
export default defineConfig(({ mode, env, command }) => ({
  source: {
    define: {
      __APP_MODE__: JSON.stringify(mode),
      __API_HOST__: JSON.stringify(env.API_HOST ?? ''),
      __COMMAND__: JSON.stringify(command),
    },
  },
}))
```

环境变量加载顺序遵循 `.env`、`.env.local`、`.env.${mode}`、`.env.${mode}.local` 逐级覆盖；如果 shell/CI 已经存在同名变量，则以 shell/CI 的值为准，且不会被 `.env` 文件覆盖。

最终环境变量会注入为 `import.meta.env.KEY`：

```js
console.log(import.meta.env.API_HOST)
```

`source.define` 只用于裸常量替换，不会自动挂到 `import.meta.env`：

```js
if (__APP_MODE__ === 'release') {
  // ...
}
```

## 页面与入口

未配置 `pages` 时，默认使用：

```text
index.html
src/index
```

多页面：

```js
export default defineConfig({
  pages: {
    index: {
      html: './index.html',
      entry: './src/index',
    },
    admin: {
      html: './admin.html',
      entry: './src/admin',
    },
  },
  dev: {
    pages: ['index'],
  },
})
```

## Rspack

Rspack 是默认 bundler。常规项目不需要显式配置 loader；需要扩展时，原生 loader 和 plugin 放在 `bundle.rspack`：

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import { VizePlugin } from '@vizejs/rspack-plugin'

export default defineConfig({
  bundle: {
    rspack: {
      loaders: [
        {
          test: /\.vue$/,
          loader: '@vizejs/rspack-plugin/loader',
        },
      ],
      plugins: [new VizePlugin()],
    },
  },
})
```

SWC：

ikaros 内置 `builtin:swc-loader`，默认只根据扩展名设置必要的 parser，例如 `.tsx` 会启用 TypeScript 和 JSX 解析。ikaros 不会根据 React/Vue 等框架自动注入框架专属 transform。

需要精细控制 SWC 时，可以通过 `bundle.rspack.swc` 透传原生选项；这些选项会深合并到默认脚本规则：

```js
export default defineConfig(({ command }) => ({
  bundle: {
    rspack: {
      swc: {
        jsc: {
          transform: {
            react: {
              runtime: 'automatic',
              development: command === 'server',
              refresh: command === 'server',
            },
          },
        },
      },
    },
  },
}))
```

CDN：

```js
export default defineConfig({
  bundle: {
    rspack: {
      cdn: {
        modules: [
          {
            name: 'vue',
            var: 'Vue',
            path: 'dist/vue.runtime.min.js',
          },
        ],
      },
    },
  },
})
```

## Vite

安装可选包：

```bash
pnpm add -D @ikaros-cli/ikaros-bundler-vite@4 vite
```

配置：

```js
import { defineConfig } from '@ikaros-cli/ikaros'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  bundle: {
    adapter: 'vite',
    vite: {
      plugins: [vue()],
    },
  },
})
```

## 库模式

```js
export default defineConfig({
  library: {
    entry: 'src/index.ts',
    name: 'MyLibrary',
    formats: ['es', 'umd'],
    fileName: 'my-library',
    externals: ['vue'],
    globals: {
      vue: 'Vue',
    },
  },
})
```

## Electron

安装可选包：

```bash
pnpm add -D @ikaros-cli/ikaros-platform-desktop-client@4 electron
```

运行：

```bash
pnpm exec ikaros --platform desktopClient --mode development
pnpm exec ikaros build --platform desktopClient --mode release
```

desktopClient 平台生成三个 BuildPlan：

| Plan                | Bundler          |
| ------------------- | ---------------- |
| `electron-main`     | `rspack`         |
| `electron-preload`  | `rspack`         |
| `electron-renderer` | `bundle.adapter` |

开发时通过 `process.env.RENDERER_PORT` 读取渲染服务端口。v4 不再向 Electron 进程写入 `PORT`。

### 自定义主入口和预加载文件

如果项目的 `package.json` 声明了 `"type": "module"`，可以给 CommonJS 产物指定 `.cjs` 后缀。将 `package.json` 的 `main` 和 BrowserWindow 的 preload 路径与产物对齐。

```js
export default {
  source: { tsconfig: './tsconfig.json' },
  dev: {
    host: '127.0.0.1',
    static: { directory: 'src/renderer/public', publicPath: '/public/' },
  },
  electron: {
    main: { filename: 'main.cjs', externals: ['semver'] },
    preload: {
      entries: {
        bridge: 'src/preload/index.ts',
        loader: 'src/preload/loader.ts',
      },
      output: 'dist/electron/main',
      filename: '[name].cjs',
    },
  },
}
```

`filename` 是输出目录内的相对文件名，仅支持 `[name]` 占位符。主进程默认生成 `main.js`，每个 preload 默认生成 `[name].js`。主进程和 preload 各自的 `externals` 接受包名或正则表达式数组，由运行时通过 `require` 加载。打包应用时需包含相应依赖。

`source.tsconfig` 指向 Rspack 解析路径别名所用的配置文件，支持绝对路径或相对应用目录的路径。`dev.host` 对 Rspack 和 Vite 均生效。`dev.static` 只设置 Rspack 开发服务的静态目录和挂载路径。生产构建可在 `electron.renderer.plugins` 中配置 CopyRspackPlugin。`electron.renderer.plugins` 和 `electron.renderer.loaders` 仅作用于 Rspack 渲染进程。Vite 渲染进程使用 `bundle.vite`。

## Inspect

`inspect` 和实际编译共用配置归一化、平台计划创建、插件修改及能力与联邦解析流程。它会加载配置和执行相关插件，不启动开发服务器或写出构建产物。

```bash
pnpm exec ikaros inspect --mode release -o ikaros.inspect.json
pnpm exec ikaros inspect --mode release --explain output.base
pnpm exec ikaros inspect --command server --explain dev.port
pnpm exec ikaros inspect --diff development release
pnpm exec ikaros inspect --mode release --redact -o summary.json
```

普通 `inspect` 默认将完整报告写入 `ikaros.inspect.json`。使用 `--explain`、`--diff` 或 `--redact` 时默认输出 JSON 到终端，指定 `-o` 后只写所选结果。

### 按目标查配置来源

例如部署前缀与预期不同，先看 `--explain output.base` 的 `defaultValue`、`userValue` 和 `normalizedValue`。`normalizedSource` 和 `reason` 说明这一步如何选值。`[Undefined]` 表示该阶段未设置。然后按 `plans[].id` 查看平台初值 `platformValue`、实际改变字段的插件与钩子 `changes`、最终计划值 `finalValue` 和原生配置 `mapping`。Rspack 使用 `output.publicPath`，Vite 使用 `base`。例如插件把前缀从 `/` 改成 `/suite/` 后，原生配置钩子仍可能将其改成 CDN 地址。`federationPublicPath` 是联邦计划推导出的值，真实清单要在构建后核对。

可按点分路径查看 `app.target`、`bundle.adapter`、`output.sourceMap`、`source.alias.@`、`pages.index.entry`、`federation.role` 等字段，也可以直接给出最终计划中的路径。仅有已知映射的字段提供原生配置值。`--explain env.API_HOST` 的 `envSource` 标识环境文件、`process.env` 或 CLI。

### 比较模式与分享结果

`--diff` 依次加载同一命令的两个模式，按计划 ID 而非数组顺序比较。结果列出环境和来源、最终计划、打包器配置与插件名称的新增、移除和变更，省略原生插件的实例内部状态。`--diff` 不能与 `--mode`、`--explain` 同用。`--command` 默认为 `build`。模式名 `development` 本身不会切换到开发服务。

完整报告、字段解释和差异可包含环境变量、绝对路径或配置中的凭据。对外分享时使用 `--redact`。该选项以固定字段生成摘要，省略配置值、环境变量名、原始诊断消息和自定义名称，用编号关联插件与自定义计划。与 `--diff` 同用时先比较真实值，再隐藏敏感内容，合并相同的脱敏路径与变化类型。该选项只处理 Ikaros 的报告，不处理配置脚本和第三方插件自行打印的日志，也不处理独立构建报告。

```bash
pnpm exec ikaros inspect --diff development release --redact -o changes.json
pnpm exec ikaros inspect --explain output.base --redact -o base.json
```

### 构建分析

要定位实际打包的模块、重复依赖和资产体积，在应用安装 `@rsdoctor/rspack-plugin@^1.6.5`，配置 `output: { report: true }`。先检查最终插件，再运行生产构建。下方命令使用仓库验证过的 Rsdoctor 1.6.5 和 POSIX shell。

```bash
pnpm exec ikaros inspect --mode release --explain output.report
CI=true RSDOCTOR_OUTPUT=json pnpm exec ikaros build --mode release
```

Rspack 构建的 `reportPlugin` 应显示 `RsdoctorRspackPlugin`。上述构建将 [Rsdoctor JSON 报告](https://rsdoctor.rs/config/options/output)写到输出目录的 `rsdoctor-data.json`，其中包含构建环境和依赖信息。Vite 构建使用 `ikaros:vite-build` 生成 `ikaros-report.json`。开发服务不会生成上述构建报告。

### 完整报告与测试 API

完整报告的 `schemaVersion` 为 `1`。配置演变可依次读取 `rawConfig`（通过 schema 校验）、`currentConfig`、`normalizedConfig` 和 `buildPlans`。以计划 ID 为键读取 `bundlerConfigs` 与 `diagnostics` 下的 `planBundlers`、`planBundlerPluginNames`、`planCapabilities`、`planProvenance`、`planDiagnostics`。不支持联邦的计划可能没有对应的打包器配置。插件执行记录见 `diagnostics.pluginTraces`，环境和监听信息见 `diagnostics.env`、`diagnostics.watch`。v4 已移除单计划的 `bundlerConfig` 和 `diagnostics.bundlerPluginNames`。

`@ikaros-cli/ikaros/testing` 导出 `inspectConfig`、`InspectConfigParams`、`InspectConfigResult`、`SerializedBuildPlan` 和 `InspectExplanation` 等 API。默认在内存中返回完整报告，传入 `explain` 会附加 `explanation`。可调用 `redactInspectReport(report)` 生成摘要，或用 `diffInspectReports(before, after, true)` 生成脱敏差异。加载不同模式时请顺序调用，确保环境清理完成。

## 插件

```ts
import type { IkarosPlugin } from '@ikaros-cli/ikaros/plugin'

export const plugin: IkarosPlugin = {
  name: 'example-plugin',
  enforce: 'pre',
  order: 0,
  setup(api) {
    api.modifyBuildPlan((plan) => {
      return {
        ...plan,
        output: {
          ...plan.output,
          sourceMap: true,
        },
      }
    })
  },
}
```

插件修改构建配置时，各阶段按以下顺序执行。

```text
modifyIkarosConfig
→ modifyNormalizedConfig
→ platform.createPlans
→ modifyBuildPlans
→ modifyBuildPlan
→ bundler.createConfig
  ├─ Rspack → modifyRspackRules → modifyRspackPlugins → modifyRspackConfig
  └─ Vite   → modifyViteConfig
```

插件排序：

```text
内置 pre → 用户 pre → 普通 → 用户 post → 内置 post
```

同组内按 `order` 和注册顺序排序。

推荐优先使用：

- `modifyBuildPlans`
- `modifyBuildPlan`
- `modifyRspackRules`
- `modifyRspackPlugins`

Rspack 内置项有显式 ID，例如 `script:tsx` 和 `define:env`。插件可以用
`rules.append(id, rule)` 或 `plugins.append(id, plugin)` 注册自己的 ID。
传入语义 hook 的原生配置中，未标记的项按位置获得 `config:rule:<index>` 或
`config:plugin:<index>`，调整数组顺序后这些 ID 也会变化。

高级出口：

- `modifyRspackConfig`
- `modifyViteConfig`

底层 bundler config hook 会让插件直接依赖 Rspack/Vite 配置形状，适合少数必须改最终配置的场景。

插件属于一次 CLI 编译会话：Ikaros 在加载配置时一次性注册并初始化插件，完成 build、dev server
或 inspect 后结束本次会话。插件可以通过 hook 修改配置、BuildPlan 和 bundler registry，
也可以参与 build/dev server 生命周期；插件集合在会话开始后不可新增、移除或重放。
`modifyIkarosConfig` 可以修改 CLI 配置，但不能改变本次会话已经固定的插件集合。
尝试改变该集合会抛出 `PLUGIN_SET_IMMUTABLE`，应直接在加载的配置文件中声明插件。
bundler hook 的 context 在生成具体 BuildPlan 时提供 `plan`，Electron 插件可以据此区分
`electron-main`、`electron-preload` 和 `electron-renderer`。

## 子路径入口

```ts
import { defineConfig } from '@ikaros-cli/ikaros/config'
import type { IkarosPlugin } from '@ikaros-cli/ikaros/plugin'
import type { BuildPlan, BundlerAdapter } from '@ikaros-cli/ikaros/adapter'
```

公开入口：

| 入口                            | 用途                           |
| ------------------------------- | ------------------------------ |
| `@ikaros-cli/ikaros`            | 常用用户 API                   |
| `@ikaros-cli/ikaros/config`     | 配置函数与类型                 |
| `@ikaros-cli/ikaros/plugin`     | 插件作者 API                   |
| `@ikaros-cli/ikaros/adapter`    | optional adapter/platform 契约 |
| `@ikaros-cli/ikaros/testing`    | 测试辅助                       |
| `@ikaros-cli/ikaros/federation` | 浏览器端加载交付索引           |

自定义平台可从 `@ikaros-cli/ikaros/adapter` 导入 `createBuildPlan`。手工创建的计划必须提供 `app.target` 和 `log.level`。
