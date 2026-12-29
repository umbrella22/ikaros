import { z } from 'zod'

import { deliveryNameIssues } from './delivery-names'
import { federationSharedOptionsSchema } from './shared-contract'
import { federationContainerName, type FederationConfig } from './types'

const nonEmpty = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), 'Remove surrounding whitespace.')
const containerName = z.string().regex(federationContainerName)
const packageName = z
  .string()
  .regex(
    /^(?:@[a-z\d][a-z\d_.~-]*\/)?[a-z\d][a-z\d_.~-]*$/i,
    'Use an npm package name. Use { file } to read a local shared contract.',
  )
const packageSubpath = nonEmpty.refine((value) => {
  const parts = value.replace(/^\.\//, '').split('/')
  return (
    !value.includes('\\') &&
    parts.every((part) => part && part !== '.' && part !== '..')
  )
}, 'Use a package export subpath with no parent traversal.')
const packageSource = z
  .object({ package: packageName, subpath: packageSubpath.optional() })
  .strict()

function isStaticRemote(value: string): boolean {
  const separator = value.indexOf('@')
  if (separator < 1) return false
  const name = value.slice(0, separator)
  const entry = value.slice(separator + 1)
  if (!federationContainerName.test(name) || !entry || /[\s\\]/.test(entry)) {
    return false
  }
  if (entry.startsWith('/')) {
    return !entry.startsWith('//')
  }
  if (!/^https?:\/\//i.test(entry)) {
    return false
  }
  try {
    const url = new URL(entry)
    return Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}

export function getFederationRole(
  config: FederationConfig,
): NonNullable<FederationConfig['role']> {
  if (config.role) return config.role
  if (!Object.keys(config.exposes ?? {}).length) return 'host'
  return Object.keys(config.remotes ?? {}).length ||
    config.bundleRemotes?.length
    ? 'dual'
    : 'remote'
}

// Survives object spread and separate copies of the adapter, but stays out of
// the config schema and inspect JSON.
export const inferredRole = Symbol.for(
  '@ikaros-cli/ikaros/inferred-federation-role',
)

export const federationConfigSchema = z
  .object({
    name: containerName,
    role: z.enum(['host', 'remote', 'dual']).optional(),
    filename: nonEmpty.optional(),
    exposes: z
      .record(
        z
          .string()
          .regex(/^\.\/.+/)
          .or(z.literal('.')),
        nonEmpty,
      )
      .optional(),
    remotes: z
      .record(
        nonEmpty,
        z.string().refine(isStaticRemote, {
          message:
            'Use name@https://host/path or name@/deployment/path. Dot-relative remote entries are ambiguous. For index-relative entries use loadFederationIndex.',
        }),
      )
      .optional(),
    shared: z.record(nonEmpty, federationSharedOptionsSchema).optional(),
    dts: z.boolean().optional(),
    sharedContract: z
      .union([
        packageName,
        packageSource,
        z.object({ file: nonEmpty }).strict(),
      ])
      .optional(),
    strictVersionCheck: z.enum(['warn', 'error', 'off']).optional(),
    bundleRemotes: z
      .array(
        z
          .object({
            name: z.string(),
            from: z.union([
              z.object({ dir: nonEmpty }).strict(),
              packageSource,
            ]),
          })
          .strict(),
      )
      .superRefine((remotes, ctx) => {
        for (const { index, message } of deliveryNameIssues(remotes)) {
          ctx.addIssue({ code: 'custom', path: [index, 'name'], message })
        }
      })
      .optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const role = getFederationRole(config)
    const hasExposes = Object.keys(config.exposes ?? {}).length > 0
    if (role === 'host' && hasExposes) {
      ctx.addIssue({
        code: 'custom',
        path: ['exposes'],
        message: 'Use the remote or dual role to expose modules.',
      })
    }
    if (role !== 'host' && !hasExposes) {
      ctx.addIssue({
        code: 'custom',
        path: ['exposes'],
        message: `The ${role} role requires at least one exposed module.`,
      })
    }
    if (role === 'remote' && Object.keys(config.remotes ?? {}).length) {
      ctx.addIssue({
        code: 'custom',
        path: ['remotes'],
        message: 'Use the dual role to consume remotes while exposing modules.',
      })
    }
    if (role === 'remote' && config.bundleRemotes?.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['bundleRemotes'],
        message: 'Use the host or dual role to bundle remotes.',
      })
    }
  })

export const federationConfigBoundary = z.object({
  federation: federationConfigSchema,
})
