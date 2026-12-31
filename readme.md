# ikaros

**ikaros 是面向 Web、微前端和 Electron 的 Rspack 优先构建工具。** 每个构建目标都有一份可检查的 `BuildPlan`。你可以追踪插件如何修改配置，统一构建 Electron 三端，或把多个独立发布的 Remote 组装到同一份交付目录。

| 项目需求                                                        | 可以先看                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 使用 Rspack 快速搭建常规 Web 应用                               | [Rsbuild](https://rsbuild.dev/)                                                |
| 使用 Vite 构建 Electron 渲染进程                                | [electron-vite-template](https://github.com/umbrella22/electron-vite-template) |
| 用 Rspack 构建 Electron 的 main、preload 和 renderer            | [electron-vue-template](https://github.com/umbrella22/electron-vue-template)   |
| 按目标排查构建配置，编排 Electron 三端，或校验并交付离线 Remote | [ikaros](https://github.com/umbrella22/ikaros)                                 |

## 创建 Web 项目

使用 Node.js 24 或更高版本。运行下面的命令可以依次选择项目目录、原生 Web / Vue 3 / React 和 JavaScript / TypeScript。

```bash
npm create ikaros@latest
```

也可以直接指定模板。例如创建 Vue 3 + TypeScript 项目并启动开发服务。

```bash
npm create ikaros@latest my-app -- --template vue-ts
cd my-app
npm install
npm run dev
```

六个模板分别为 `vanilla`、`vanilla-ts`、`vue`、`vue-ts`、`react` 和 `react-ts`，默认使用 Rspack。在已构建的仓库根目录也可以运行 `node packages/create-ikaros/dist/index.mjs my-app --template vue-ts`。详见 [create-ikaros](packages/create-ikaros/readme.md)。

## 从一份构建计划开始

在已安装 ikaros 的项目中，执行以下命令即可检查生产构建配置，无需启动服务或写出构建产物。

```bash
pnpm exec ikaros inspect --command build --mode release -o ikaros.inspect.json
pnpm exec ikaros inspect --mode release --explain output.base
pnpm exec ikaros inspect --diff development release
pnpm exec ikaros inspect --mode release --redact -o summary.json
```

从 `normalizedConfig` 查看默认值，用 `diagnostics.pluginTraces` 追踪插件，再按 `buildPlans` 中的目标 ID 查找 `diagnostics.planDiagnostics` 和 `bundlerConfigs`。例如，Web 项目的配置在 `bundlerConfigs.web`，桌面渲染进程的配置在 `bundlerConfigs["electron-renderer"]`。完整报告、字段解释和模式差异可能包含环境变量。给同事排障时可用 `--redact` 生成省略配置值的摘要，详见[工程诊断](packages/ikaros/readme.md#inspect)。

### Electron 三端

```bash
pnpm exec ikaros inspect --platform desktopClient -o desktop.inspect.json
pnpm exec ikaros build --platform desktopClient
```

[desktopClient](packages/platforms/desktop-client/README.md) 在一次构建中生成 `electron-main`、`electron-preload` 和 `electron-renderer` 三份计划。前两者固定使用 Rspack，渲染进程跟随 `bundle.adapter`。开发时统一管理文件监听、渲染服务和 Electron 进程。

### Module Federation 离线交付

在 Host 的 `ikaros.config.mjs` 中引用共享依赖契约和已构建的 Remote 目录。

```js
export default {
  output: { base: '/suite/' },
  federation: {
    name: 'shell',
    role: 'host',
    sharedContract: { file: './shared.json' },
    strictVersionCheck: 'error',
    bundleRemotes: [{ name: 'catalog', from: { dir: '../catalog/dist' } }],
  },
}
```

构建时检查本地依赖版本，再用已构建的 Remote 清单双向核对共享版本要求和单例设置。交付报告 `federation-delivery.json` 记录每个 Remote 的版本、检查结果和文件摘要，可用于[核对部署副本](packages/ikaros/readme.md#模块联邦)。全部资源写入成功后再发布 `remotes-manifest.json`。部署后，Host 在启动时加载索引并注册 Remote。参见[契约、异步启动和深层路由示例](packages/ikaros/readme.md#模块联邦)。支持 Rspack Web 应用和通过 HTTP(S) 加载的 Electron 渲染进程。

## 运行 v4

使用 Node.js `^24.0.0 || >=26.0.0` 和仓库指定的 pnpm 11.27.1，可直接运行本地源码示例。

```bash
pnpm install --frozen-lockfile
cd examples/vue3
pnpm exec ikaros inspect -o ikaros.inspect.json
pnpm exec ikaros build
pnpm exec ikaros server
```

在已有应用中，CLI 需要 Node.js 24 或更高版本。普通 Web 项目提供 `index.html` 和 `src/index.js` 或 `src/index.ts` 即可使用默认配置。

```bash
pnpm add -D @ikaros-cli/ikaros@4
```

| 可选功能                        | 应用依赖                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| React 或 Vue 的 Rspack 编译支持 | 按需安装 `@ikaros-cli/plugin-react@4` 或 `@ikaros-cli/plugin-vue@4` 并[注册插件](packages/ikaros/readme.md#配置) |
| Electron                        | `pnpm add -D @ikaros-cli/ikaros-platform-desktop-client@4 electron`                                              |
| 模块联邦                        | `pnpm add -D @module-federation/enhanced`                                                                        |
| 复用 Vite 插件或原生配置        | `pnpm add -D @ikaros-cli/ikaros-bundler-vite@4 vite`                                                             |

[Vite 适配器](packages/adapters/vite/readme.md) 是可选的兼容入口。显式设置 `bundle.adapter: 'vite'` 后启用。Vite 使用原生样式选项和缓存目录，`inspect` 会列出当前目标不支持的能力。

## 样式

普通 CSS 无需额外依赖。Rspack 已内置 loader，在应用目录安装所用语言的编译器即可。

| 文件               | 安装命令                                          |
| ------------------ | ------------------------------------------------- |
| `.scss`、`.sass`   | `pnpm add -D sass-embedded` 或 `pnpm add -D sass` |
| `.less`            | `pnpm add -D less`                                |
| `.styl`、`.stylus` | `pnpm add -D stylus`                              |

Rspack 已验证 Sass 1.70.0、1.107.1 和 2.2.0。两种 Sass 共存时默认选 `sass-embedded`。使用 Vite 适配器时请遵循 Vite 的编译器版本要求。Rspack 使用 `bundle.rspack.css` 传递 loader 选项，Vite 使用 `bundle.vite.config.css.preprocessorOptions`。详见[样式配置](packages/ikaros/readme.md#样式)。

## 升级到 v4

[项目升级指南](docs/migration-v4.md)包含 v3.5 与 v4 配置对照、插件和桌面应用调整、真实消费端验收及故障排查。

- 将核心、已用的适配器、桌面平台和框架插件一起升到 v4。移除 `@ikaros-cli/plugin-sass`、`@ikaros-cli/plugin-less`、`@ikaros-cli/plugin-stylus` 及其注册代码，按上表安装编译器。
- v4 移除了 `migrate-config` 和旧迁移 API。配置使用 `bundle.rspack.experiments.transformImport` 和顶层 `federation`。
- 读取 `inspect` 结果时使用按计划 ID 索引的 `bundlerConfigs` 和 `diagnostics.planBundlerPluginNames`。自定义计划必须包含 `app.target` 和 `log.level`。Vite 配置工厂直接接收 `BuildPlan`。
- Electron 开发进程使用 `RENDERER_PORT` 读取渲染服务端口。ikaros 不再写入 `PORT`。

更多用法见[核心包文档](packages/ikaros/readme.md)，包括多页面、库构建、插件钩子和 CLI 选项。

## 在仓库验证改动

在根目录运行 `pnpm build` 和 `pnpm test`。下面的命令分别检查 CLI 诊断、实际打包的消费端和浏览器运行时。

| 命令                           | 验收内容                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| `pnpm test:diagnostics`        | 使用隔离的 Rstest 1.0.0 执行 CLI 测试，核对字段来源、模式差异、脱敏结果和 Rsdoctor 资产数据 |
| `pnpm test:contracts:consumer` | 打包五个 v4 包，在独立 ESM 项目中检查类型、三端计划及 v3.5 适配器拒绝路径                   |
| `pnpm test:create:consumer`    | 打包脚手架，在独立目录安装六套模板，检查构建计划、类型、生产构建和 Chromium 交互            |
| `pnpm test:styles:consumer`    | npm、pnpm 和独立锁文件下的样式编译                                                          |
| `pnpm test:framework:browser`  | Chromium 加载 React 18、React 19、Vue 3 及混合框架的生产包，验证挂载和交互                  |
| `pnpm test:federation:browser` | 真实 Host 与 Remote 的共享实例、版本切换、交付报告、拒绝不兼容版本和桌面预检                |

Rstest 通过 `pnpm dlx` 单独运行，首次使用和独立消费测试需要访问 npm 仓库。测试工具不进入应用的依赖树。浏览器可用 `pnpm exec playwright-core install --only-shell chromium` 安装，也可设置 `IKAROS_CHROMIUM_PATH`。设置 `IKAROS_ELECTRON_PATH` 可额外验证真实 Electron HTTP 渲染窗口。

## 发布

每个 npm 包使用独立的 Git tag，格式为 `<包名>@v<package.json 中的版本>`。合入 master 并通过 CI 后，将对应 tag 指向已验证的提交并单独推送。例如核心包 4.0.1 对应 `@ikaros-cli/ikaros@v4.0.1`，脚手架对应 `create-ikaros@v4.0.1`。

[Release](.github/workflows/release.yml) 校验包和版本，再调用 [Rescue Publish](.github/workflows/rescue.yml) 从该 tag 构建、通过 npm Trusted Publishing 发布并创建 GitHub Release。确认第二个工作流成功，并在 npm 核对版本。修改分支本身不会发包。
