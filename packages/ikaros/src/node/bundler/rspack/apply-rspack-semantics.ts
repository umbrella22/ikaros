import type { Configuration, Plugin, RuleSetRule } from '@rspack/core'

import type { PluginManager } from '../../core/plugin-manager'
import type { BuildPlan } from '../../build-plan'
import {
  createRspackSemanticRegistry,
  getRspackItemId,
  type RspackPluginValue,
} from './semantic-registry'

export async function applyRspackSemanticHooks<TConfig>(
  config: TConfig,
  pluginManager: PluginManager,
  plan?: BuildPlan,
): Promise<TConfig> {
  if (Array.isArray(config)) {
    const configs = []
    for (const item of config) {
      configs.push(await applyRspackSemanticHooks(item, pluginManager, plan))
    }
    return configs as TConfig
  }

  const rspackConfig = config as Configuration
  const rules = createRspackSemanticRegistry<RuleSetRule>(
    'rule',
    (rspackConfig.module?.rules ?? []).map((rule, index) => ({
      id: getRspackItemId(rule) ?? `config:rule:${index}`,
      value: rule as RuleSetRule,
    })),
  )
  const plugins = createRspackSemanticRegistry<RspackPluginValue>(
    'plugin',
    (rspackConfig.plugins ?? []).map((plugin, index) => ({
      id: getRspackItemId(plugin) ?? `config:plugin:${index}`,
      value: plugin,
    })),
  )

  await pluginManager.applyRspackRules(rules, plan)
  await pluginManager.applyRspackPlugins(plugins, plan)
  const nextRules = rules.values()
  const nextPlugins = flattenRspackPlugins(plugins.values())
  const nextConfig: Configuration = { ...rspackConfig }

  if (rspackConfig.module || nextRules.length > 0) {
    nextConfig.module = {
      ...rspackConfig.module,
      rules: nextRules,
    }
  }

  if (rspackConfig.plugins || nextPlugins.length > 0) {
    nextConfig.plugins = nextPlugins
  }

  return nextConfig as TConfig
}

function flattenRspackPlugins(values: RspackPluginValue[]): Plugin[] {
  return values.flatMap((plugin) => {
    return Array.isArray(plugin) ? plugin : [plugin]
  })
}
