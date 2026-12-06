import { isAbsolute, resolve } from 'node:path'

import { mergeConfig, type InlineConfig } from 'vite'

import type { ViteBuildPlan } from './vite-build-plan'

/**
 * Keep ikaros semantics as the default, while allowing an explicit native
 * Vite override for options that do not belong in the cross-bundler surface.
 */
export const applyViteAdvancedConfig = (
  generatedConfig: InlineConfig,
  params: Pick<ViteBuildPlan, 'context' | 'adapterOptions'>,
): InlineConfig => {
  const advancedConfig = params.adapterOptions.vite?.config ?? {}
  const configFile = params.adapterOptions.vite?.configFile ?? false
  const mergedConfig = mergeConfig(
    generatedConfig,
    advancedConfig as InlineConfig,
  ) as InlineConfig

  return {
    ...mergedConfig,
    configFile: configFile
      ? isAbsolute(configFile)
        ? configFile
        : resolve(params.context, configFile)
      : false,
  }
}
