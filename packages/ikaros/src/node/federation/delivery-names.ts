import { federationContainerName, type FederationBundleRemote } from './types'

export function deliveryNameIssues(remotes: readonly FederationBundleRemote[]) {
  const issues: { index: number; message: string }[] = []
  const names = new Set<string>()
  for (const [index, { name }] of remotes.entries()) {
    const key = name.toLowerCase()
    if (
      !federationContainerName.test(name) ||
      Object.hasOwn(Object.prototype, name) ||
      key === 'prototype'
    ) {
      issues.push({
        index,
        message: `Invalid federation delivery remote name "${name}"`,
      })
    } else if (names.has(key)) {
      issues.push({
        index,
        message: `Duplicate federation delivery remote name "${name}"`,
      })
    }
    names.add(key)
  }
  return issues
}
