import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveFederationShared } from '../../src/node/federation/shared-contract'
import type { FederationConfig } from '../../src/node/federation/types'

let context: string
function put(file: string, value: unknown) {
  const path = join(context, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}
const contract = {
  schemaVersion: 1,
  contractName: '@fixture/contracts',
  contractVersion: '1.2.3',
  shared: { ui: { singleton: true, requiredVersion: '^2.0.0' } },
}
const config: FederationConfig = {
  name: 'shell',
  sharedContract: { file: 'shared.json' },
}
beforeEach(() => {
  context = realpathSync(mkdtempSync(join(tmpdir(), 'ikaros-shared-')))
  put('package.json', { name: 'shell', dependencies: { ui: '^1.0.0' } })
  put('shared.json', contract)
  put('node_modules/ui/package.json', {
    name: 'ui',
    version: '1.4.1',
    exports: { '.': { import: './browser.js' } },
  })
})
afterEach(() => rmSync(context, { recursive: true, force: true }))

describe('federation shared contract', () => {
  it('checks package availability independently of version ranges and local files', () => {
    put('src/shared.json', { value: 1 })
    const result = resolveFederationShared(context, {
      ...config,
      strictVersionCheck: 'error',
      shared: {
        ui: { import: './src/shared.json', requiredVersion: false },
        absolute: { import: join(context, 'src/shared.json') },
        missing: { import: '@fixture/absent', requiredVersion: false },
      },
    })
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        level: 'error',
        message: expect.stringContaining('@fixture/absent'),
      }),
    ])
  })

  it('reports an inherited range that cannot be verified for local source', () => {
    put('src/shared.json', { value: 1 })
    const result = resolveFederationShared(context, {
      ...config,
      shared: { ui: { import: './src/shared.json' } },
    })
    expect(result.diagnostics).toMatchObject([
      { level: 'warning', message: expect.stringMatching(/local.*\^2\.0\.0/) },
    ])
  })

  it('reads an exported JSON subpath and reports contract, override and installed version independently', () => {
    put('node_modules/@fixture/contracts/package.json', {
      name: '@fixture/contracts',
      exports: { './ikaros-shared.json': './published/contract.json' },
    })
    put('node_modules/@fixture/contracts/published/contract.json', contract)
    const result = resolveFederationShared(context, {
      ...config,
      sharedContract: '@fixture/contracts',
      shared: { ui: { requiredVersion: '>=1.3 <2' } },
    })
    expect(result.effectiveShared.ui).toEqual({
      singleton: true,
      requiredVersion: '>=1.3 <2',
    })
    expect(result.contract).toMatchObject({
      contractName: '@fixture/contracts',
      contractVersion: '1.2.3',
      path: join(
        context,
        'node_modules/@fixture/contracts/published/contract.json',
      ),
    })
    expect(result.entries).toContainEqual(
      expect.objectContaining({
        name: 'ui',
        contract: contract.shared.ui,
        override: { requiredVersion: '>=1.3 <2' },
        installedVersion: '1.4.1',
        effective: result.effectiveShared.ui,
      }),
    )
    expect(result.diagnostics).toHaveLength(0)
  })

  it('checks actual installed versions, reports policy and keeps invalid input distinct', () => {
    expect(
      resolveFederationShared(context, config).diagnostics[0],
    ).toMatchObject({ level: 'warning' })
    expect(
      resolveFederationShared(context, {
        ...config,
        strictVersionCheck: 'error',
      }).diagnostics[0],
    ).toMatchObject({ level: 'error' })
    expect(
      resolveFederationShared(context, { ...config, strictVersionCheck: 'off' })
        .diagnostics,
    ).toHaveLength(0)
    put('node_modules/ui/package.json', { name: 'ui', version: '2.1.0-beta.1' })
    expect(
      resolveFederationShared(context, config).diagnostics[0].message,
    ).toContain('2.1.0-beta.1')
    put('shared.json', {
      ...contract,
      shared: { ui: { requiredVersion: 'nonsense' } },
    })
    expect(() =>
      resolveFederationShared(context, {
        ...config,
        strictVersionCheck: 'off',
      }),
    ).toThrow(/shared\.json.*requiredVersion/s)
  })

  it('reports an absent provider and accepts a consume-only dependency without a local package', () => {
    rmSync(join(context, 'node_modules/ui'), { recursive: true })
    expect(
      resolveFederationShared(context, config).diagnostics[0].message,
    ).toContain('ui')
    const result = resolveFederationShared(context, {
      ...config,
      shared: { ui: { import: false } },
    })
    expect(result.diagnostics).toHaveLength(0)
    expect(result.effectiveShared.ui.singleton).toBe(true)
  })

  it('uses the configured import package for a subpath share', () => {
    const result = resolveFederationShared(context, {
      name: 'shell',
      shared: {
        'public-key/feature': {
          import: 'ui/feature',
          requiredVersion: '~1.4.0',
        },
      },
    })
    expect(result.entries[0]).toMatchObject({
      installedVersion: '1.4.1',
      name: 'public-key/feature',
    })
    expect(result.diagnostics).toHaveLength(0)
  })

  it('identifies malformed installed package metadata and reads the replacement on retry', () => {
    writeFileSync(join(context, 'node_modules/ui/package.json'), '{')
    expect(() => resolveFederationShared(context, config)).toThrow(
      /Invalid installed package metadata at .*node_modules\/ui\/package\.json/,
    )
    put('node_modules/ui/package.json', { name: 'ui', version: '2.0.1' })
    expect(resolveFederationShared(context, config).diagnostics).toHaveLength(0)
  })

  it('rejects a missing or malformed contract with the source in the message and reads changes on retry', () => {
    expect(() =>
      resolveFederationShared(context, {
        ...config,
        sharedContract: '@missing/contract',
      }),
    ).toThrow(/@missing\/contract/)
    put('shared.json', { ...contract, schemaVersion: 4 })
    expect(() => resolveFederationShared(context, config)).toThrow(
      /shared\.json.*schemaVersion/s,
    )
    writeFileSync(join(context, 'shared.json'), '{')
    expect(() => resolveFederationShared(context, config)).toThrow(
      /shared\.json/,
    )
    put('shared.json', { ...contract, shared: {} })
    expect(resolveFederationShared(context, config).entries).toEqual([])
  })
})
