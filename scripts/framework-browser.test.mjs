import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import {
  glob,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'

const run = promisify(execFile)
const repo = join(import.meta.dirname, '..')
const { packageManager } = JSON.parse(
  await readFile(join(repo, 'package.json'), 'utf8'),
)
const vue = '3.5.44'
const reactVersions = ['18.3.1', '19.3.1']

let temp, browser
const packed = {}
before(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), 'ikaros-frameworks-')))
  for (const dir of ['ikaros', 'plugins/react', 'plugins/vue']) {
    const cwd = join(repo, 'packages', dir)
    const { name } = JSON.parse(
      await readFile(join(cwd, 'package.json'), 'utf8'),
    )
    const file = join(temp, dir.replace('/', '-') + '.tgz')
    await run('pnpm', ['pack', '--out', file], { cwd })
    packed[name] = 'file:' + file
  }
  browser = await chromium.launch({
    executablePath: process.env.IKAROS_CHROMIUM_PATH || undefined,
  })
})
after(async () => {
  await browser?.close()
  if (temp) await rm(temp, { recursive: true, force: true })
})

async function buildApp(react, withVue) {
  const cwd = await mkdtemp(join(temp, 'app-'))
  const write = (file, data) => writeFile(join(cwd, file), data)
  const dependencies = { '@ikaros-cli/ikaros': packed['@ikaros-cli/ikaros'] }
  const plugins = []
  const entry = []
  await mkdir(join(cwd, 'src'))
  if (react) {
    plugins.push('react')
    dependencies.react = dependencies['react-dom'] = react
    entry.push(`
      import { useState, version } from 'react'
      import { createRoot } from 'react-dom/client'
      function Counter() {
        const [count, setCount] = useState(0)
        return <button onClick={() => setCount(count + 1)}>React {version} {count}</button>
      }
      createRoot(document.querySelector('#react')).render(<Counter />)
    `)
  }
  if (withVue) {
    plugins.push('vue')
    dependencies.vue = vue
    await write(
      'src/Counter.vue',
      `
      <script setup>
      import { ref, version } from 'vue'
      const count = ref(0)
      </script>
      <template><button @click="count++">Vue {{ version }} {{ count }}</button></template>
    `,
    )
    entry.push(`
      import { createApp } from 'vue'
      import VueCounter from './Counter.vue'
      createApp(VueCounter).mount('#vue')
    `)
  }
  const imports = plugins.map((plugin) => {
    const pkg = '@ikaros-cli/plugin-' + plugin
    dependencies[pkg] = packed[pkg]
    return `import { ${plugin} } from '${pkg}'`
  })
  await write(
    'package.json',
    JSON.stringify({
      name: 'framework-consumer',
      private: true,
      packageManager,
      dependencies,
    }),
  )
  await write(
    'pnpm-workspace.yaml',
    'hoist: false\nstrictPeerDependencies: true\n',
  )
  await run(
    'pnpm',
    ['install', '--ignore-scripts', '--prefer-offline', '--no-frozen-lockfile'],
    { cwd },
  )
  await write(
    'ikaros.config.mjs',
    `
    ${imports.join('\n')}
    export default { plugins: [${plugins.map((name) => name + '()').join(', ')}] }
  `,
  )
  await write(
    'index.html',
    '<!doctype html><html><body><div id="react"></div><div id="vue"></div></body></html>',
  )
  await write(react ? 'src/index.jsx' : 'src/index.js', entry.join('\n'))
  await run('pnpm', ['exec', 'ikaros', 'build', '--mode', 'release'], { cwd })
  return join(cwd, 'dist')
}

async function checkApp(t, react, withVue) {
  const dist = await buildApp(react, withVue)
  const page = await browser.newPage()
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  const origin = 'http://app.test/'
  const assets = new Map()
  for await (const file of glob('**/*.{html,js,css}', { cwd: dist })) {
    assets.set(new URL(file, origin).href, join(dist, file))
  }
  await page.route('**/*', (route) => {
    const path = assets.get(route.request().url())
    return path ? route.fulfill({ path }) : route.fulfill({ status: 404 })
  })
  await page.goto(origin + 'index.html')
  const assertNoErrors = async () =>
    assert.deepEqual(
      (await page.pageErrors()).map((error) => error.message),
      [],
    )
  await assertNoErrors()
  async function increment(label) {
    const button = (count) =>
      page.getByRole('button', { name: label + ' ' + count, exact: true })
    await button(0).click()
    await button(1).waitFor()
  }
  if (react) await increment('React ' + react)
  if (withVue) await increment('Vue ' + vue)
  await assertNoErrors()
}

describe(
  'packed framework production builds in Chromium',
  { concurrency: 2, timeout: 300_000 },
  () => {
    test('Vue ' + vue, (t) => checkApp(t, null, true))
    for (const react of reactVersions) {
      test('React ' + react, (t) => checkApp(t, react, false))
      test(`React ${react} + Vue ${vue}`, (t) => checkApp(t, react, true))
    }
  },
)
