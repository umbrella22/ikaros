import { knownField, readField } from './explain-field'
import type { InspectConfigResult } from './inspect-config'
import type { SerializedInspectValue as Value } from './serialize-config'

const targets = [
  'web',
  'electron-main',
  'electron-preload',
  'electron-renderer',
]

function alias(prefix: string) {
  const names = new Map<string, string>()
  return (name: string) => {
    if (!names.has(name)) names.set(name, `${prefix}-${names.size + 1}`)
    return names.get(name)!
  }
}

function planNames() {
  const custom = alias('plan')
  return (id: string) => (targets.includes(id) ? id : custom(id))
}

function plansById(report: InspectConfigResult) {
  return Object.fromEntries(
    report.buildPlans.map((plan) => {
      // Only filter native plugin slots. A user-defined "plugins" field in
      // source.define or a loader's options is still part of the configuration.
      const copy = { ...plan }
      for (const [section, keys] of [
        ['adapterOptions', ['rspack', 'vite']],
        ['electron', ['main', 'preload', 'renderer']],
      ] as const) {
        const value = plan[section]
        if (!isRecord(value)) continue
        const options = { ...value }
        copy[section] = options
        for (const key of keys) {
          if (!Object.hasOwn(options, key)) continue
          const config = comparableConfig(options[key])
          if (key === 'vite' && isRecord(config) && isRecord(config.config))
            config.config = comparableConfig(config.config)
          options[key] = config
        }
      }
      return [plan.id, copy]
    }),
  )
}

// A shareable report is an allowlist projection. Arbitrary key names, plugin
// payloads, config values, diagnostic messages and file paths can all contain
// private data, even when there is no obvious "token" or "password" key.
export function redactInspectReport(report: InspectConfigResult) {
  const planName = planNames()
  const pluginName = alias('plugin')
  const { diagnostics, explanation } = report
  const header = {
    schemaVersion: report.schemaVersion,
    redacted: true,
    command: report.command,
    platform: report.platform,
  }
  if (explanation) {
    return {
      ...header,
      field: knownField(explanation.field) ? explanation.field : '[Redacted]',
      plans: explanation.plans.map((plan) => ({
        id: planName(plan.id),
        bundler: plan.bundler,
        changes: plan.changes.map(({ hook, plugin }) => ({
          hook,
          plugin: pluginName(plugin),
        })),
        mapping: knownField(explanation.field) ? plan.mapping?.path : undefined,
        reportPlugin: plan.reportPlugin,
      })),
    }
  }
  return {
    ...header,
    env: {
      keyCount: Object.keys(diagnostics.env.keySources).length,
      fileCount: diagnostics.env.loadedFiles.length,
    },
    hooks: Object.fromEntries(
      Object.entries(diagnostics.hooks).map(([hook, plugins]) => [
        hook,
        plugins.map(pluginName),
      ]),
    ),
    buildPlans: report.buildPlans.map((plan) => {
      const { id } = plan
      const items = readField(plan, 'diagnostics')
      const levels = Array.isArray(items)
        ? items.map((item) => readField(item, 'level'))
        : []
      const capabilities = readField(plan, 'capabilities')
      const enabled = [
        'gzip',
        'cache',
        'report',
        'checkCycles',
        'sourceMap',
      ].filter((key) => readField(plan, `output.${key}`) === true)
      return {
        id: planName(id),
        bundler: diagnostics.planBundlers[id],
        enabled,
        unsupported: Array.isArray(capabilities)
          ? capabilities
              .filter((item) => readField(item, 'status') === 'unsupported')
              .map((item) => readField(item, 'id'))
              .filter(
                (id) =>
                  typeof id === 'string' &&
                  (id === 'federation' || knownField(id)),
              )
          : [],
        errors: levels.filter((level) => level === 'error').length,
        warnings: levels.filter((level) => level === 'warning').length,
        pluginCount: diagnostics.planBundlerPluginNames[id]?.length ?? 0,
      }
    }),
  }
}

function isRecord(value: Value | undefined): value is Record<string, Value> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// A plugin instance can hold an entire plan, an SDK, or run-specific state.
// Compare its public identity and the generated config, not its private fields.
function comparableConfig(value: Value): Value {
  if (Array.isArray(value)) return value.map(comparableConfig)
  if (!isRecord(value)) return value
  const config = { ...value }
  delete config.plugins
  return config
}

function comparable(report: InspectConfigResult): Record<string, Value> {
  const configs = report.bundlerConfigs
  return {
    env: report.env,
    envSources: report.diagnostics.env.keySources,
    buildPlans: plansById(report),
    bundlerConfigs: Object.fromEntries(
      Object.entries(configs).map(([id, config]) => [
        id,
        comparableConfig(config),
      ]),
    ),
    bundlerPlugins: report.diagnostics.planBundlerPluginNames,
  }
}

interface Difference {
  path: string
  kind: 'added' | 'removed' | 'changed'
  before?: Value
  after?: Value
  count?: number
}

function safePath(parts: string[], planName: (id: string) => string) {
  const [section, id, ...rest] = parts
  if (section === 'env' || section === 'envSources') return section
  const path = rest.join('.')
  const suffix =
    knownField(path) ||
    [
      'bundler',
      'mode',
      'output.publicPath',
      'base',
      'output.path',
      'build.outDir',
      'server.port',
      'devServer.port',
      'federation.role',
    ].includes(path)
      ? path
      : rest.length
        ? '[Redacted]'
        : ''
  return [section, planName(id), suffix].filter(Boolean).join('.')
}

export function diffInspectReports(
  before: InspectConfigResult,
  after: InspectConfigResult,
  redact = false,
) {
  const changes: Difference[] = []
  const groups = new Map<string, Difference>()
  const planName = planNames()
  function compare(
    left: Value | undefined,
    right: Value | undefined,
    parts: string[],
  ) {
    if (left === right) return
    if (isRecord(left) && isRecord(right)) {
      const keys = new Set([...Object.keys(left), ...Object.keys(right)])
      for (const key of [...keys].sort()) {
        compare(
          Object.hasOwn(left, key) ? left[key] : undefined,
          Object.hasOwn(right, key) ? right[key] : undefined,
          [...parts, key],
        )
      }
      return
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      for (let index = 0; index < Math.max(left.length, right.length); index++)
        compare(left[index], right[index], [...parts, String(index)])
      return
    }
    const kind =
      left === undefined ? 'added' : right === undefined ? 'removed' : 'changed'
    if (redact) {
      const path = safePath(parts, planName)
      const key = kind + ':' + path
      const group = groups.get(key)
      if (group) group.count = (group.count ?? 1) + 1
      else groups.set(key, { path, kind })
      return
    }
    const path = parts
      .map((key, i) =>
        /^[\w-]+$/.test(key)
          ? (i ? '.' : '') + key
          : `[${JSON.stringify(key)}]`,
      )
      .join('')
    changes.push({ path, kind, before: left, after: right })
  }
  compare(comparable(before), comparable(after), [])
  return {
    schemaVersion: 1 as const,
    redacted: redact,
    ...(!redact ? { from: before.mode, to: after.mode } : {}),
    changes: redact ? [...groups.values()] : changes,
  }
}
