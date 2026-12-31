import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { inspectConfig } from '../../src/node/inspect/inspect-config'
import {
  diffInspectReports,
  redactInspectReport,
} from '../../src/node/inspect/reports'
import { serializeConfig } from '../../src/node/inspect/serialize-config'

let context: string
const write = (config: string) =>
  writeFile(join(context, 'ikaros.config.mjs'), 'export default ' + config)
const inspect = (explain?: string, mode?: string) =>
  inspectConfig({
    context,
    options: { platform: 'web', mode },
    explain,
  })

beforeEach(async () => {
  context = await mkdtemp(join(tmpdir(), 'ikaros-report-'))
  await writeFile(
    join(context, 'package.json'),
    '{"name":"test-app","version":"1.0.0"}',
  )
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(context, { recursive: true, force: true })
})

it.each([
  "config.output.base = '/suite/'; return config",
  "return {...config, output:{...config.output,base:'/suite/'}}",
])('attributes first-stage changes, including %s', async (body) => {
  await write(`{app:{}, output:{}, plugins:[{name:'deploy',setup(api){
    api.modifyIkarosConfig(config => { ${body} })
  }}]}`)
  const report = await inspect('output.base')
  expect(report.diagnostics.resolution.target.source).toBe('default.app.target')
  expect(report.diagnostics.resolution.base).toMatchObject({
    source: 'plugin.modifyIkarosConfig',
    value: '/suite/',
  })
  expect(report.explanation?.plans[0].changes).toEqual([
    {
      hook: 'modifyIkarosConfig',
      plugin: 'deploy',
      path: 'output.base',
      before: '[Undefined]',
      after: '/suite/',
    },
  ])
  expect((await inspect('output.sourceMap')).explanation).toMatchObject({
    defaultValue: false,
    userValue: '[Undefined]',
    normalizedValue: false,
  })
})

it.each([
  "plans[0].id = 'client'",
  "return plans.map(plan => ({ ...plan, id: 'client' }))",
])(
  'keeps the platform value and actual author through a batch rename: %s',
  async (rename) => {
    await write(`{ plugins: [
    {name: 'deploy', setup(api) { api.modifyBuildPlans(plans => {plans[0].output.base = '/suite/'}) }},
    {name: 'rename', setup(api) { api.modifyBuildPlans(plans => { ${rename} }) }},
  ]}`)
    const { explanation } = await inspect('output.base')
    expect(explanation?.plans[0]).toMatchObject({
      id: 'client',
      platformValue: '/',
      finalValue: '/suite/',
      changes: [{ plugin: 'deploy', before: '/', after: '/suite/' }],
    })
  },
)

it('keeps histories separate when a batch swaps ids and reorders plans', async () => {
  await write(`{plugins: [{name: 'split', setup(api) {
    api.modifyBuildPlans(([plan]) => ['a','b'].map(id => ({...plan, id, output:{...plan.output,base:'/'+id+'/'}})))
  }}, {name:'swap', setup(api) {
    api.modifyBuildPlans(plans => { plans[0].id = 'b'; plans[1].id = 'a'; plans.reverse() })
  }}]}`)
  const { explanation } = await inspect('output.base')
  expect(explanation?.plans).toMatchObject([
    { id: 'a', changes: [{ plugin: 'split', after: '/b/' }] },
    { id: 'b', changes: [{ plugin: 'split', after: '/a/' }] },
  ])
})

it('keeps plan histories separate across replacements and multiple renames', async () => {
  await write(`{ plugins: [
    {name:'fan-out', setup(api){
      api.modifyBuildPlans(([plan]) => ['alpha','beta'].map(id => ({...plan,id,output:{...plan.output,base:'/'+id+'/'}})))
      api.modifyBuildPlan(plan => {plan.id += '-tmp'; plan.output.base += 'stage/'})
    }},
    {name:'rename',setup(api){
      api.modifyBuildPlan(plan => ({ ...plan, id: plan.id === 'alpha-tmp' ? 'beta' : 'alpha', output: {...plan.output,base: plan.output.base + 'final/'}}))
      api.modifyRspackConfig((config,{plan}) => {config.output.publicPath = '/'+plan.id+'/cdn/'})
    }},
  ]}`)
  const { explanation } = await inspect('output.base')
  expect(explanation?.plans).toHaveLength(2)
  for (const [index, origin] of ['alpha', 'beta'].entries()) {
    const plan = explanation!.plans[index]
    expect(plan.id).toBe(index ? 'alpha' : 'beta')
    expect(plan.changes.map((change) => change.after)).toEqual([
      `/${origin}/`,
      `/${origin}/stage/`,
      `/${origin}/stage/final/`,
      `/${plan.id}/cdn/`,
    ])
  }
})

it('captures nested fields before a later hook mutates shared references', async () => {
  await write(`{source:{define:{FLAG:'1'}}, plugins:[{name:'test',setup(api){
    api.modifyNormalizedConfig(config => {config.define.FLAG='2'})
    api.modifyBuildPlan(plan => {plan.source.define.FLAG='3'})
  }}]}`)
  const report = await inspect('source.define.FLAG')
  expect(report.explanation).toMatchObject({
    userValue: '1',
    normalizedValue: '2',
    plans: [
      {
        platformValue: '2',
        finalValue: '3',
        changes: [
          { path: 'define.FLAG', before: '1', after: '2' },
          { path: 'source.define.FLAG', before: '2', after: '3' },
        ],
      },
    ],
  })
  expect(report.normalizedConfig).toMatchObject({ define: { FLAG: '2' } })
  expect(
    (await inspect('pages.index.entry')).explanation?.plans[0].finalValue,
  ).toBe(join(context, 'src/index'))
  expect((await inspect('source.alias.@')).explanation?.normalizedValue).toBe(
    join(context, 'src'),
  )
})

it('reports derived federation paths separately from the requested base', async () => {
  await write(
    `{federation:{name:'remote', exposes:{'./Panel':'./src/panel.js'}}}`,
  )
  const report = await inspect('output.base')
  expect(report.explanation?.plans[0]).toMatchObject({
    finalValue: '/',
    federationPublicPath: 'auto',
    mapping: { path: 'output.publicPath', value: 'auto' },
  })
})

it('uses actual environment sources and cleans up even on invalid field selection', async () => {
  await mkdir(join(context, 'env'))
  await writeFile(
    join(context, 'env/.env'),
    'IKAROS_SHELL_OVERRIDE=file\nIKAROS_TEMP_VALUE=temp',
  )
  vi.stubEnv('IKAROS_SHELL_OVERRIDE', 'shell')
  const report = await inspect('env.IKAROS_SHELL_OVERRIDE', 'release')
  expect(report.explanation?.envSource).toBe('process.env')
  expect(report.explanation?.plans[0].finalValue).toBe('shell')
  expect(report.diagnostics.env.keySources.MODE).toBe('cli')
  expect(report.diagnostics.env.keySources.IKAROS_TEMP_VALUE).toBe(
    join(context, 'env/.env'),
  )
  await expect(inspect('output.typo')).rejects.toThrow(/Unknown inspect field/)
  await expect(inspect('output.__proto__')).rejects.toThrow(
    /Invalid inspect field/,
  )
  expect(process.env.IKAROS_TEMP_VALUE).toBeUndefined()
})

it('ignores native plugin state in plans without hiding plugin names or user data', async () => {
  await write(
    `{bundle:{rspack:{plugins:[{ name:'sample', apply(){}, runId:'a' }]}}}`,
  )
  const before = await inspect()
  const after = structuredClone(before)
  const plan = after.buildPlans[0]
  const options = plan.adapterOptions as {
    rspack: { plugins: { runId: string }[] }
  }
  options.rspack.plugins[0].runId = 'b'
  for (const report of [before, after]) {
    const plugins = [{ runId: report === before ? 'a' : 'b' }]
    report.buildPlans[0].electron = {
      renderer: { plugins },
      main: { plugins },
      preload: { plugins },
    }
    Object.assign(report.buildPlans[0].adapterOptions as object, {
      vite: { plugins, config: { plugins } },
    })
  }
  expect(diffInspectReports(before, after).changes).toEqual([])
  expect(options.rspack.plugins[0].runId).toBe('b')
  after.diagnostics.planBundlerPluginNames.web.push('newPlugin')
  Object.assign(plan.source as object, { define: { plugins: 'public' } })
  const paths = diffInspectReports(before, after).changes.map(
    (item) => item.path,
  )
  expect(paths.some((path) => path.startsWith('bundlerPlugins.web.'))).toBe(
    true,
  )
  expect(
    paths.some((path) => path.startsWith('buildPlans.web.source.define')),
  ).toBe(true)
})

it('compares by plan id and keeps private keys, messages and values out of summaries', async () => {
  await write(`{source:{alias:{privateKey:'/privatePath'}},plugins:[{name:'privatePlugin',setup(api){
    api.modifyBuildPlan(plan => {plan.id='privatePlan';plan.diagnostics.push({level:'warning',source:'user',message:'privateWarning'})})
  }}]}`)
  const before = await inspect()
  const after = structuredClone(before)
  after.buildPlans[0].output = {
    ...(after.buildPlans[0].output as object),
    base: '/privateValue/',
  }
  after.buildPlans.unshift({ ...after.buildPlans[0], id: 'privateSecond' })
  expect(
    diffInspectReports(before, after).changes.map((item) => item.path),
  ).toEqual(['buildPlans.privatePlan.output.base', 'buildPlans.privateSecond'])
  const summary = redactInspectReport(before)
  expect(summary).toMatchObject({ buildPlans: [{ warnings: 1, id: 'plan-1' }] })
  const field = redactInspectReport(await inspect('source.alias.privateKey'))
  const diff = diffInspectReports(before, after, true)
  expect(JSON.stringify([summary, field, diff])).not.toMatch(
    /private|ikaros-report-/,
  )
  expect(diff.changes).toContainEqual({
    path: 'buildPlans.plan-1.output.base',
    kind: 'changed',
  })
})

it('preserves unusual keys and terminates on circular arrays', () => {
  const array: unknown[] = []
  array.push(array)
  expect(serializeConfig(array)).toEqual(['[Circular -> $]'])
  expect(JSON.stringify(serializeConfig({ ['__proto__']: { value: 1 } }))).toBe(
    '{"__proto__":{"value":1}}',
  )
})
