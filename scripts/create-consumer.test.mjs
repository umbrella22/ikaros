import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { glob, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'

const run = promisify(execFile)
const source = join(import.meta.dirname, '../packages/create-ikaros')
const install = ['install', '--prefer-offline', '--no-audit', '--no-fund']
let temp, browser, cli

before(async () => {
  temp = await mkdtemp(join(tmpdir(), 'ikaros-scaffold-'))
  const tarball = join(temp, 'create-ikaros.tgz')
  await run('pnpm', ['pack', '--out', tarball], { cwd: source })
  // Keep the initializer in a sibling directory so apps cannot resolve its dependencies.
  const tool = join(temp, 'tool')
  await run('npm', [...install, '--prefix', tool, tarball], { cwd: temp })
  cli = join(tool, 'node_modules/.bin/create-ikaros')
  browser = await chromium.launch({
    executablePath: process.env.IKAROS_CHROMIUM_PATH || undefined,
  })
})

after(async () => {
  await browser?.close()
  if (temp) await rm(temp, { recursive: true, force: true })
})

async function checkPage(t, dist) {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  const origin = 'http://app.test/'
  const assets = new Map()
  for await (const path of glob('**/*.{html,js,css,svg}', { cwd: dist })) {
    assets.set(new URL(path, origin).href, join(dist, path))
  }
  const missing = []
  await page.route('**/*', (route) => {
    const url = route.request().url()
    const path = assets.get(url)
    if (path) return route.fulfill({ path })
    missing.push(url)
    return route.fulfill({ status: 404 })
  })
  await page.goto(origin + 'index.html')
  const main = page.locator('main')
  const color = () =>
    main.evaluate((el) => getComputedStyle(el).backgroundColor)
  const day = await color()
  await page.getByRole('button', { name: '切换到夜航' }).click()
  await page.getByRole('button', { name: '切换到日间' }).waitFor()
  assert.notEqual(await color(), day)
  assert.deepEqual(missing, [])
  assert.deepEqual(
    (await page.pageErrors()).map((error) => error.message),
    [],
  )
}

describe(
  'packed create-ikaros with published npm dependencies',
  { concurrency: 2, timeout: 300_000 },
  () => {
    for (const template of [
      'vanilla',
      'vanilla-ts',
      'vue',
      'vue-ts',
      'react',
      'react-ts',
    ]) {
      test(template, async (t) => {
        const cwd = join(temp, template)
        await run(cli, [template, '--template', template], { cwd: temp })
        await run('npm', install, { cwd })
        await run('npm', ['run', 'inspect', '--', '-o', 'plan.json'], { cwd })
        const report = JSON.parse(
          await readFile(join(cwd, 'plan.json'), 'utf8'),
        )
        assert.equal(report.redacted, true)
        assert.equal(report.buildPlans[0].bundler, 'rspack')
        assert.equal(report.buildPlans[0].errors, 0)
        if (template.endsWith('-ts'))
          await run('npm', ['run', 'typecheck'], { cwd })
        await run('npm', ['run', 'build'], { cwd })
        await checkPage(t, join(cwd, 'dist'))
      })
    }
  },
)
