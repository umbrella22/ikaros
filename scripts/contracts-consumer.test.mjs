import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import {
  cp,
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

const exec = promisify(execFile)
const root = join(import.meta.dirname, '..')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const { packageManager, devDependencies } = await json(
  join(root, 'package.json'),
)
const core = '@ikaros-cli/ikaros'
const vite = '@ikaros-cli/ikaros-bundler-vite'
const desktop = '@ikaros-cli/ikaros-platform-desktop-client'
let app

async function pack(dir) {
  const { stdout } = await exec(
    'pnpm',
    ['pack', '--json', '--pack-destination', app],
    {
      cwd: join(root, 'packages', dir),
    },
  )
  const { name, version, filename } = JSON.parse(stdout)
  assert.match(version, /^4\./, name)
  return [name, 'file:' + filename]
}

async function runPnpm(...args) {
  try {
    await exec('pnpm', args, { cwd: app })
  } catch (error) {
    // Both pnpm install and tsc can write their diagnostics to stdout.
    throw new Error([error.message, error.stdout].join('\n'), { cause: error })
  }
}

before(async () => {
  app = await realpath(await mkdtemp(join(tmpdir(), 'ikaros-contracts-')))
  const packages = await Promise.all(
    [
      'ikaros',
      'adapters/vite',
      'platforms/desktop-client',
      'plugins/react',
      'plugins/vue',
    ].map(pack),
  )
  const plugin = await json(join(root, 'packages/plugins/vue/package.json'))
  const writeManifest = (dir, name, dependencies) =>
    writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        name,
        version: '1.0.0',
        private: true,
        type: 'module',
        packageManager,
        dependencies,
      }),
    )
  await writeManifest(app, 'v4-consumer', {
    ...Object.fromEntries(packages),
    vue: plugin.devDependencies.vue,
    typescript: devDependencies.typescript,
    '@types/node': devDependencies['@types/node'],
  })
  // A v4 CLI at the workspace root must reject an application's old adapters.
  const legacy = join(app, 'legacy')
  await mkdir(legacy)
  await writeManifest(legacy, 'v3-app', {
    [core]: '3.5.0',
    [vite]: '3.5.0',
    [desktop]: '3.5.0',
  })
  await writeFile(
    join(legacy, 'ikaros.config.mjs'),
    "export default {bundle: {adapter: 'vite'}}",
  )
  await writeFile(
    join(app, 'pnpm-workspace.yaml'),
    'packages: [legacy]\nhoist: false\nstrictPeerDependencies: true\n',
  )
  await runPnpm(
    'install',
    '--ignore-scripts',
    '--prefer-offline',
    '--no-frozen-lockfile',
  )
  await cp(join(import.meta.dirname, 'fixtures/contracts-consumer'), app, {
    recursive: true,
  })
})
after(async () => {
  if (app) await rm(app, { recursive: true, force: true })
})

const inspect = (cwd, platform) =>
  exec(
    process.execPath,
    [
      join(app, 'node_modules', core, 'bin.mjs'),
      'inspect',
      '--platform',
      platform,
      '-o',
      'report.json',
    ],
    { cwd },
  )

describe('packed v4 contracts', { timeout: 180_000 }, () => {
  test('a strict ESM TypeScript consumer can use the public entrypoints', async () => {
    await runPnpm(
      'exec',
      'tsc',
      '--noEmit',
      '--strict',
      '--module',
      'nodenext',
      '--target',
      'esnext',
      '--types',
      'node',
      'ikaros.config.ts',
      'inspect.mts',
    )
  })

  test('native ESM consumers can inspect an application in memory', async () => {
    await exec(process.execPath, ['inspect.mts'], { cwd: app })
  })

  test('CLI inspect serializes the final plan for each desktop target', async () => {
    await inspect(app, 'desktopClient')
    const report = await json(join(app, 'report.json'))
    assert.equal(report.schemaVersion, 1)
    assert.equal('bundlerConfig' in report, false)
    const { diagnostics, buildPlans, bundlerConfigs } = report
    assert.equal('bundlerPluginNames' in diagnostics, false)
    assert.deepEqual(diagnostics.planBundlers, {
      'electron-main': 'rspack',
      'electron-preload': 'rspack',
      'electron-renderer': 'vite',
    })
    assert.deepEqual(
      buildPlans.map(({ id }) => id).sort(),
      Object.keys(diagnostics.planBundlers).sort(),
    )
    for (const plan of buildPlans) {
      const { id } = plan
      assert.equal(plan.bundler, diagnostics.planBundlers[id])
      assert.equal(plan.app.target, 'mobile')
      assert.equal(plan.log.level, 'quiet')
      assert.ok(bundlerConfigs[id])
      assert.ok(Array.isArray(diagnostics.planBundlerPluginNames[id]))
      assert.deepEqual(diagnostics.planCapabilities[id], plan.capabilities)
      assert.deepEqual(diagnostics.planDiagnostics[id], plan.diagnostics)
      assert.deepEqual(diagnostics.planProvenance[id], plan.provenance)
      assert.ok(
        diagnostics.pluginTraces.some(
          (trace) =>
            trace.plugin === 'packed-consumer' &&
            trace.hook === 'modifyBuildPlan' &&
            trace.target === id,
        ),
      )
    }
    assert.equal(bundlerConfigs['electron-renderer'].build.sourcemap, true)
    assert.equal(bundlerConfigs['electron-renderer'].logLevel, 'error')
  })

  for (const [platform, pkg] of [
    ['web', vite],
    ['desktopClient', desktop],
  ]) {
    test('v4 CLI rejects ' + pkg + '@3.5.0 from the application', async () => {
      await assert.rejects(inspect(join(app, 'legacy'), platform), (error) => {
        assert.equal(error.code, 1)
        assert.ok(error.stderr.includes(pkg), error.stderr)
        assert.match(error.stderr, /需要 v4 .*接口/)
        return true
      })
    })
  }
})
