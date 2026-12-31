import { isDeepStrictEqual } from 'node:util'
import type { BuildPlan } from '../build-plan'
import {
  DEFAULT_BUILD_CONFIG,
  type NormalizeConfigDiagnostics,
} from '../config/normalize-config'
import type { IkarosPluginHooks } from '../core/plugin-api'
import type { ObserveWaterfall } from '../core/hooks'
import { DEFAULT_PORT } from '../shared/constants'
import { resolveFrameworkKind } from '../shared/common'
import {
  serializeConfig,
  type SerializedInspectValue,
} from './serialize-config'

type Field = {
  normalized?: string
  plan?: string
  decision?: (resolution: NormalizeConfigDiagnostics) => {
    source: string
    reason: string
  }
  defaultValue?: unknown
  rspack?: string
  vite?: string
}

const fields: Record<string, Field> = {
  'app.target': {
    decision: (resolution) => resolution.target,
    normalized: 'target',
    defaultValue: 'pc',
    rspack: 'target',
  },
  'bundle.adapter': {
    normalized: 'bundler',
    plan: 'bundler',
    defaultValue: 'rspack',
  },
  'log.level': {
    normalized: 'quiet',
    defaultValue: 'normal',
    vite: 'logLevel',
  },
  'dev.port': {
    decision: (resolution) => resolution.port,
    normalized: 'port',
    defaultValue: DEFAULT_PORT,
    rspack: 'devServer.port',
    vite: 'server.port',
  },
  'dev.host': {
    normalized: 'server.host',
    rspack: 'devServer.host',
    vite: 'server.host',
  },
  'dev.static': {
    normalized: 'server.static',
    rspack: 'devServer.static',
  },
  'dev.static.directory': {
    normalized: 'server.static.directory',
    rspack: 'devServer.static.directory',
  },
  'dev.static.publicPath': {
    normalized: 'server.static.publicPath',
    rspack: 'devServer.static.publicPath',
  },
  'dev.https': {
    normalized: 'server.https',
    defaultValue: false,
    rspack: 'devServer.server',
    vite: 'server.https',
  },
  'dev.proxy': {
    normalized: 'server.proxy',
    rspack: 'devServer.proxy',
    vite: 'server.proxy',
  },
  'dev.pages': { normalized: 'enablePages', defaultValue: false },
  'source.define': { normalized: 'define', vite: 'define' },
  'source.tsconfig': {
    normalized: 'resolve.tsconfig',
    rspack: 'resolve.tsConfig',
  },
  'source.alias': {
    normalized: 'resolve.alias',
    rspack: 'resolve.alias',
    vite: 'resolve.alias',
  },
  'source.extensions': {
    normalized: 'resolve.extensions',
    rspack: 'resolve.extensions',
    vite: 'resolve.extensions',
  },
  'source.browserslist': {
    decision: (resolution) => resolution.browserslist,
    normalized: 'browserslist',
    rspack: 'target',
  },
  'source.framework': {
    decision: (resolution) => resolution.framework.selected,
  },
  'bundle.rspack': { normalized: 'rspack', plan: 'adapterOptions.rspack' },
  'bundle.rspack.cdn': {
    normalized: 'rspack.cdnOptions',
    plan: 'adapterOptions.rspack.cdn',
  },
  'bundle.vite': { normalized: 'vite', plan: 'adapterOptions.vite' },
  pages: { plan: 'entries' },
  'federation.role': {},
  'output.base': {
    decision: (resolution) => resolution.base,
    normalized: 'base',
    defaultValue: DEFAULT_BUILD_CONFIG.base,
    rspack: 'output.publicPath',
    vite: 'base',
  },
  'output.dir': {
    normalized: 'build.outDirName',
    defaultValue: DEFAULT_BUILD_CONFIG.outDirName,
    rspack: 'output.path',
    vite: 'build.outDir',
  },
  'output.assetsDir': {
    normalized: 'build.assetsDir',
    defaultValue: DEFAULT_BUILD_CONFIG.assetsDir,
    rspack: 'output.filename',
    vite: 'build.assetsDir',
  },
  'output.gzip': {
    normalized: 'build.gzip',
    defaultValue: DEFAULT_BUILD_CONFIG.gzip,
  },
  'output.sourceMap': {
    normalized: 'build.sourceMap',
    defaultValue: DEFAULT_BUILD_CONFIG.sourceMap,
    vite: 'build.sourcemap',
  },
  'output.report': {
    normalized: 'build.outReport',
    defaultValue: DEFAULT_BUILD_CONFIG.outReport,
  },
  'output.cache': {
    normalized: 'build.cache',
    defaultValue: DEFAULT_BUILD_CONFIG.cache,
    rspack: 'cache',
  },
  'output.checkCycles': {
    normalized: 'build.dependencyCycleCheck',
    defaultValue: DEFAULT_BUILD_CONFIG.dependencyCycleCheck,
  },
}

export function readField(value: unknown, path: string): unknown {
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key))
      return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

export function knownField(path: string): boolean {
  return Object.hasOwn(fields, path)
}

function fieldMapping(field: string): Field {
  if (knownField(field)) return fields[field]
  if (field.startsWith('pages.')) {
    return {
      plan: field
        .replace(/^pages\.([^.]+)\.entry(?=\.|$)/, 'entries.$1.import')
        .replace(/^pages\./, 'entries.'),
    }
  }
  const prefix = Object.keys(fields)
    .filter((key) => field.startsWith(key + '.'))
    .sort((a, b) => b.length - a.length)[0]
  if (!prefix) return {}
  const mapping = fields[prefix]
  const nested = (path?: string) => path && path + field.slice(prefix.length)
  return {
    normalized: nested(mapping.normalized),
    plan: nested(mapping.plan),
    rspack: nested(mapping.rspack),
    vite: nested(mapping.vite),
  }
}

interface FieldChange {
  hook: keyof IkarosPluginHooks
  plugin: string
  path: string
  before: SerializedInspectValue
  after: SerializedInspectValue
}

export interface InspectExplanation {
  field: string
  defaultValue?: SerializedInspectValue
  userValue: SerializedInspectValue
  normalizedValue: SerializedInspectValue
  normalizedSource?: string
  reason?: string
  envSource?: string
  plans: {
    id: string
    bundler: BuildPlan['bundler']
    platformValue: SerializedInspectValue
    changes: FieldChange[]
    finalValue: SerializedInspectValue
    mapping?: { path: string; value: SerializedInspectValue }
    federationPublicPath?: string
    reportPlugin?: string | null
  }[]
}

// Capture a single field on both sides of each tap. A plugin may edit its
// argument in place and return void, or replace the entire plan collection.
export function createFieldExplanation(field: string) {
  if (
    !field ||
    field
      .split('.')
      .some(
        (key) =>
          !key || ['__proto__', 'prototype', 'constructor'].includes(key),
      )
  ) {
    throw new Error('Invalid inspect field')
  }
  const spec = fieldMapping(field)
  const planPath = spec.plan ?? field
  const normalizedPath = spec.normalized ?? field
  function normalizedValue(config: unknown) {
    if (field === 'source.framework') {
      return resolveFrameworkKind({
        isReact: readField(config, 'isReact') === true,
        isVue: readField(config, 'isVue') === true,
      })
    }
    if (field === 'log.level')
      return readField(config, 'quiet') ? 'quiet' : 'normal'
    return serializeConfig(readField(config, normalizedPath))
  }
  const changes: (FieldChange & { planId?: string | symbol })[] = []
  // Each individual waterfall can rename its plan repeatedly. Its position
  // stays fixed from the end of modifyBuildPlans until adapter dispatch.
  const groupIds: string[] = []
  const hookPaths: Partial<
    Record<keyof IkarosPluginHooks, string | undefined>
  > = {
    modifyIkarosConfig: field,
    modifyNormalizedConfig: normalizedPath,
    modifyBuildPlan: planPath,
    modifyRspackConfig: spec.rspack,
    modifyViteConfig: spec.vite,
  }
  // Batch taps can rename, reorder or replace plans. Keep a stable history
  // key across taps, independent of the public id at either end.
  let histories = new Map<string, symbol>()
  const initial = new Map<symbol, SerializedInspectValue>()
  let userValue: SerializedInspectValue = serializeConfig(undefined)

  function planValues(plans: unknown) {
    const values = new Map<
      string,
      { plan: unknown; value: SerializedInspectValue }
    >()
    if (Array.isArray(plans)) {
      for (const plan of plans) {
        const id = readField(plan, 'id')
        if (typeof id === 'string')
          values.set(id, {
            plan,
            value: serializeConfig(readField(plan, planPath)),
          })
      }
    }
    return values
  }

  function observeHook(
    hook: keyof IkarosPluginHooks,
    planId?: string,
  ): ObserveWaterfall {
    if (hook === 'modifyBuildPlan' && planId) groupIds.push(planId)
    return (plugin, before) => {
      const record = (
        path: string,
        from: SerializedInspectValue,
        to: SerializedInspectValue,
        id?: string | symbol,
      ) => {
        if (!isDeepStrictEqual(from, to))
          changes.push({
            hook,
            plugin,
            path,
            before: from,
            after: to,
            planId: id,
          })
      }
      if (hook === 'modifyBuildPlans') {
        const previous = planValues(before)
        const byObject = new Map(
          [...previous].map(([id, item]) => [item.plan, id]),
        )
        return (after) => {
          const next = planValues(after)
          const retained = new Set([...next.values()].map((item) => item.plan))
          const updated = new Map<string, symbol>()
          for (const [id, item] of next) {
            const priorId =
              byObject.get(item.plan) ??
              (previous.size === 1 && next.size === 1
                ? previous.keys().next().value
                : retained.has(previous.get(id)?.plan)
                  ? undefined
                  : id)
            const prior =
              priorId === undefined ? undefined : previous.get(priorId)
            const key =
              (priorId === undefined ? undefined : histories.get(priorId)) ??
              Symbol(id)
            updated.set(id, key)
            record(
              planPath,
              prior ? prior.value : serializeConfig(undefined),
              item.value,
              key,
            )
          }
          histories = updated
        }
      }
      const path = hookPaths[hook]
      if (!path) return () => {}
      const snapshot =
        hook === 'modifyNormalizedConfig'
          ? normalizedValue
          : (value: unknown) => serializeConfig(readField(value, path))
      const previous = snapshot(before)
      return (after) => record(path, previous, snapshot(after), planId)
    }
  }

  function planChanges(groupId: string, finalId: string): FieldChange[] {
    return changes.flatMap(({ planId, ...change }) => {
      if (change.hook === 'modifyBuildPlans')
        return planId === histories.get(groupId) ? [change] : []
      const native =
        change.hook === 'modifyRspackConfig' ||
        change.hook === 'modifyViteConfig'
      return !planId || planId === (native ? finalId : groupId) ? [change] : []
    })
  }

  return {
    observeHook,
    onConfigInput(input: unknown) {
      userValue = serializeConfig(readField(input, field))
    },
    platformPlans(plans: BuildPlan[]) {
      for (const [id, { value }] of planValues(plans)) {
        const key = Symbol(id)
        histories.set(id, key)
        initial.set(key, value)
      }
    },
    finish(
      plans: BuildPlan[],
      configs: Record<string, unknown>,
      pluginNames: Record<string, string[]>,
      normalized: unknown,
      keySources: Record<string, string>,
      resolution: NormalizeConfigDiagnostics,
    ): InspectExplanation {
      if (
        !knownField(field) &&
        !plans.some((plan) => readField(plan, planPath) !== undefined) &&
        readField(normalized, normalizedPath) === undefined &&
        !changes.length
      ) {
        throw new Error(`Unknown inspect field: ${field}`)
      }
      const decision = spec.decision?.(resolution)
      return {
        field,
        normalizedSource: decision?.source,
        reason: decision?.reason,
        ...('defaultValue' in spec
          ? { defaultValue: serializeConfig(spec.defaultValue) }
          : {}),
        userValue,
        normalizedValue: normalizedValue(normalized),
        ...(field.startsWith('env.')
          ? { envSource: keySources[field.slice(4)] }
          : {}),
        plans: plans.map((plan, index) => {
          const { id, bundler } = plan
          const groupId = groupIds[index] ?? id
          const key = histories.get(groupId)
          const path = spec[bundler]
          const config = configs[id]
          const result: InspectExplanation['plans'][number] = {
            id,
            bundler,
            platformValue:
              key && initial.has(key)
                ? initial.get(key)!
                : serializeConfig(undefined),
            changes: planChanges(groupId, id),
            finalValue: serializeConfig(readField(plan, planPath)),
          }
          if (path && config) {
            const value = Array.isArray(config)
              ? config.map((item) => readField(item, path))
              : readField(config, path)
            if (value !== undefined)
              result.mapping = { path, value: serializeConfig(value) }
          }
          if (field === 'output.base') {
            result.federationPublicPath =
              plan.federation?.entryStrategy?.publicPath
          }
          if (field === 'output.report') {
            const plugin =
              bundler === 'rspack'
                ? 'RsdoctorRspackPlugin'
                : 'ikaros:vite-build'
            result.reportPlugin =
              plan.output.report && pluginNames[id]?.includes(plugin)
                ? plugin
                : null
          }
          return result
        }),
      }
    },
  }
}
