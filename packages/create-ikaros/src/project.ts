import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'

export const frameworks = [
  { value: 'vanilla', label: '原生 Web' },
  { value: 'vue', label: 'Vue 3' },
  { value: 'react', label: 'React' },
] as const
type Framework = (typeof frameworks)[number]['value']
export const templates = frameworks.flatMap(({ value }) => [
  value,
  value + '-ts',
])

function packageName(root: string) {
  const name = basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|-+$/g, '')
    .slice(0, 214)
  return !name || name === 'node_modules' || name === 'favicon.ico'
    ? 'ikaros-app'
    : name
}

function manifest(name: string, framework: Framework, ts: boolean) {
  const scripts: Record<string, string> = {
    dev: 'ikaros server',
    build: 'ikaros build',
    inspect: 'ikaros inspect --redact',
  }
  const dependencies: Record<string, string> = {}
  const devDependencies: Record<string, string> = {
    '@ikaros-cli/ikaros': '^4.0.0',
  }
  if (framework !== 'vanilla')
    devDependencies['@ikaros-cli/plugin-' + framework] = '^4.0.0'
  if (framework === 'vue') dependencies.vue = '^3.5.44'
  if (framework === 'react') {
    dependencies.react = '^19.3.1'
    dependencies['react-dom'] = '^19.3.1'
  }

  if (ts) {
    scripts.typecheck =
      framework === 'vue' ? 'vue-tsc --noEmit' : 'tsc --noEmit'
    // vue-tsc 3.4 still loads typescript/lib/tsc, which TS 7 no longer exports.
    devDependencies.typescript = framework === 'vue' ? '^6.0.3' : '^7.0.2'
    if (framework === 'vue') devDependencies['vue-tsc'] = '^3.4.5'
    if (framework === 'react') {
      devDependencies['@types/react'] = '^19.3.4'
      devDependencies['@types/react-dom'] = '^19.3.0'
    }
  }

  return {
    name,
    private: true,
    version: '0.0.0',
    type: 'module',
    engines: { node: '>=24.0.0' },
    scripts,
    ...(framework === 'vanilla' ? {} : { dependencies }),
    devDependencies,
  }
}

function json(value: unknown) {
  return JSON.stringify(value, null, 2) + '\n'
}

function projectFiles(name: string, framework: Framework, ts: boolean) {
  const ext = ts ? 'ts' : 'js'
  const jsx = framework === 'react' ? 'x' : ''
  const entry = 'index.' + ext + jsx
  const app =
    framework === 'vue'
      ? 'App.vue'
      : framework === 'react'
        ? 'App.' + ext + 'x'
        : entry

  function read(file: string) {
    return readFileSync(join(import.meta.dirname, '../templates', file), 'utf8')
      .replaceAll('__LANGUAGE__', ts ? 'TypeScript' : 'JavaScript')
      .replaceAll('__APP__', app)
  }

  const files: Record<string, string> = {
    'package.json': json(manifest(name, framework, ts)),
    '.gitignore': read('base/_gitignore'),
    'env/.env': '# Shared environment variables\n',
    'README.md': read('base/README.md'),
    'index.html': read('base/index.html'),
    'src/style.css': read('base/src/style.css'),
    'src/wing.svg': read('base/src/wing.svg'),
    ['ikaros.config.' + (ts ? 'ts' : 'mjs')]: read(
      framework + '/ikaros.config.mjs',
    ),
    ['src/' + entry]: read(framework + '/index.js' + jsx),
  }
  if (framework === 'react') files['src/' + app] = read('react/App.jsx')
  if (framework === 'vue') {
    const component = read('vue/App.vue')
    files['src/App.vue'] = ts
      ? component.replace('<script setup>', '<script setup lang="ts">')
      : component
  }
  if (ts) {
    files['src/env.d.ts'] = "declare module '*.css'\n"
    files['tsconfig.json'] = json({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        isolatedModules: true,
        ...(jsx ? { jsx: 'react-jsx' } : {}),
      },
      include: ['src', 'ikaros.config.ts'],
    })
  }
  return files
}

export function createProject(root: string, template: string) {
  const framework = frameworks.find(
    ({ value }) => template === value || template === value + '-ts',
  )
  if (!framework) throw new Error('未知模板 ' + template)
  const stats = lstatSync(root, { throwIfNoEntry: false })
  if (stats && !stats.isDirectory())
    throw new Error('目标必须是目录，不能是文件或符号链接。')
  if (stats && readdirSync(root).some((file) => file !== '.git')) {
    throw new Error('目标目录非空，请使用空目录。未修改已有文件。')
  }

  // Read all assets before touching the destination, including when running from an npm tarball.
  const files = projectFiles(
    packageName(root),
    framework.value,
    template.endsWith('-ts'),
  )
  if (!stats) mkdirSync(root, { recursive: true })
  mkdirSync(join(root, 'src'))
  mkdirSync(join(root, 'env'))
  for (const [file, contents] of Object.entries(files)) {
    writeFileSync(join(root, file), contents, { flag: 'wx' })
  }
}
