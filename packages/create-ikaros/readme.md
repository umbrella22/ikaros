# create-ikaros

用 Node.js 24 或更高版本创建独立的 Ikaros v4 Web 项目。默认使用 Rspack，Vue 和 React 模板会注册对应的 Ikaros 框架插件。

## 交互创建

```bash
npm create ikaros@latest
```

输入目录名，选择框架和语言。在选择过程中可按 Ctrl+C 退出，不会写入项目。创建完成后按提示进入目录，执行 `npm install` 和 `npm run dev`。

## 指定模板

```bash
npm create ikaros@latest my-app -- --template react-ts
cd my-app
npm install
npm run dev
```

| Web 模板 | JavaScript | TypeScript   | 首先编辑的文件                   |
| -------- | ---------- | ------------ | -------------------------------- |
| 原生     | `vanilla`  | `vanilla-ts` | `src/index.js` 或 `src/index.ts` |
| Vue 3    | `vue`      | `vue-ts`     | `src/App.vue`                    |
| React    | `react`    | `react-ts`   | `src/App.jsx` 或 `src/App.tsx`   |

- npm 的 `--` 将后面的选项传给脚手架。`-t` 是 `--template` 的简写。
- 项目目录可以是嵌套路径，也可以用 `.` 选择当前目录。允许新目录、空目录或仅含 `.git` 的目录。已有文件和符号链接目标不会被覆盖。
- 在非交互环境或传入 `--no-interactive` 时，省略的目录和模板分别默认为 `ikaros-app` 和 `vanilla-ts`。
- `npm run inspect` 查看脱敏后的构建计划摘要。`npm run build` 将生产文件写入 `dist/`。TypeScript 项目还提供 `npm run typecheck`，其中 Vue 使用 `vue-tsc` 和 TypeScript 6，其余使用 TypeScript 7。

## 在 Ikaros 仓库中试用

在仓库根目录构建并运行本地入口，可以验证尚未发布的修改。

```bash
pnpm install --frozen-lockfile
node packages/create-ikaros/dist/index.mjs my-app --template vue-ts
```

修改源码后运行 `pnpm --filter create-ikaros build` 和 `pnpm --filter create-ikaros test`。根目录的 `pnpm test:create:consumer` 会打包脚手架，使用公开 npm 依赖安装六套独立工程，并在 Chromium 中验证生产页面。
