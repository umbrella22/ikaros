import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import {
  glob,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const repo = join(import.meta.dirname, '..')
const core = join(repo, 'packages/ikaros')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const { packageManager } = await json(join(repo, 'package.json'))
const { name, devDependencies } = await json(join(core, 'package.json'))
const compilers = ['sass-embedded', 'sass', 'less', 'stylus']
const stylePackages = [
  ...compilers,
  'sass-loader',
  'less-loader',
  'stylus-loader',
]
const styles = {
  css: ['.plain { width: 21px; }', '21px'],
  scss: ['$n: 11px; .from-scss { width: $n * 2; }', '22px', 'sass-embedded'],
  sass: ['$n: 13px\n.from-sass\n  width: $n * 2', '26px', 'sass-embedded'],
  less: ['@n: 19px; .from-less { width: @n * 2; }', '38px', 'less'],
  styl: ['n = 23px\n.from-styl\n  width n * 2', '46px', 'stylus'],
  stylus: ['n = 29px\n.from-stylus\n  width n * 2', '58px', 'stylus'],
}

let temp, tarball
before(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), 'ikaros-consumers-')))
  await run('pnpm', ['pack', '--pack-destination', temp], { cwd: core })
  const file = (await readdir(temp)).find((entry) => entry.endsWith('.tgz'))
  tarball = join(temp, file)
})
after(async () => {
  if (temp) await rm(temp, { recursive: true, force: true })
})

async function install(cwd, manager, dependencies) {
  await writeFile(
    join(cwd, 'package.json'),
    JSON.stringify({
      name: 'style-consumer',
      private: true,
      packageManager,
      devDependencies: { [name]: 'file:' + tarball, ...dependencies },
    }),
  )

  // Check the entire installation, including transitive and auto-installed peers.
  let packages
  const args = ['install', '--ignore-scripts', '--prefer-offline']
  if (manager === 'npm') {
    await run(manager, [...args, '--no-audit', '--no-fund'], { cwd })
    const lock = await json(join(cwd, 'node_modules/.package-lock.json'))
    packages = Object.keys(lock.packages).map((path) => basename(path))
  } else {
    await writeFile(
      join(cwd, 'pnpm-workspace.yaml'),
      'hoist: false\nstrictPeerDependencies: true\nautoInstallPeers: true\n',
    )
    const { stdout, stderr } = await run(
      manager,
      [...args, '--no-frozen-lockfile'],
      { cwd },
    )
    assert.doesNotMatch(stdout + stderr, /Failed to create bin .*[/\\]sass\b/)
    packages = (await readdir(join(cwd, 'node_modules/.pnpm'))).map(
      (dir) => dir.split('@')[0],
    )
  }
  assert.deepEqual(
    stylePackages.filter((pkg) => packages.includes(pkg)),
    Object.keys(dependencies),
  )
}

async function checkConsumer(manager, dependencies) {
  const cwd = await mkdtemp(join(temp, 'app-'))
  await install(cwd, manager, dependencies)
  const requested = Object.keys(dependencies)
  const installed = join(cwd, 'node_modules', name)
  if (!requested.length) {
    assert.ok(!(await readdir(installed)).includes('loaders'))
    const loaders = await readdir(join(installed, 'dist/loaders'))
    for (const file of [
      'missing-style-loader.mjs',
      'sass-loader.mjs',
      'less-loader.mjs',
      'stylus-loader.mjs',
      'stylus-impl.mjs',
      'THIRD-PARTY-NOTICES.txt',
    ]) {
      assert.ok(loaders.includes(file), 'Missing dist/loaders/' + file)
    }
  }
  const cli = (...args) =>
    run(process.execPath, [join(installed, 'bin.mjs'), ...args], { cwd })
  const write = (path, contents) => writeFile(join(cwd, path), contents)
  await mkdir(join(cwd, 'src'))
  await write('index.html', '<html><body></body></html>')
  const imports = []
  const expected = []
  for (const [ext, [source, value, compiler]] of Object.entries(styles)) {
    await write('src/app.' + ext, source)
    if (
      !compiler ||
      requested.includes(compiler) ||
      (compiler === 'sass-embedded' && requested.includes('sass'))
    ) {
      imports.push("import './app." + ext + "'")
      expected.push(value)
    }
  }
  await write('src/index.js', imports.join('\n'))
  async function check(sass) {
    await cli('inspect', '-o', 'plan.json')
    const { bundlerConfigs } = await json(join(cwd, 'plan.json'))
    if (sass) {
      const use = bundlerConfigs.web.module.rules.flatMap(
        (rule) => rule.use ?? [],
      )
      const loader = use.find((item) =>
        item.loader?.endsWith('sass-loader.mjs'),
      )
      const implementation = loader.options.implementation.replaceAll('\\', '/')
      assert.ok(
        implementation.includes('/node_modules/' + sass + '/'),
        implementation,
      )
    }
    await cli('build')
    let css = ''
    for await (const file of glob('dist/**/*.css', { cwd })) {
      css += await readFile(join(cwd, file), 'utf8')
    }
    for (const width of expected) assert.ok(css.includes(width), css)
  }
  await check(requested.find((pkg) => pkg.startsWith('sass')))
  if (requested.includes('sass') && requested.includes('sass-embedded')) {
    await write(
      'ikaros.config.mjs',
      "export default {bundle: {rspack: {css: {sass: {implementation: 'sass'}}}}}",
    )
    await check('sass')
  }
  if (manager === 'pnpm' && !requested.length) {
    for (const [ext, [, , compiler]] of Object.entries(styles)) {
      if (!compiler) continue
      await write('src/index.js', "import './app." + ext + "'")
      await assert.rejects(cli('build'), (error) => {
        assert.equal(error.code, 1)
        assert.ok(
          (error.stdout + error.stderr).includes('pnpm add -D ' + compiler),
          error.message,
        )
        return true
      })
    }
  }
}

describe(
  'packed ikaros style support',
  { concurrency: 2, timeout: 300_000 },
  () => {
    for (const manager of ['npm', 'pnpm']) {
      test(manager + ' / plain CSS', () => checkConsumer(manager, {}))
    }
    for (const pkg of compilers) {
      const versions = pkg.startsWith('sass')
        ? ['1.70.0', '2.2.0']
        : [devDependencies[pkg]]
      for (const version of versions) {
        test('pnpm / ' + pkg + '@' + version, () =>
          checkConsumer('pnpm', { [pkg]: version }),
        )
      }
    }
    test('pnpm / all compilers and explicit Sass selection', () =>
      checkConsumer(
        'pnpm',
        Object.fromEntries(compilers.map((pkg) => [pkg, devDependencies[pkg]])),
      ))

    test('pnpm / root CLI and child Stylus with separate lockfiles', async () => {
      const cwd = await mkdtemp(join(temp, 'workspace-'))
      const app = join(cwd, 'app')
      await mkdir(join(app, 'src'), { recursive: true })
      await writeFile(
        join(cwd, 'package.json'),
        JSON.stringify({
          name: 'root',
          private: true,
          packageManager,
          devDependencies: { [name]: 'file:' + tarball },
        }),
      )
      await writeFile(
        join(cwd, 'pnpm-workspace.yaml'),
        'packages: [app]\nhoist: false\nsharedWorkspaceLockfile: false\n',
      )
      await writeFile(
        join(app, 'package.json'),
        JSON.stringify({
          name: 'child-app',
          version: '1.0.0',
          devDependencies: { stylus: devDependencies.stylus },
        }),
      )
      await run(
        'pnpm',
        [
          'install',
          '--ignore-scripts',
          '--prefer-offline',
          '--no-frozen-lockfile',
        ],
        { cwd },
      )
      await writeFile(join(app, 'index.html'), '<html><body></body></html>')
      await writeFile(join(app, 'src/index.js'), "import './app.styl'")
      await writeFile(join(app, 'src/size.styl'), 'n = 23px')
      await writeFile(
        join(app, 'src/app.styl'),
        "@import './size.styl'\n.from-styl\n  width n * 2",
      )
      await run('pnpm', ['exec', 'ikaros', 'build'], { cwd: app })
      let css = ''
      for await (const file of glob('dist/**/*.css', { cwd: app })) {
        css += await readFile(join(app, file), 'utf8')
      }
      assert.ok(css.includes('46px'), css)
    })
  },
)
