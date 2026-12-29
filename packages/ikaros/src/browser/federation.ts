export interface FederationIndexEntry {
  name: string
  entry: string
}

export interface FederationIndexOptions {
  overrides?: Readonly<Record<string, string>>
}

function resolveEntry(
  value: unknown,
  base: string,
  description: string,
): string {
  if (typeof value === 'string' && value.length > 0 && !/[\s\\]/.test(value)) {
    try {
      const url = new URL(value, base)
      if (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        !url.username &&
        !url.password
      ) {
        return url.href
      }
    } catch {
      // Report the index entry or override that supplied the invalid URL.
    }
  }
  throw new Error(`Invalid federation entry URL for ${description}`)
}

/** Fetch the deployment index and resolve entries from its final response URL. */
export async function loadFederationIndex(
  url: string | URL,
  { overrides }: FederationIndexOptions = {},
): Promise<FederationIndexEntry[]> {
  const response = await fetch(url, { cache: 'no-cache' })
  if (!response.ok) {
    throw new Error(
      `Cannot fetch federation index "${url}" (HTTP ${response.status})`,
    )
  }

  const base = response.url
  let document: unknown
  try {
    document = await response.json()
  } catch (cause) {
    throw new Error(`Invalid JSON in federation index "${base}"`, { cause })
  }
  if (!Array.isArray(document)) {
    throw new Error(`Federation index "${base}" must be an array`)
  }

  const index = new Map<string, FederationIndexEntry>()
  for (const [position, item] of document.entries()) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.name !== 'string' ||
      !item.name ||
      /[\s/@\\\u0000-\u001f\u007f]/.test(item.name) ||
      Object.hasOwn(Object.prototype, item.name)
    ) {
      throw new Error(
        `Invalid remote name at item ${position} in federation index "${base}"`,
      )
    }
    const { name } = item
    if (index.has(name)) {
      throw new Error(
        `Duplicate remote "${name}" in federation index "${base}"`,
      )
    }
    index.set(name, {
      name,
      entry: resolveEntry(item.entry, base, `remote "${name}" in "${base}"`),
    })
  }

  for (const [name, entry] of Object.entries(overrides ?? {})) {
    const remote = index.get(name)
    if (!remote) {
      throw new Error(
        `Unknown federation override "${name}" for index "${base}"`,
      )
    }
    remote.entry = resolveEntry(entry, base, `override "${name}"`)
  }
  return [...index.values()]
}
