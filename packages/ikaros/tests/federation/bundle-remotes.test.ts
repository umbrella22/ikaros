import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  rspack,
  type Compiler,
  type Configuration,
  type Stats,
} from '@rspack/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { preflightFederationDelivery } from '@ikaros-cli/ikaros/adapter'
import { createFederationDeliveryPlugin } from '../../src/node/federation/bundle-remotes'
import type { DeliveryHost } from '../../src/node/federation/delivery-report'
import { resolveFederationShared } from '../../src/node/federation/shared-contract'
import type { FederationBundleRemote } from '../../src/node/federation/types'

const indexName = 'remotes-manifest.json'
const reportName = 'federation-delivery.json'
const manifestName = 'mf-manifest.json'
const local = { name: 'catalog', from: { dir: 'remote' } }
const assets = {
  js: { sync: [], async: ['assets/lazy.js'] },
  css: { sync: ['assets/style.css'], async: [] },
}

let project: string
let outputs: string
let compilers: Compiler[]

async function write(path: string, contents: string | Buffer) {
  const target = join(project, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, contents)
}

function createDelivery(
  remotes: readonly FederationBundleRemote[],
  host?: DeliveryHost,
) {
  return createFederationDeliveryPlugin(
    {
      context: project,
      contextRequire: createRequire(join(project, 'package.json')),
    },
    remotes,
    host,
  )
}

async function remote(
  root: string,
  name: string,
  metaData: Record<string, unknown> = {},
  file = manifestName,
) {
  await write(
    `${root}/${file}`,
    JSON.stringify({
      id: name,
      name,
      metaData: {
        name,
        type: 'app',
        buildInfo: { buildVersion: 'local', buildName: name },
        globalName: name,
        publicPath: 'auto',
        remoteEntry: {
          name: 'remote-entry.js',
          path: './nested/',
          type: 'global',
        },
        ...metaData,
      },
      shared: [],
      remotes: [],
      exposes: [{ id: `${name}:app`, name: 'app', path: './app', assets }],
    }),
  )
  await write(`${root}/nested/remote-entry.js`, 'module.exports = true')
  await write(`${root}/assets/lazy.js`, 'module.exports = true')
  await write(`${root}/assets/style.css`, ':root { color: red }')
  await write(`${root}/assets/data.bin`, Buffer.from([0, 123, 255]))
  await write(`${root}/mf-stats.json`, '{}')
}

async function sharedFixture(
  shared: Record<string, unknown>,
  strictVersionCheck?: DeliveryHost['strictVersionCheck'],
  consumeOnly = false,
): Promise<DeliveryHost> {
  await remote('remote', 'catalog')
  const manifest = JSON.parse(
    await readFile(join(project, 'remote', manifestName), 'utf8'),
  )
  manifest.shared = [{ name: 'ui', assets, ...shared }]
  await write(`remote/${manifestName}`, JSON.stringify(manifest))
  await write(
    'node_modules/ui/package.json',
    JSON.stringify({ name: 'ui', version: '1.3.0' }),
  )
  await write(
    'contract.json',
    JSON.stringify({
      schemaVersion: 1,
      contractName: '@app/ui',
      contractVersion: '1.0.0',
      shared: { ui: { singleton: true, requiredVersion: '^1.0.0' } },
    }),
  )
  const name = 'shell'
  const sharedResolution = resolveFederationShared(project, {
    name,
    strictVersionCheck,
    sharedContract: { file: './contract.json' },
    shared: {
      ui: {
        requiredVersion: '^1.2.0',
        ...(consumeOnly ? { import: false as const } : {}),
      },
    },
  })
  return { name, sharedResolution, strictVersionCheck }
}

function createCompiler(
  remotes: readonly FederationBundleRemote[],
  extra: Configuration = {},
  host?: DeliveryHost,
) {
  const compiler = rspack({
    context: project,
    mode: 'production',
    entry: './host.js',
    output: { path: outputs, clean: true },
    ...extra,
    plugins: [createDelivery(remotes, host), ...(extra.plugins ?? [])],
  })
  compilers.push(compiler)
  return compiler
}

function run(compiler: Compiler): Promise<Stats> {
  return new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      if (error) reject(error)
      else if (stats) resolve(stats)
      else reject(new Error('Rspack returned no stats'))
    })
  })
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'ikaros-federation-delivery-'))
  outputs = join(project, 'dist')
  compilers = []
  await write('host.js', 'module.exports = "host"')
})

afterEach(async () => {
  try {
    await Promise.all(
      compilers.map(
        (compiler) =>
          new Promise<void>((resolve, reject) => {
            compiler.close((error) => (error ? reject(error) : resolve()))
          }),
      ),
    )
  } finally {
    await rm(project, { recursive: true, force: true })
  }
})

describe('federation delivery', () => {
  it('preflights a source plugin through a separately built adapter before cleaning', async () => {
    await remote('desktop/main/stored', 'catalog')
    const main = join(project, 'desktop/main')
    const manifest = join(main, 'stored', manifestName)
    const original = await readFile(manifest)
    const plugin = createDelivery([
      { ...local, from: { dir: 'desktop/main/stored' } },
    ])
    // The package entry and the TS source have different class identities.
    await expect(
      preflightFederationDelivery([
        { output: { path: main } },
        { output: { path: outputs }, plugins: [plugin] },
      ]),
    ).rejects.toThrow(/overlaps build output/)
    expect(await readFile(manifest)).toEqual(original)
    await expect(
      preflightFederationDelivery([
        { output: { path: outputs }, plugins: [plugin] },
      ]),
    ).resolves.toBe(true)
  })

  it('copies local and exported npm trees with their original layout and bytes', async () => {
    const npm = 'node_modules/@example/search'
    await write(
      `${npm}/package.json`,
      JSON.stringify({
        name: '@example/search',
        exports: { './mf-manifest.json': './dist/deploy.json' },
      }),
    )
    await remote('remote', 'catalog')
    await remote(`${npm}/dist`, 'search', {}, 'deploy.json')
    const stats = await run(
      createCompiler([
        local,
        { name: 'search', from: { package: '@example/search' } },
      ]),
    )
    expect(stats.toJson({ errors: true }).errors).toEqual([])
    const index = JSON.parse(await readFile(join(outputs, indexName), 'utf8'))
    expect(index).toEqual([
      { name: 'catalog', entry: './remotes/catalog/mf-manifest.json' },
      { name: 'search', entry: './remotes/search/deploy.json' },
    ])
    const reportText = await readFile(join(outputs, reportName), 'utf8')
    expect(reportText).not.toContain(project)
    const report = JSON.parse(reportText)
    expect(report).toMatchObject({
      schemaVersion: 1,
      indexSha256: createHash('sha256')
        .update(await readFile(join(outputs, indexName)))
        .digest('hex'),
      remotes: [
        { ...index[0], source: { type: 'directory' }, buildVersion: 'local' },
        {
          ...index[1],
          source: { type: 'package', package: '@example/search' },
        },
      ],
    })
    for (const item of report.remotes) {
      expect(item.files).toHaveLength(6)
      for (const file of item.files) {
        const bytes = await readFile(
          join(outputs, 'remotes', item.name, file.path),
        )
        expect(file.bytes).toBe(bytes.length)
        expect(file.sha256).toBe(
          createHash('sha256').update(bytes).digest('hex'),
        )
      }
    }
    for (const { name, entry } of index) {
      const source = name === 'catalog' ? 'remote' : `${npm}/dist`
      expect(await readFile(join(outputs, entry))).toEqual(
        await readFile(join(project, source, entry.split('/').at(-1))),
      )
      for (const file of [
        'nested/remote-entry.js',
        'assets/lazy.js',
        'assets/style.css',
        'assets/data.bin',
        'mf-stats.json',
      ]) {
        expect(await readFile(join(outputs, 'remotes', name, file))).toEqual(
          await readFile(join(project, source, file)),
        )
      }
    }
  })

  it('compares both directions against the effective Host contract and records changed bytes', async () => {
    const host = await sharedFixture(
      { version: '1.2.1', requiredVersion: '^1.0.0', singleton: true },
      'error',
    )
    const compiler = createCompiler([local], {}, host)
    expect((await run(compiler)).hasErrors()).toBe(false)
    const report = () => readFile(join(outputs, reportName), 'utf8')
    const first = await report()
    expect(first).not.toContain('contract.json')
    expect(JSON.parse(first)).toMatchObject({
      strictVersionCheck: 'error',
      host: {
        name: 'shell',
        contract: { contractName: '@app/ui', contractVersion: '1.0.0' },
      },
      remotes: [
        {
          shared: [
            {
              name: 'ui',
              host: { version: '1.3.0', requiredVersion: '^1.2.0' },
              remote: { version: '1.2.1', requiredVersion: '^1.0.0' },
              checks: {
                remoteVersion: 'match',
                hostVersion: 'match',
                singleton: 'match',
              },
            },
          ],
        },
      ],
    })
    expect((await run(compiler)).hasErrors()).toBe(false)
    expect(await report()).toBe(first)
    await write('remote/assets/data.bin', Buffer.from([0, 123, 254]))
    expect((await run(compiler)).hasErrors()).toBe(false)
    expect(await report()).not.toBe(first)
  })

  it.each([
    [
      { version: '1.0.1' },
      /Remote version 1\.0\.1.*Host requiredVersion \^1\.2\.0/,
    ],
    [
      { version: '1.2.1', requiredVersion: '^2.0.0' },
      /Host version 1\.3\.0.*Remote requiredVersion \^2\.0\.0/,
    ],
    [
      { version: '1.2.1', singleton: false },
      /Remote singleton false.*Host singleton true/,
    ],
    [{ version: 'unavailable' }, /cannot verify Remote version/],
    [{ requiredVersion: '^1.0.0' }, /cannot verify Remote version/],
    [
      { version: '1.2.1', singleton: 'false' },
      /cannot verify Remote singleton/,
    ],
    [{ version: '1.2.1', requiredVersion: 123 }, /cannot verify Host version/],
    [
      { version: '1.2.1', requiredVersion: 'file:local' },
      /cannot verify Host version/,
    ],
  ] as const)(
    'rejects incompatible shared metadata %j before emission in error mode',
    async (shared, diagnostic) => {
      const host = await sharedFixture(shared, 'error')
      const result = await run(createCompiler([local], {}, host))
      expect(result.toString({ errors: true })).toMatch(diagnostic)
      for (const file of [
        indexName,
        reportName,
        'remotes/catalog/mf-manifest.json',
      ]) {
        await expect(readFile(join(outputs, file))).rejects.toHaveProperty(
          'code',
          'ENOENT',
        )
      }
    },
  )

  it('warns by default and retains evidence without checking when disabled', async () => {
    for (const policy of [undefined, 'off'] as const) {
      const host = await sharedFixture({ version: '2.0.1' }, policy)
      const result = await run(createCompiler([local], {}, host))
      expect(result.hasErrors()).toBe(false)
      expect(result.hasWarnings()).toBe(policy !== 'off')
      const report = JSON.parse(
        await readFile(join(outputs, reportName), 'utf8'),
      )
      const entry = report.remotes[0].shared[0]
      expect(entry.remote.version).toBe('2.0.1')
      expect(entry.host.requiredVersion).toBe('^1.2.0')
      expect(entry.checks?.remoteVersion).toBe(
        policy === 'off' ? undefined : 'mismatch',
      )
    }
  })

  it('records unverifiable values separately from mismatches without leaking local paths', async () => {
    const host = await sharedFixture({
      version: project,
      requiredVersion: 'file:' + project,
    })
    const result = await run(createCompiler([local], {}, host))
    expect(result.hasWarnings()).toBe(true)
    expect(result.hasErrors()).toBe(false)
    const text = await readFile(join(outputs, reportName), 'utf8')
    expect(text).not.toContain(project)
    expect(JSON.parse(text).remotes[0].shared[0].checks).toEqual({
      remoteVersion: 'unknown',
      hostVersion: 'unknown',
      singleton: 'skipped',
    })
  })

  it.each([
    [{ version: '', requiredVersion: '^1.0.0' }, false, 'skipped', 'match'],
    [{ version: '1.2.1', requiredVersion: '^2.0.0' }, true, 'match', 'skipped'],
    [{ version: '1.2.1', requiredVersion: null }, false, 'match', 'skipped'],
  ] as const)(
    'avoids inventing a provider or a requirement for %j',
    async (shared, consumeOnly, remoteVersion, hostVersion) => {
      const host = await sharedFixture(shared, 'error', consumeOnly)
      const result = await run(createCompiler([local], {}, host))
      expect(result.hasErrors()).toBe(false)
      const report = JSON.parse(
        await readFile(join(outputs, reportName), 'utf8'),
      )
      expect(report.remotes[0].shared[0].checks).toEqual({
        remoteVersion,
        hostVersion,
        singleton: 'skipped',
      })
    },
  )

  it('does not assume a contract for Remote-only shared dependencies', async () => {
    const host = await sharedFixture(
      { name: 'other', version: '2.0.1', requiredVersion: '^2.0.0' },
      'error',
    )
    expect((await run(createCompiler([local], {}, host))).hasErrors()).toBe(
      false,
    )
    const report = JSON.parse(await readFile(join(outputs, reportName), 'utf8'))
    expect(report.remotes[0].shared[0]).not.toHaveProperty('checks')
  })

  it.each([
    [{ buildInfo: undefined }, /metaData.buildInfo.buildVersion/],
    [{ buildInfo: { buildVersion: 42 } }, /metaData.buildInfo.buildVersion/],
    [{ types: null }, /Expected an object/],
    [{ ssrRemoteEntry: { path: 42 } }, /metaData.ssrRemoteEntry.path and name/],
    [{ name: 'other' }, /does not match/],
    [{ publicPath: '' }, /relocatable/],
    [{ publicPath: 'https://cdn.example.test/' }, /relocatable/],
    [
      { remoteEntry: { name: 'outside.js', path: '../', type: 'global' } },
      /Invalid relative asset path/,
    ],
    [
      { remoteEntry: { name: 'missing.js', path: '', type: 'global' } },
      /missing metaData.remoteEntry/,
    ],
  ])('rejects invalid manifest metadata %j', async (metadata, diagnostic) => {
    await remote('remote', 'catalog', metadata)
    const result = await run(createCompiler([local]))
    expect(result.toString({ errors: true })).toMatch(diagnostic)
    await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    )
  })

  it('does not emit a partial index and recovers on the same compiler', async () => {
    await remote('remote', 'catalog')
    await remote('other', 'search')
    await rm(join(project, 'other/assets/lazy.js'))
    const compiler = createCompiler([
      local,
      { name: 'search', from: { dir: 'other' } },
    ])
    const failure = await run(compiler)
    expect(failure.toString({ errors: true })).toMatch(
      /search.*Missing manifest asset "assets\/lazy.js"/,
    )
    await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    )
    await expect(
      readFile(join(outputs, 'remotes/catalog/mf-manifest.json')),
    ).rejects.toHaveProperty('code', 'ENOENT')
    await write('other/assets/lazy.js', 'export default true')
    expect((await run(compiler)).hasErrors()).toBe(false)
    expect(
      JSON.parse(await readFile(join(outputs, indexName), 'utf8')),
    ).toHaveLength(2)
  })

  it('rejects overlapping sources and guards sources inside the actual output', async () => {
    await remote('remote', 'catalog')
    await remote('remote/inside', 'search')
    await expect(
      createDelivery([
        local,
        {
          name: 'search',
          from: { dir: 'remote/inside' },
        },
      ]).assertSafeOutputPaths([outputs]),
    ).rejects.toThrow(/overlaps remote/)
    await remote('dist/remote', 'catalog')
    const overlap = { ...local, from: { dir: 'dist/remote' } }
    await expect(
      createDelivery([overlap]).assertSafeOutputPaths([outputs]),
    ).rejects.toThrow(/overlaps build output/)
    const result = await run(createCompiler([overlap]))
    expect(result.toString({ errors: true })).toMatch(/overlaps build output/)
    expect(
      await readFile(join(outputs, 'remote/nested/remote-entry.js'), 'utf8'),
    ).toContain('module.exports')
  })

  it('rejects duplicate names and symbolic links escaping the source tree', async () => {
    await remote('remote', 'catalog')
    await expect(
      createDelivery([local, local]).assertSafeOutputPaths([outputs]),
    ).rejects.toThrow(/Duplicate federation delivery/)
    await symlink(join(project, 'host.js'), join(project, 'remote/leaked.js'))
    const result = await run(createCompiler([local]))
    expect(result.toString({ errors: true })).toMatch(
      /symbolic links are unsupported/,
    )
    await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    )
  })

  it.each(['remotes/catalog', reportName])(
    'rejects a destination symlink at %s without writing through it',
    async (destination) => {
      await remote('remote', 'catalog')
      await mkdir(join(outputs, 'remotes'), { recursive: true })
      const outside = join(project, 'outside')
      await mkdir(outside)
      await symlink(outside, join(outputs, destination))
      const result = await run(
        createCompiler([local], {
          output: { path: outputs, clean: false },
        }),
      )
      expect(result.toString({ errors: true })).toMatch(
        /output .* is a symbolic link/,
      )
      await expect(
        readFile(join(outside, manifestName)),
      ).rejects.toHaveProperty('code', 'ENOENT')
      await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
        'code',
        'ENOENT',
      )
    },
  )

  it('vetoes a reserved Host asset generated later in the same compilation', async () => {
    await remote('remote', 'catalog')
    const compiler = createCompiler([local], {
      plugins: [
        {
          apply(compiler: Compiler) {
            compiler.hooks.thisCompilation.tap(
              'late-host-asset',
              (compilation) => {
                compilation.hooks.processAssets.tap(
                  {
                    name: 'late-host-asset',
                    stage: rspack.Compilation.PROCESS_ASSETS_STAGE_REPORT + 1,
                  },
                  () => {
                    compilation.emitAsset(
                      indexName,
                      new rspack.sources.RawSource('{}'),
                    )
                  },
                )
              },
            )
          },
        },
      ],
    })
    const result = await run(compiler)
    expect(result.toString({ errors: true })).toMatch(
      /conflicts with Host asset/,
    )
    await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    )
  })

  it.each([
    ['remove', 'remotes/catalog/assets/lazy.js'],
    ['replace', 'remotes/catalog/assets/lazy.js'],
    ['remove', reportName],
    ['replace', reportName],
  ])(
    'rejects a Host plugin that can %s %s during emit',
    async (mutation, path) => {
      await remote('remote', 'catalog')
      const compiler = createCompiler([local], {
        plugins: [
          {
            apply(compiler: Compiler) {
              compiler.hooks.emit.tap('mutate-delivery', (compilation) => {
                if (mutation === 'remove') {
                  compilation.deleteAsset(path)
                } else {
                  compilation.updateAsset(
                    path,
                    new rspack.sources.RawSource('unexpected'),
                  )
                }
              })
            },
          },
        ],
      })
      await expect(run(compiler)).rejects.toThrow(
        mutation === 'remove'
          ? /removed before emit/
          : /conflicts with Host asset/,
      )
      await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
        'code',
        'ENOENT',
      )
    },
  )

  it.each(['/remotes/catalog/assets/lazy.js', '/' + reportName])(
    'does not publish a new index when Rspack fails to write %s',
    async (failedPath) => {
      await remote('remote', 'catalog')
      const compiler = createCompiler([local])
      const original = compiler.outputFileSystem!
      compiler.outputFileSystem = {
        ...original,
        writeFile(path, contents, callback) {
          if (String(path).replaceAll('\\', '/').endsWith(failedPath)) {
            callback(
              Object.assign(new Error('simulated write failure'), {
                code: 'EACCES',
              }),
            )
            return
          }
          original.writeFile(path, contents, callback)
        },
      }
      await expect(run(compiler)).rejects.toThrow(/simulated write failure/)
      await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
        'code',
        'ENOENT',
      )
      expect((await run(createCompiler([local]))).hasErrors()).toBe(false)
      expect(
        JSON.parse(await readFile(join(outputs, indexName), 'utf8')),
      ).toHaveLength(1)
    },
  )

  it.each([
    indexName,
    reportName,
    'assets/../FEDERATION-DELIVERY.json?v=2',
    './federation-delivery.json/chunk.js',
    'remotes/catalog/host.js',
    './remotes/catalog/host.js',
    'assets/../remotes/catalog/assets/lazy.js',
    'remotes//Catalog/./host.js',
    './remotes-manifest.json?v=2',
  ])('rejects conflicting Host output %s', async (filename) => {
    await remote('remote', 'catalog')
    const result = await run(
      createCompiler([local], { output: { path: outputs, filename } }),
    )
    expect(result.toString({ errors: true })).toMatch(
      /conflicts with Host asset/,
    )
    await expect(readFile(join(outputs, indexName))).rejects.toHaveProperty(
      'code',
      'ENOENT',
    )
  })

  it('rejects Host output escaping the delivery root before writing', async () => {
    await remote('remote', 'catalog')
    const result = await run(
      createCompiler([local], {
        output: { path: outputs, filename: '../escaped.js' },
      }),
    )
    expect(result.toString({ errors: true })).toMatch(/Invalid Host asset path/)
    for (const path of [
      join(project, 'escaped.js'),
      join(outputs, indexName),
    ]) {
      await expect(readFile(path)).rejects.toHaveProperty('code', 'ENOENT')
    }
  })
})
