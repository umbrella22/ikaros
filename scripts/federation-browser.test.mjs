import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium, _electron as electron } from 'playwright-core'

const repo = fileURLToPath(new URL('../', import.meta.url))
const core = join(repo, 'packages/ikaros')
const fixtures = join(core, 'tests/fixtures/federation')
const html =
  '<!doctype html><html><head><meta charset="utf-8"><meta name="remote-index" content="/suite/remotes-manifest.json"></head><body><main id="result">pending</main></body></html>'
const packages = {
  '@ikaros-cli/ikaros': core,
  '@module-federation/enhanced': join(
    core,
    'node_modules/@module-federation/enhanced',
  ),
  vue: join(repo, 'examples/vue3/node_modules/vue'),
}
async function write(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, value)
}
async function configure(dir, config) {
  await write(
    join(dir, 'ikaros.config.mjs'),
    'export default ' + JSON.stringify(config),
  )
}
async function makeProject(dir, name, { vue2 = false } = {}) {
  const vue = vue2
    ? join(repo, 'examples/vue2.7/node_modules/vue')
    : packages.vue
  const requiredVersion = vue2 ? '^2.7.0' : '^3.5.0'
  for (const [pkg, target] of Object.entries({ ...packages, vue })) {
    const link = join(dir, 'node_modules', pkg)
    await mkdir(dirname(link), { recursive: true })
    await symlink(await realpath(target), link, 'junction')
  }
  await write(
    join(dir, 'package.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      dependencies: { vue: requiredVersion },
    }),
  )
  await mkdir(join(dir, 'env'))
  await write(join(dir, 'index.html'), html)
  await write(
    join(dir, 'shared.json'),
    JSON.stringify({
      schemaVersion: 1,
      contractName: 'fixture-contract',
      contractVersion: '1.0.0',
      shared: { vue: { singleton: true, requiredVersion } },
    }),
  )
}
async function verifyDelivery(dist, buildVersion) {
  const report = JSON.parse(
    await readFile(join(dist, 'federation-delivery.json'), 'utf8'),
  )
  const index = await readFile(join(dist, 'remotes-manifest.json'))
  const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
  assert.equal(report.indexSha256, sha256(index))
  assert.equal(report.strictVersionCheck, 'error')
  const [remote] = report.remotes
  assert.equal(remote.buildVersion, buildVersion)
  assert.deepEqual(JSON.parse(index.toString()), [
    { name: remote.name, entry: remote.entry },
  ])
  assert.deepEqual(remote.shared.find(({ name }) => name === 'vue').checks, {
    remoteVersion: 'match',
    hostVersion: 'match',
    singleton: 'match',
  })
  for (const file of remote.files) {
    const bytes = await readFile(join(dist, 'remotes', remote.name, file.path))
    assert.equal(file.bytes, bytes.length)
    assert.equal(file.sha256, sha256(bytes))
  }
}
function cli(cwd, args) {
  const child = fork(join(core, 'bin.mjs'), args, {
    cwd,
    silent: true,
    execArgv: [],
  })
  let output = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      output += data
    })
  return {
    child,
    result: once(child, 'exit').then(([code]) => ({ code, output })),
    output: () => output,
  }
}
async function build(dir, ...args) {
  const { code, output } = await cli(dir, ['build', ...args]).result
  assert.equal(code, 0, output)
}
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
async function stop(server) {
  const closing = new Promise((done) => server.close(done))
  server.closeAllConnections()
  await closing
}
async function devRemote(t, dir, config) {
  const probe = createServer()
  const port = await listen(probe)
  await stop(probe)
  await configure(dir, { ...config, dev: { port } })
  const session = cli(dir, ['server'])
  t.after(async () => {
    const child = session.child
    if (child.exitCode !== null || child.signalCode) return
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    try {
      await session.result
    } finally {
      clearTimeout(timer)
    }
  })
  const entry = 'http://127.0.0.1:' + port + '/mf-manifest.json'
  for (let i = 0; i < 120; i++) {
    if (session.child.exitCode !== null) throw new Error(session.output())
    try {
      const response = await fetch(entry, { signal: AbortSignal.timeout(800) })
      if (response.ok && (await response.json()).name === 'catalog')
        return entry
    } catch {}
    await delay(100)
  }
  throw new Error('Local remote did not become ready. ' + session.output())
}
async function serve(t, dist) {
  const requests = []
  let override
  let indexRedirect
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.json': 'application/json',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
  }
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    requests.push(path)
    if (path === '/suite/remotes-manifest.json' && indexRedirect) {
      res.writeHead(302, { location: indexRedirect }).end()
      return
    }
    const relative =
      path === '/suite/orders/detail'
        ? 'index.html'
        : path.slice('/suite/'.length)
    const file = resolve(dist, relative)
    try {
      if (!path.startsWith('/suite/') || !file.startsWith(dist + sep))
        throw new Error('missing')
      let contents = await readFile(file)
      if (relative === 'index.html' && override) {
        contents = contents
          .toString()
          .replace(
            '</head>',
            '<meta name="catalog-dev" content="' + override + '"></head>',
          )
      }
      res.writeHead(200, {
        'content-type': types[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store',
      })
      res.end(contents)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  const port = await listen(server)
  t.after(() => stop(server))
  return {
    url: 'http://127.0.0.1:' + port + '/suite/orders/detail',
    requests,
    redirectIndexTo(path) {
      indexRedirect = path
    },
    useLocal(entry) {
      override = entry
    },
  }
}
async function readResult(page) {
  try {
    await page.waitForFunction(
      () => {
        const result = document.querySelector('#result')
        return result && result.textContent !== 'pending'
      },
      null,
      { timeout: 12000 },
    )
  } catch (cause) {
    const errors = (await page.pageErrors()).map((error) => error.message)
    const consoleErrors = (await page.consoleMessages())
      .filter((message) => message.type() === 'error')
      .map((message) => message.text())
    const resources = await page.evaluate(() =>
      performance.getEntriesByType('resource').map((entry) => entry.name),
    )
    throw new Error(
      JSON.stringify({ url: page.url(), errors, consoleErrors, resources }),
      { cause },
    )
  }
  return page.locator('#result').textContent()
}

test('strict version checks allow a local shared provider without a range', async (t) => {
  const host = await realpath(
    await mkdtemp(join(tmpdir(), 'ikaros-local-share-')),
  )
  t.after(() => rm(host, { recursive: true, force: true }))
  await makeProject(host, 'local-share')
  await write(join(host, 'src/index.js'), "import('./bootstrap.js')")
  await write(
    join(host, 'src/shared.ts'),
    "export const label = 'local-provider'",
  )
  await write(
    join(host, 'src/bootstrap.js'),
    "import { label } from 'shared-ui'; document.querySelector('#result').textContent = label",
  )
  await configure(host, {
    output: { base: '/suite/' },
    federation: {
      name: 'shell',
      strictVersionCheck: 'error',
      shared: {
        'shared-ui': { import: './src/shared.ts', requiredVersion: false },
      },
    },
  })
  await build(host)
  const site = await serve(t, join(host, 'dist'))
  const browser = await chromium.launch({
    executablePath: process.env.IKAROS_CHROMIUM_PATH || undefined,
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.goto(site.url)
  assert.equal(await readResult(page), 'local-provider')
})

test(
  'independent Host and Remote build, share Vue, move with a deployment index and switch to a local dev server',
  { timeout: 120000 },
  async (t) => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), 'ikaros-federation-browser-')),
    )
    t.after(() => rm(root, { recursive: true, force: true }))
    const remote = join(root, 'remote')
    const host = join(root, 'host')
    await Promise.all([
      makeProject(remote, 'remote-fixture'),
      makeProject(host, 'host-fixture'),
    ])
    await cp(join(fixtures, 'remote'), join(remote, 'src'), { recursive: true })
    await write(join(remote, 'src/index.js'), '')
    const remoteConfig = {
      federation: {
        name: 'catalog',
        role: 'remote',
        exposes: { './probe': './src/probe.js' },
        dts: false,
        sharedContract: { file: 'shared.json' },
      },
    }
    await configure(remote, remoteConfig)
    await build(remote)
    await cp(join(remote, 'dist'), join(root, 'release'), { recursive: true })
    await t.test(
      'a plan hook can add consumption and set the emitted Remote public path',
      async () => {
        const dual = join(root, 'dual')
        await makeProject(dual, 'dual-fixture')
        await write(join(dual, 'src/index.js'), '')
        await write(join(dual, 'src/panel.js'), 'export default 42')
        await write(
          join(dual, 'ikaros.config.mjs'),
          `export default {
        federation: { name: 'catalog', exposes: { './Panel': './src/panel.js' } },
        plugins: [{
          name: 'mount-catalog',
          setup(api) {
            api.modifyBuildPlan(p => ({
              ...p,
              output: { ...p.output, base: '/suite/' },
              federation: { ...p.federation, remotes: { shop: 'shop@/suite/shop/mf-manifest.json' } }
            }))
          }
        }]
      }`,
        )
        await build(dual)
        const manifest = JSON.parse(
          await readFile(join(dual, 'dist/mf-manifest.json'), 'utf8'),
        )
        assert.equal(manifest.metaData.publicPath, '/suite/')
      },
    )
    await t.test(
      'delivery resolves directories and packages from the final plan context',
      async () => {
        const outer = join(root, 'context-host')
        const nested = join(outer, 'nested')
        for (const [dir, name] of [
          [outer, 'outer'],
          [nested, 'nested'],
        ]) {
          await makeProject(dir, name)
          await write(join(dir, 'src/index.js'), '')
          const pkg = join(dir, 'node_modules/catalog-release')
          await write(
            join(pkg, 'package.json'),
            JSON.stringify({
              name: 'catalog-release',
              exports: { './mf-manifest.json': './dist/mf-manifest.json' },
            }),
          )
          await cp(join(root, 'release'), join(pkg, 'dist'), {
            recursive: true,
          })
          await write(join(pkg, 'dist/origin.txt'), name)
        }
        for (const from of [
          { dir: './node_modules/catalog-release/dist' },
          { package: 'catalog-release' },
        ]) {
          await write(
            join(outer, 'ikaros.config.mjs'),
            `export default {
          federation: { name: 'shell', bundleRemotes: [{ name: 'catalog', from: ${JSON.stringify(from)} }] },
          plugins: [{
            name: 'switch-project',
            setup(api) {
              api.modifyBuildPlan(p => ({ ...p, context: ${JSON.stringify(nested)} }))
            }
          }]
        }`,
          )
          await build(outer)
          assert.equal(
            await readFile(
              join(nested, 'dist/remotes/catalog/origin.txt'),
              'utf8',
            ),
            'nested',
          )
        }
      },
    )
    await cp(join(fixtures, 'host'), join(host, 'src'), { recursive: true })
    await write(join(host, 'src/index.js'), "import('./bootstrap.js')")
    const hostConfig = {
      output: { base: '/suite/' },
      federation: {
        name: 'shell',
        role: 'host',
        dts: false,
        sharedContract: { file: 'shared.json' },
        strictVersionCheck: 'error',
        bundleRemotes: [{ name: 'catalog', from: { dir: '../release' } }],
      },
    }
    await configure(host, hostConfig)
    await build(host)
    const dist = join(host, 'dist')
    await verifyDelivery(dist, '1.0.0')
    await t.test(
      'a Vue 3 Host rejects an independently built Vue 2 Remote before publishing the index',
      async () => {
        const legacy = join(root, 'legacy')
        const staging = join(root, 'staging')
        await makeProject(legacy, 'legacy-release', { vue2: true })
        await write(join(legacy, 'src/index.js'), '')
        await write(
          join(legacy, 'src/probe.js'),
          "export { ref as sharedRef } from 'vue'",
        )
        await configure(legacy, remoteConfig)
        await build(legacy)
        await makeProject(staging, 'staging')
        await write(join(staging, 'src/index.js'), '')
        await configure(staging, {
          federation: {
            ...hostConfig.federation,
            bundleRemotes: [
              { name: 'catalog', from: { dir: '../legacy/dist' } },
            ],
          },
        })
        const result = await cli(staging, ['build']).result
        assert.equal(result.code, 1, result.output)
        assert.match(
          result.output,
          /Remote version 2\.7\.\d+ does not satisfy Host requiredVersion \^3\.5\.0/,
        )
        assert.match(
          result.output,
          /Host version 3\.\d+\.\d+ does not satisfy Remote requiredVersion \^2\.7\.0/,
        )
        await assert.rejects(
          readFile(join(staging, 'dist/remotes-manifest.json')),
          { code: 'ENOENT' },
        )
      },
    )
    const site = await serve(t, dist)
    const browser = await chromium.launch({
      executablePath: process.env.IKAROS_CHROMIUM_PATH || undefined,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    const errors = []
    const external = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).hostname === '127.0.0.1')
        return route.continue()
      external.push(route.request().url())
      return route.abort()
    })
    await page.goto(site.url)
    assert.equal(await readResult(page), 'local-code|local-style|same-vue')
    assert(site.requests.includes('/suite/remotes/catalog/mf-manifest.json'))
    assert(site.requests.includes('/suite/remotes/catalog/remoteEntry.js'))
    assert(
      site.requests.some(
        (p) => p.startsWith('/suite/remotes/catalog/') && p.endsWith('.css'),
      ),
    )
    assert(!site.requests.includes('/suite/mf-manifest.json'))
    assert.deepEqual(errors, [])

    await write(join(remote, 'src/lazy.js'), "export const value='edited-code'")
    await write(
      join(remote, 'src/color.css'),
      ':root { --catalog-css: edited-style }',
    )
    await t.test(
      'a redirected index selects a second release without rebuilding the Host',
      async () => {
        const metadata = join(remote, 'package.json')
        const pkg = JSON.parse(await readFile(metadata, 'utf8'))
        await write(metadata, JSON.stringify({ ...pkg, version: '1.1.0' }))
        await build(remote)
        // Build a new delivery independently. The running Host must stay on
        // the original build, and the report must match the new Remote bytes.
        const publisher = join(root, 'publisher')
        await makeProject(publisher, 'publisher')
        await write(join(publisher, 'src/index.js'), '')
        await configure(publisher, {
          federation: {
            ...hostConfig.federation,
            bundleRemotes: [
              { name: 'catalog', from: { dir: '../remote/dist' } },
            ],
          },
        })
        await build(publisher)
        const release = join(dist, 'releases/next')
        for (const file of [
          'remotes',
          'federation-delivery.json',
          'remotes-manifest.json',
        ]) {
          await cp(join(publisher, 'dist', file), join(release, file), {
            recursive: true,
          })
        }
        await verifyDelivery(release, '1.1.0')
        site.redirectIndexTo('/suite/releases/next/remotes-manifest.json')
        await page.reload()
        assert.equal(
          await readResult(page),
          'edited-code|edited-style|same-vue',
        )
        assert(
          site.requests.includes(
            '/suite/releases/next/remotes/catalog/remoteEntry.js',
          ),
        )
        site.redirectIndexTo(undefined)
      },
    )
    const localEntry = await devRemote(t, remote, remoteConfig)
    const localRequests = []
    page.on('response', (response) => {
      if (new URL(response.url()).origin === new URL(localEntry).origin)
        localRequests.push(response.url())
    })
    site.useLocal(localEntry)
    await page.reload()
    assert.equal(await readResult(page), 'edited-code|edited-style|same-vue')
    assert(localRequests.includes(localEntry))
    assert(localRequests.some((url) => url.endsWith('.css')))
    assert.deepEqual(external, [])
    assert.deepEqual(errors, [])
    site.useLocal(undefined)

    await t.test(
      'static binding with the mount prefix loads the same producer and missing async bootstrap fails at runtime',
      async () => {
        await configure(host, {
          ...hostConfig,
          federation: {
            ...hostConfig.federation,
            remotes: {
              catalog: 'catalog@/suite/remotes/catalog/mf-manifest.json',
            },
          },
        })
        await write(
          join(host, 'src/bootstrap.js'),
          `import { ref } from 'vue'
      import('catalog/probe').then(async m => {
        document.querySelector('#result').textContent=(await m.read())+'|'+(ref===m.sharedRef)
      })`,
        )
        await build(host)
        site.requests.length = 0
        await page.reload()
        assert.equal(await readResult(page), 'local-code|true')
        assert(!site.requests.includes('/suite/remotes-manifest.json'))
        await write(join(host, 'src/index.js'), "import './bootstrap.js'")
        await build(host)
        const failure = page.waitForEvent(
          'pageerror',
          (error) => error.message.includes('RUNTIME-006'),
          { timeout: 10000 },
        )
        await Promise.all([failure, page.reload()])
      },
    )

    await t.test(
      'desktop delivery protects hot-update outputs before cleaning',
      async () => {
        await symlink(
          join(repo, 'packages/platforms/desktop-client'),
          join(host, 'node_modules/@ikaros-cli/ikaros-platform-desktop-client'),
          'junction',
        )
        await write(
          join(host, 'src/main/index.ts'),
          `import {app,BrowserWindow} from 'electron'
      let mainWindow
      app.whenReady().then(()=>{ mainWindow=new BrowserWindow({show:false}); mainWindow.loadURL(process.env.IKAROS_TEST_URL) })`,
        )
        await write(join(host, 'src/preload/index.ts'), '')
        await write(join(host, 'src/renderer/index.html'), html)
        await write(
          join(host, 'src/renderer/index.js'),
          "import('./bootstrap.js')",
        )
        await cp(
          join(fixtures, 'host/bootstrap.js'),
          join(host, 'src/renderer/bootstrap.js'),
        )
        const resources = join(host, 'build/resources')
        const desktopConfig = {
          ...hostConfig,
          electron: { build: { outDir: 'desktop', hotReload: true } },
        }
        for (const conflict of ['dist', 'package.json']) {
          const source =
            conflict === 'dist'
              ? join(resources, 'dist/stored')
              : join(resources, 'stored')
          await cp(join(root, 'release'), source, { recursive: true })
          const manifest = join(source, 'mf-manifest.json')
          const original = await readFile(manifest)
          if (conflict === 'package.json') {
            await symlink(manifest, join(resources, conflict), 'file')
          }
          await configure(host, {
            ...desktopConfig,
            federation: {
              ...hostConfig.federation,
              bundleRemotes: [{ name: 'catalog', from: { dir: source } }],
            },
          })
          const { code, output } = await cli(host, [
            'build',
            '--platform',
            'desktopClient',
          ]).result
          assert.equal(code, 1, output)
          assert(
            output.includes(
              'overlaps build output "' + join(resources, conflict) + '"',
            ),
            output,
          )
          assert.deepEqual(await readFile(manifest), original)
        }
        await rm(join(resources, 'package.json'))
        await configure(host, desktopConfig)
        await build(host, '--platform', 'desktopClient')
        const copied = join(resources, 'dist/renderer/remotes-manifest.json')
        assert.deepEqual(
          await readFile(copied),
          await readFile(join(host, 'desktop/renderer/remotes-manifest.json')),
        )
      },
    )

    await t.test(
      'Electron HTTP renderer loads delivered JS, CSS and a shared Vue instance',
      {
        skip:
          !process.env.IKAROS_ELECTRON_PATH &&
          'Set IKAROS_ELECTRON_PATH to run the desktop window',
      },
      async () => {
        const desktop = await serve(t, join(host, 'desktop/renderer'))
        const app = await electron.launch({
          executablePath: process.env.IKAROS_ELECTRON_PATH,
          args: [join(host, 'desktop/main/main.js')],
          env: { ...process.env, IKAROS_TEST_URL: desktop.url },
          timeout: 20000,
        })
        try {
          assert.equal(
            await readResult(await app.firstWindow()),
            'local-code|local-style|same-vue',
          )
        } finally {
          await app.close()
        }
      },
    )
  },
)
