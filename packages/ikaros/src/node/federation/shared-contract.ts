import { readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { isValidRange, satisfies } from 'verkit/range'
import { isValid } from 'verkit/version'
import { z } from 'zod'
import { createProjectRequire } from '../shared/optional-dependency'
import type { FederationConfig, FederationSharedOptions } from './types'

export const federationSharedOptionsSchema = z.strictObject({
  singleton: z.boolean().optional(),
  requiredVersion: z
    .union([
      z.string().refine(isValidRange, 'expected a semver range'),
      z.literal(false),
    ])
    .optional(),
  strictVersion: z.boolean().optional(),
  eager: z.boolean().optional(),
  import: z.union([z.string().min(1), z.literal(false)]).optional(),
})

const contractSchema = z.strictObject({
  schemaVersion: z.literal(1),
  contractName: z.string().min(1),
  contractVersion: z.string().refine(isValid, 'expected a semver version'),
  shared: z.record(z.string().min(1), federationSharedOptionsSchema),
})

type ContractSource = NonNullable<FederationConfig['sharedContract']>
type ContractMetadata = {
  path: string
  contractName: string
  contractVersion: string
}
type SharedEntry = {
  name: string
  provider: string | false
  contract?: FederationSharedOptions
  override?: FederationSharedOptions
  effective: FederationSharedOptions
  installedVersion?: string
}
export interface FederationSharedResolution {
  contract?: ContractMetadata
  effectiveShared: Record<string, FederationSharedOptions>
  entries: SharedEntry[]
  diagnostics: {
    source: 'federation'
    level: 'warning' | 'error'
    message: string
  }[]
}

function readContract(
  context: string,
  source: ContractSource,
  projectRequire: NodeJS.Require,
) {
  let path: string
  if (typeof source === 'object' && 'file' in source) {
    path = resolve(context, source.file)
  } else {
    const name = typeof source === 'string' ? source : source.package
    const subpath = typeof source === 'string' ? undefined : source.subpath
    const request =
      name + '/' + (subpath ?? './ikaros-shared.json').replace(/^\.\//, '')
    try {
      path = projectRequire.resolve(request)
    } catch (cause) {
      throw new Error(
        `Cannot resolve federation shared contract ${request} from ${context}. Check the package installation and its exports.`,
        { cause },
      )
    }
  }
  try {
    const value = contractSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
    return {
      metadata: {
        path,
        contractName: value.contractName,
        contractVersion: value.contractVersion,
      },
      shared: value.shared,
    }
  } catch (cause) {
    throw new Error(
      `Invalid federation shared contract at ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    )
  }
}

// Reading package metadata directly also covers import-only packages and packages
// whose public exports omit package.json. Node's lookup order respects nested installs.
function installedPackageVersion(
  projectRequire: NodeJS.Require,
  request: string,
): string | undefined {
  const parts = request.split('/')
  const name = parts.slice(0, request.startsWith('@') ? 2 : 1).join('/')
  if (!name || name === '..' || parts[1] === '..') return undefined
  for (const directory of projectRequire.resolve.paths(name) ?? []) {
    const path = join(directory, name, 'package.json')
    let json: string
    try {
      json = readFileSync(path, 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw cause
    }
    try {
      const { version } = JSON.parse(json)
      return typeof version === 'string' ? version : undefined
    } catch (cause) {
      throw new Error(`Invalid installed package metadata at ${path}`, {
        cause,
      })
    }
  }
  return undefined
}

export function resolveFederationShared(
  context: string,
  config: FederationConfig,
): FederationSharedResolution {
  const projectRequire = createProjectRequire(context)
  const contract = config.sharedContract
    ? readContract(context, config.sharedContract, projectRequire)
    : undefined
  const policy = config.strictVersionCheck ?? 'warn'
  const names = new Set([
    ...Object.keys(contract?.shared ?? {}),
    ...Object.keys(config.shared ?? {}),
  ])
  const result: FederationSharedResolution = {
    contract: contract?.metadata,
    effectiveShared: Object.create(null),
    entries: [],
    diagnostics: [],
  }
  for (const name of names) {
    const defaults = contract?.shared[name]
    const override = config.shared?.[name]
    const effective = { ...defaults, ...override }
    const provider = effective.import ?? name
    const local =
      provider !== false &&
      (isAbsolute(provider) || /^\.{1,2}(?:[/\\]|$)/.test(provider))
    const installedVersion =
      provider === false || local
        ? undefined
        : installedPackageVersion(projectRequire, provider)
    result.entries.push({
      name,
      provider,
      contract: defaults,
      override,
      effective,
      installedVersion,
    })
    result.effectiveShared[name] = effective
    if (policy === 'off' || provider === false) continue
    const range = effective.requiredVersion
    // Rspack resolves source files. Only an explicit version range needs package metadata.
    if (local && typeof range !== 'string') continue
    if (
      !installedVersion ||
      (typeof range === 'string' &&
        (!isValid(installedVersion) || !satisfies(installedVersion, range)))
    ) {
      result.diagnostics.push({
        source: 'federation',
        level: policy === 'error' ? 'error' : 'warning',
        message: local
          ? `federation.shared.${name}: cannot verify local provider ${provider} against requiredVersion ${range}. Set requiredVersion to false to disable this range.`
          : `federation.shared.${name}: provider ${provider} ${installedVersion ? `is installed at ${installedVersion}` : 'has no resolved installed version'}${typeof range === 'string' ? `, requiredVersion ${range}` : ''}.`,
      })
    }
  }
  return result
}
