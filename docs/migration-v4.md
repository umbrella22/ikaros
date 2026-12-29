# 从 Ikaros v3 升级到 v4

本文以 v3.5.0 为起点，另列出使用过 v3.6 开发版的项目需要清理的样式插件。普通 Web 应用可以先完成依赖升级和构建验收。使用联邦、桌面平台或自定义插件的项目，请再检查对应章节。

## 先记录当前构建

在应用目录用原来的依赖和锁文件运行一次生产构建，保留当前能运行的产物和配置。用相同的 `--mode`、`--platform` 比对升级前后的结果。完整报告可能包含环境变量，请放在本地。

```bash
pnpm exec ikaros inspect --command build --mode release -o before-v4.json
pnpm exec ikaros build --mode release
```

若仍使用 v2 配置，先在 v3 下运行 `pnpm exec ikaros migrate-config --config ./ikaros.config.mjs --output ./ikaros.config.v3.mjs`，核对后再替换配置。v4 已移除该命令和 `migrateLegacyConfig`、`migrateConfigFile`、`migrateConfigSource` 等 API。同步更新 CI 和项目脚本。

## 一次升级所用的 Ikaros 包

CLI 需要 Node.js 24 或更高版本。在 monorepo 中进入实际应用目录，选取用到的包放入同一条安装命令，避免安装期间混用不同主版本。以使用 Rspack 的 Vue 3 项目为例。

```bash
pnpm add -D @ikaros-cli/ikaros@4 @ikaros-cli/plugin-vue@4
```

| 启用的功能                               | 应用需要的依赖                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| Rspack React                             | `@ikaros-cli/plugin-react@4`，保留应用自己的 React 和 React DOM        |
| Rspack Vue 3                             | `@ikaros-cli/plugin-vue@4`，Vue 版本满足 `^3.5.0`                      |
| Vite                                     | `@ikaros-cli/ikaros-bundler-vite@4`，直接导入 Vite 时也声明 `vite`     |
| Electron                                 | `@ikaros-cli/ikaros-platform-desktop-client@4` 和应用使用的 `electron` |
| Rspack 模块联邦                          | `@module-federation/enhanced`                                          |
| Rspack 的 `output.report`、`output.gzip` | 分别安装 `@rsdoctor/rspack-plugin`、`compression-webpack-plugin`       |

React 和 Vue 保留原有的 `plugins: [react()]` 或 `plugins: [vue()]` 注册方式。Vite 的框架插件仍通过 `bundle.vite.plugins` 配置。

### 样式

v3.5.0 已经使用 `bundle.rspack.css` 的项目可以保留这些选项。v4 核心自带 loader，需要在应用里显式安装用到的编译器。普通 CSS 无需额外安装。

| 导入的文件         | 安装                                              | Rspack 配置位置            |
| ------------------ | ------------------------------------------------- | -------------------------- |
| `.scss`、`.sass`   | `pnpm add -D sass-embedded` 或 `pnpm add -D sass` | `bundle.rspack.css.sass`   |
| `.less`            | `pnpm add -D less`                                | `bundle.rspack.css.less`   |
| `.styl`、`.stylus` | `pnpm add -D stylus`                              | `bundle.rspack.css.stylus` |

若使用过 v3.6 开发版，删除已安装的 `@ikaros-cli/plugin-sass`、`@ikaros-cli/plugin-less`、`@ikaros-cli/plugin-stylus`，同时删除导入和注册。将显式传入的 loader 选项合并到对应位置。Vite 使用 `bundle.vite.config.css.preprocessorOptions`。

```diff
-import { sass } from '@ikaros-cli/plugin-sass'
 export default {
-  plugins: [sass({ sassOptions: { quietDeps: true } })],
+  bundle: {
+    rspack: { css: { sass: { sassOptions: { quietDeps: true } } } },
+  },
 }
```

## 改写 Rspack 配置

下面是一个向 Host 暴露面板的 Vue 3 Remote。v3.5.0 的配置使用了按需导入的旧别名和内嵌联邦选项。

```js
// v3.5.0，ikaros.config.mjs
import { vue } from '@ikaros-cli/plugin-vue'

export default {
  plugins: [vue()],
  bundle: {
    rspack: {
      experiments: { import: [{ libraryName: 'example-ui' }] },
      moduleFederation: {
        name: 'catalog',
        exposes: { './Panel': './src/Panel.vue' },
        shared: { vue: { singleton: true, requiredVersion: '^3.5.0' } },
      },
    },
  },
}
```

v4 的 `experiments.transformImport` 接收同一组选项。将容器配置移到顶层 `federation`，在 Remote 和 Host 中各自安装 Enhanced。

```js
// v4，ikaros.config.mjs
import { vue } from '@ikaros-cli/plugin-vue'

export default {
  plugins: [vue()],
  bundle: {
    rspack: {
      experiments: { transformImport: [{ libraryName: 'example-ui' }] },
    },
  },
  federation: {
    name: 'catalog',
    exposes: { './Panel': './src/Panel.vue' },
    shared: { vue: { singleton: true, requiredVersion: '^3.5.0' } },
  },
}
```

- 每份配置描述一个容器。旧的数组配置请按容器拆分构建。双向消费与暴露可使用 `role: 'dual'`。逐项核对[支持的字段](../packages/ikaros/readme.md#模块联邦)，例如 Remote 自动生成 manifest，类型生成需要显式启用 `dts: true`。
- 共享框架的应用将入口改为 `import('./bootstrap.js')`，把框架导入和挂载放进 `bootstrap.js`。固定地址的 Host 可配置 `remotes: { catalog: 'catalog@/suite/catalog/mf-manifest.json' }`。使用站点根路径或完整 HTTP(S) 地址。
- 使用 `bundleRemotes` 组装离线目录时，Remote 省略 `output.base`，确保产物的 `metaData.publicPath` 为 `auto`。显式设置 `'/'` 会固定部署到站点根目录。Host 的输出不能覆盖 Remote 源目录。部署后还需在 Host 加载并注册交付索引。
- 联邦支持 Rspack 应用和通过 HTTP(S) 加载的 Electron 渲染进程。Vite 或库模式出现能力诊断时，请将联邦应用单独构建。

## 桌面、插件和自动化脚本

Electron 开发时读取 `process.env.RENDERER_PORT`。v3.5.0 同时写入的 `PORT` 在 v4 中可能为空，也可能来自上层进程。检查主进程拼接开发 URL 的位置。

```diff
-const port = process.env.PORT
+const port = process.env.RENDERER_PORT
```

Vite 和 Desktop Client 包需要导出数字 `adapterApiVersion = 4`。React、Vue 和项目自有插件使用 `IkarosPlugin` 接口。自定义平台从 `@ikaros-cli/ikaros/adapter` 导入 `createBuildPlan`，手动构造计划时补齐 `app.target` 和 `log.level`。两者分别接受 `pc | mobile`、`normal | quiet`。插件修改目标时保留其余字段。

```ts
import type { IkarosPlugin } from '@ikaros-cli/ikaros/plugin'

export const rendererSourceMap: IkarosPlugin = {
  name: 'renderer-source-map',
  setup(api) {
    api.modifyBuildPlan((plan) => {
      if (plan.target !== 'electron-renderer') return
      return { ...plan, output: { ...plan.output, sourceMap: true } }
    })
  },
}
```

直接调用 Vite 配置工厂的适配器应传入最终 `BuildPlan`。例如，旧的 `createViteConfig({ command, mode, context, env, config, resolveContext })` 改为 `createViteConfig(plan)`，需要自定义路径解析器时传递第二个参数。库模式同样使用 `createViteLibraryConfig(plan)`。联邦配置从 `plan.federation` 读取。

### 更新 inspect 的消费脚本

v4 完整报告的 `schemaVersion` 为 `1`。插件修改后的目标可能使用不同的打包器，按计划 ID 关联配置和诊断。某个目标不支持联邦时可能没有对应的打包器配置，应先检查该目标的诊断。

```diff
-const config = report.bundlerConfig
-const plugins = report.diagnostics.bundlerPluginNames
+for (const { id } of report.buildPlans) {
+  const diagnostics = report.diagnostics.planDiagnostics[id]
+  const config = report.bundlerConfigs[id]
+  const plugins = report.diagnostics.planBundlerPluginNames[id]
+  console.log(id, diagnostics, Boolean(config), plugins)
+}
```

测试代码也可以从 `@ikaros-cli/ikaros/testing` 导入 `inspectConfig`、`InspectConfigParams` 和 `InspectConfigResult`。完整报告内的配置经过 JSON 序列化，函数、正则等将显示为描述字符串。插件应使用钩子收到的实际计划。

若升级后资源前缀有变化，用 `pnpm exec ikaros inspect --mode release --explain output.base` 追踪插件修改，用 `pnpm exec ikaros inspect --diff development release` 比较同一构建命令的两个模式。向同事提供摘要时使用 `pnpm exec ikaros inspect --mode release --redact -o summary.json`。脱敏摘要省略了配置值，不适合直接替换依赖完整报告的自动化脚本。

## 验收与排障

```bash
pnpm exec ikaros inspect --command build --mode release -o after-v4.json
pnpm exec ikaros build --mode release
```

桌面应用在两条命令中都加上 `--platform desktopClient`。确认 main 与 preload 使用 Rspack，renderer 跟随所选打包器。用实际部署路径打开生产包，检查页面挂载、懒加载、样式和控制台异常。使用联邦时还要从深层路由打开 Host，验证 Remote 加载和共享实例。

| 现象                                         | 优先检查                                                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 提示需要 v4 适配器或平台接口                 | 在应用目录运行 `pnpm list --depth 0` 核对解析到的版本。根目录已升级时仍需检查子应用的依赖及独立锁文件 |
| 可选包已安装但加载失败                       | 阅读原始错误。检查当前 Node 版本、包的 `exports`、入口和传递依赖                                      |
| `inspect` 成功，构建首次导入样式时报错       | 在引用样式的应用内安装相应编译器，检查自定义 `implementation` 的路径                                  |
| 提示未知字段 `moduleFederation` 或 `import`  | 检查环境分支和配置合并结果，移除旧字段                                                                |
| React 18 生产页面报 `require is not defined` | 确认已使用 v4 React 插件，检查项目额外的 `module.noParse` 是否跳过了 React 的 CommonJS 依赖           |
| 联邦启动时报共享依赖不可用                   | 排查同步入口是否提前导入框架，并核对计划中的 `federation.sharedResolution` 与双方实际版本             |

验收通过后一起提交依赖清单、锁文件、配置和入口改动。若需回退，恢复同一版本的这些文件并重新安装锁定依赖，部署此前保留的整套产物。
