import type { Configuration } from '@rspack/core'

import { isFederationDeliveryPlugin } from '../../federation/bundle-remotes'

export async function preflightFederationDelivery(
  configs: Configuration[],
  additionalOutputPaths: readonly string[] = [],
): Promise<boolean> {
  const plugins = configs.flatMap(({ plugins }) =>
    (plugins ?? []).filter(isFederationDeliveryPlugin),
  )
  if (!plugins.length) return false
  const paths = [
    ...configs.flatMap(({ output }) => (output?.path ? [output.path] : [])),
    ...additionalOutputPaths,
  ]
  await Promise.all(
    plugins.map((plugin) => plugin.assertSafeOutputPaths(paths)),
  )
  return true
}
