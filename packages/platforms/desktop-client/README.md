# @ikaros-cli/ikaros-platform-desktop-client

Electron desktopClient platform adapter for `@ikaros-cli/ikaros`.

只有当用户运行 `ikaros --platform desktopClient` 时，core 才会从用户项目依赖中按需加载本包。

## 安装

```bash
pnpm add -D @ikaros-cli/ikaros-platform-desktop-client@4 electron
```

## 运行

```bash
ikaros --platform desktopClient --mode development
ikaros build --platform desktopClient --mode release
```

## Platform 行为

desktopClient 平台只负责生成和编排 BuildPlan：

- `electron-main`：固定 Rspack。
- `electron-preload`：固定 Rspack。
- `electron-renderer`：跟随 `bundle.adapter`，可以是 Rspack 或 Vite。

dev 流程：

1. 启动 renderer dev server。
2. watch main/preload Rspack build。
3. 启动 Electron 进程。

build 流程：

- renderer 为 Rspack 时，main/preload/renderer 合并为一次 Rspack build。
- renderer 为 Vite 时，main/preload 使用 Rspack，renderer 使用 Vite adapter。

## 默认输出

- main: `dist/electron/main`
- preload: `dist/electron/preload`
- renderer: `dist/electron/renderer`

本包与 `@ikaros-cli/ikaros@4` 配套，平台类型和 `createBuildPlan` 均来自 `@ikaros-cli/ikaros/adapter`。只有 Rspack renderer 接收顶层 `federation`。离线交付支持通过 HTTP(S) 加载的渲染页面。

开发进程读取 `process.env.RENDERER_PORT` 获取渲染服务端口。v4 不再设置 `PORT` 别名。
