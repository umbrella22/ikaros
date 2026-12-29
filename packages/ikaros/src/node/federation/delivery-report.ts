import { createHash } from 'node:crypto'
import { isValidRange, satisfies } from 'verkit/range'
import { isValid } from 'verkit/version'

import type { BuildPlanFederation } from '../build-plan/types'

export type DeliveryHost = Partial<
  Pick<BuildPlanFederation, 'name' | 'sharedResolution' | 'strictVersionCheck'>
>

export type DeliverySource =
  { type: 'directory' } | { type: 'package'; package: string }

type Check = 'match' | 'mismatch' | 'unknown' | 'skipped'

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

// Never copy contract.path, import requests, source paths or arbitrary
// manifest fields into the public delivery report.
function publicName(name: unknown): string | undefined {
  return typeof name === 'string' &&
    /^[\w@~-][\w@.~-]*(?:\/[\w~-][\w.~-]*)*$/.test(name)
    ? name
    : undefined
}

function version(value: unknown): string | undefined {
  return typeof value === 'string' && isValid(value) ? value : undefined
}

function range(value: unknown): string | undefined {
  return typeof value === 'string' && value && isValidRange(value)
    ? value
    : undefined
}

function checkVersion(
  provider: 'Host' | 'Remote',
  provided: string | undefined,
  required: unknown,
  issue: (message: string) => void,
): Check {
  if (required == null || required === false || required === '')
    return 'skipped'
  const consumer = provider === 'Host' ? 'Remote' : 'Host'
  const expected = range(required)
  if (!provided || !expected) {
    issue(
      `cannot verify ${provider} version against ${consumer} requiredVersion ${expected ?? 'unknown'}.`,
    )
    return 'unknown'
  }
  if (satisfies(provided, expected)) return 'match'
  issue(
    `${provider} version ${provided} does not satisfy ${consumer} requiredVersion ${expected}.`,
  )
  return 'mismatch'
}

function checkSingleton(
  host: boolean | undefined,
  remote: unknown,
  issue: (message: string) => void,
): Check {
  if (host === undefined || remote == null) return 'skipped'
  if (typeof remote !== 'boolean') {
    issue('cannot verify Remote singleton setting.')
    return 'unknown'
  }
  if (remote === host) return 'match'
  issue(`Remote singleton ${remote} differs from Host singleton ${host}.`)
  return 'mismatch'
}

function compareShared(
  host: DeliveryHost,
  remote: string,
  shared: Record<string, unknown>[],
  issues: string[],
) {
  const expected = new Map(
    host.sharedResolution?.entries.map((entry) => [entry.name, entry]),
  )
  return shared.map((item) => {
    const name = publicName(item.name)
    const local =
      typeof item.name === 'string' ? expected.get(item.name) : undefined
    const provider = {
      version: version(item.version),
      requiredVersion: range(item.requiredVersion),
      singleton:
        typeof item.singleton === 'boolean' ? item.singleton : undefined,
    }
    if (!local) return { name, remote: provider }

    const target = {
      version: version(local.installedVersion),
      requiredVersion: range(local.effective.requiredVersion),
      singleton: local.effective.singleton,
    }
    if (host.strictVersionCheck === 'off')
      return { name, remote: provider, host: target }
    const issue = (message: string) => {
      issues.push(
        `Federation remote "${remote}" shared "${name ?? '(unnamed)'}": ${message}`,
      )
    }
    const checks = {
      // Enhanced emits an empty version for import:false (consume only).
      remoteVersion:
        item.version === ''
          ? 'skipped'
          : checkVersion(
              'Remote',
              provider.version,
              target.requiredVersion,
              issue,
            ),
      hostVersion:
        local.provider === false
          ? 'skipped'
          : checkVersion('Host', target.version, item.requiredVersion, issue),
      singleton: checkSingleton(target.singleton, item.singleton, issue),
    }
    return { name, remote: provider, host: target, checks }
  })
}

export function describeRemote(
  host: DeliveryHost,
  entry: { name: string; entry: string },
  source: DeliverySource,
  manifest: { buildVersion: string; shared: Record<string, unknown>[] },
  assets: ReadonlyMap<string, Buffer>,
  issues: string[],
) {
  return {
    ...entry,
    source,
    buildVersion: /^[\w.+-]+$/.test(manifest.buildVersion)
      ? manifest.buildVersion
      : undefined,
    shared: compareShared(host, entry.name, manifest.shared, issues),
    files: [...assets.keys()].sort().map((path) => {
      const contents = assets.get(path)!
      return { path, bytes: contents.length, sha256: sha256(contents) }
    }),
  }
}

export function createDeliveryReport(
  host: DeliveryHost,
  index: string,
  remotes: ReturnType<typeof describeRemote>[],
) {
  const contract = host.sharedResolution?.contract
  const report = {
    schemaVersion: 1,
    host: {
      name: host.name,
      contract: contract && {
        contractName: publicName(contract.contractName),
        contractVersion: contract.contractVersion,
      },
    },
    strictVersionCheck: host.strictVersionCheck ?? 'warn',
    indexSha256: sha256(index),
    remotes,
  }
  return Buffer.from(`${JSON.stringify(report, null, 2)}\n`)
}
