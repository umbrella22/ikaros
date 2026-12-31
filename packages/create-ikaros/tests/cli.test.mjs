import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const cli = join(import.meta.dirname, '../dist/index.mjs')
const read = (dir, name) => readFile(join(dir, name), 'utf8')
const manifest = async (dir) => JSON.parse(await read(dir, 'package.json'))

async function setup(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'create-ikaros-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  return {
    cwd,
    create: (...args) =>
      run(process.execPath, [cli, ...args], { cwd, timeout: 5000 }),
  }
}

for (const framework of ['vanilla', 'vue', 'react']) {
  for (const ts of [false, true]) {
    const template = framework + (ts ? '-ts' : '')
    test(`creates an independent ${template} project`, async (t) => {
      const { cwd, create } = await setup(t)
      const { stdout } = await create('apps/My App', '--template', template)
      assert.match(stdout, /cd .*My App/)
      assert.match(stdout, /npm install\s+npm run dev/)
      const dir = join(cwd, 'apps/My App')
      const pkg = await manifest(dir)
      assert.equal(pkg.name, 'my-app')
      assert.ok(pkg.private)
      assert.equal(pkg.scripts.dev, 'ikaros server')
      assert.equal(pkg.scripts.build, 'ikaros build')
      assert.equal(pkg.scripts.inspect, 'ikaros inspect --redact')
      assert.equal(pkg.devDependencies['@ikaros-cli/ikaros'], '^4.0.0')
      assert.doesNotMatch(JSON.stringify(pkg), /workspace:|file:|link:/)
      assert.equal(Boolean(pkg.scripts.typecheck), ts)
      assert.equal(Boolean(pkg.devDependencies.typescript), ts)
      assert.equal((await readdir(dir)).includes('tsconfig.json'), ts)
      const config = await read(
        dir,
        ts ? 'ikaros.config.ts' : 'ikaros.config.mjs',
      )
      for (const name of ['vue', 'react']) {
        const plugin = '@ikaros-cli/plugin-' + name
        assert.equal(Boolean(pkg.dependencies?.[name]), name === framework)
        assert.equal(Boolean(pkg.devDependencies[plugin]), name === framework)
        assert.equal(config.includes(plugin), name === framework)
      }
      const ext = (ts ? 'ts' : 'js') + (framework === 'react' ? 'x' : '')
      const entry = await read(dir, 'src/index.' + ext)
      assert.match(entry, /style\.css/)
      if (framework === 'vue') {
        const app = await read(dir, 'src/App.vue')
        assert.equal(app.includes('lang="ts"'), ts)
      }
      if (framework === 'react') await read(dir, 'src/App.' + ext)
      assert.match(await read(dir, '.gitignore'), /node_modules/)
      await read(dir, 'env/.env')
    })
  }
}

test('help, version and invalid flags make no changes', async (t) => {
  const { cwd, create } = await setup(t)
  assert.match((await create('--help')).stdout, /vue-ts/)
  assert.equal(
    (await create('-v')).stdout.trim(),
    (await manifest(join(cli, '../..'))).version,
  )
  for (const args of [
    ['app', '-t', 'typo'],
    ['app', '--template'],
    ['app', '--force'],
    ['one', 'two'],
    [' '],
  ]) {
    await assert.rejects(create(...args), { code: 1 })
  }
  assert.deepEqual(await readdir(cwd), [])
})

test('defaults to vanilla-ts when prompts are disabled', async (t) => {
  const { cwd, create } = await setup(t)
  await create('--no-interactive')
  await read(cwd, 'ikaros-app/src/index.ts')
})

test('preserves .git, accepts dot and refuses a second write', async (t) => {
  const { cwd, create } = await setup(t)
  await mkdir(join(cwd, '.git'))
  await writeFile(join(cwd, '.git/HEAD'), 'keep')
  const { stdout } = await create('.', '-t', 'react')
  assert.doesNotMatch(stdout, /cd /)
  await assert.rejects(create('.', '-t', 'vue'), /非空/)
  assert.equal(await read(cwd, '.git/HEAD'), 'keep')
  assert.ok((await manifest(cwd)).dependencies.react)
})

test('refuses nonempty directories, files and symbolic links without deleting anything', async (t) => {
  const { cwd, create } = await setup(t)
  await writeFile(join(cwd, '.env'), 'keep')
  await mkdir(join(cwd, 'target'))
  await symlink(join(cwd, 'target'), join(cwd, 'link'), 'junction')
  for (const path of ['.', '.env', 'link']) {
    await assert.rejects(create(path, '-t', 'vue-ts'), { code: 1 })
  }
  assert.equal(await read(cwd, '.env'), 'keep')
  assert.deepEqual(await readdir(join(cwd, 'target')), [])
})
