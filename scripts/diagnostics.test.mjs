import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Rstest runs separately from the workspace. Only the application's own
// Rspack and Rsdoctor installations should participate in the build.
const { test, expect } = globalThis
const run = promisify(execFile)
const core = join(process.cwd(), 'packages/ikaros')
async function withApp(config, verify) {
  const cwd = await mkdtemp(join(core, '.diagnostics-'))
  const write = (name, data) => writeFile(join(cwd, name), data)
  const env = { ...process.env, CI: 'true', RSDOCTOR_OUTPUT: 'json' }
  delete env.RSTEST
  const cli = (...args) =>
    run(process.execPath, [join(core, 'bin.mjs'), ...args], {
      cwd,
      env,
      timeout: 30000,
    })
  const inspect = async (...args) =>
    JSON.parse((await cli('inspect', ...args)).stdout)
  try {
    await write('package.json', '{"name":"diagnostics-app","version":"1.0.0"}')
    await write('ikaros.config.mjs', config)
    await verify({ cwd, cli, inspect, write })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

test('an explanation follows actual changes through all five hooks', async () => {
  await withApp(
    `export default {
    output: {base: '/site/'},
    plugins: [{name: 'deploy', setup(api) {
      api.modifyIkarosConfig(config => ({...config, output: {...config.output, base: '/user/'}}))
      api.modifyNormalizedConfig(config => {config.base = '/normalized/'})
      api.modifyBuildPlans(plans => {plans[0].output.base = '/group/'})
      api.modifyBuildPlan(plan => ({...plan, output: {...plan.output, base: '/suite/'}}))
      api.modifyRspackConfig(config => {config.output.publicPath = '/cdn/'})
    }}]
  }`,
    async ({ cwd, inspect }) => {
      const {
        plans: [web],
        ...field
      } = await inspect('--explain', 'output.base')
      expect(field).toEqual({
        schemaVersion: 1,
        field: 'output.base',
        defaultValue: '/',
        userValue: '/site/',
        normalizedValue: '/normalized/',
        normalizedSource: 'plugin.modifyNormalizedConfig',
        reason: expect.stringContaining('modifyNormalizedConfig'),
      })
      expect(
        web.changes.map(({ hook, plugin, before, after }) => [
          hook,
          plugin,
          before,
          after,
        ]),
      ).toEqual([
        ['modifyIkarosConfig', 'deploy', '/site/', '/user/'],
        ['modifyNormalizedConfig', 'deploy', '/user/', '/normalized/'],
        ['modifyBuildPlans', 'deploy', '/normalized/', '/group/'],
        ['modifyBuildPlan', 'deploy', '/group/', '/suite/'],
        ['modifyRspackConfig', 'deploy', '/suite/', '/cdn/'],
      ])
      expect(web.finalValue).toBe('/suite/')
      expect(web.mapping).toEqual({ path: 'output.publicPath', value: '/cdn/' })
      expect(existsSync(join(cwd, 'dist'))).toBe(false)
      expect(existsSync(join(cwd, 'ikaros.inspect.json'))).toBe(false)
    },
  )
}, 30000)

test('mode comparison isolates dotenv values and redacts all output paths', async () => {
  await withApp(
    `export default ({env}) => ({
    output:{base:'/' + env.IKAROS_FIXTURE + '/'},
    plugins:[{name: env.IKAROS_FIXTURE,setup(api){
      api.modifyBuildPlan(plan => {
        plan.id = 'client'
        plan.source.define[env.IKAROS_FIXTURE] = JSON.stringify(env.IKAROS_FIXTURE)
      })
    }}],
  })`,
    async ({ cwd, inspect, cli, write }) => {
      await mkdir(join(cwd, 'env'))
      await write('env/.env.dev', 'IKAROS_FIXTURE=secret-alpha')
      await write('env/.env.prod', 'IKAROS_FIXTURE=secret-beta')
      const diff = await inspect('--diff', 'dev', 'prod')
      expect(diff.changes).toContainEqual({
        path: 'buildPlans.client.output.base',
        kind: 'changed',
        before: '/secret-alpha/',
        after: '/secret-beta/',
      })
      const summary = await inspect('--diff', 'dev', 'prod', '--redact')
      expect(summary.changes).toContainEqual({
        path: 'buildPlans.plan-1.output.base',
        kind: 'changed',
      })
      const explanation = await inspect(
        '--mode',
        'dev',
        '--explain',
        'output.base',
        '--redact',
      )
      await cli(
        'inspect',
        '--mode',
        'prod',
        '--redact',
        '-o',
        'private/summary.json',
      )
      const file = await readFile(join(cwd, 'private/summary.json'), 'utf8')
      expect(JSON.parse(file).redacted).toBe(true)
      expect(JSON.stringify([file, summary, explanation])).not.toMatch(
        /secret-|IKAROS_FIXTURE|\.diagnostics-/,
      )
      expect(existsSync(join(cwd, 'ikaros.inspect.json'))).toBe(false)
    },
  )
}, 45000)

test('inspect identifies Rsdoctor and a real build emits a matching asset graph', async () => {
  await withApp(
    'export default {output: {report: true}}',
    async ({ cwd, cli, inspect, write }) => {
      await mkdir(join(cwd, 'src'))
      await write('src/index.js', "document.body.textContent='REPORT_OK'")
      await write('index.html', '<!doctype html><body></body>')
      const report = await inspect('--explain', 'output.report')
      expect(report.plans[0].reportPlugin).toBe('RsdoctorRspackPlugin')
      expect(existsSync(join(cwd, 'dist'))).toBe(false)
      await cli('build')
      const { data } = JSON.parse(
        await readFile(join(cwd, 'dist/rsdoctor-data.json'), 'utf8'),
      )
      const script = data.chunkGraph.assets.find((asset) =>
        asset.path.endsWith('.js'),
      )
      expect(script.size).toBeGreaterThan(0)
      expect((await readFile(join(cwd, 'dist', script.path))).length).toBe(
        script.size,
      )
    },
  )
}, 45000)
