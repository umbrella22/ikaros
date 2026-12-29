import { randomUUID } from 'node:crypto'
import {
  lstat,
  readFile,
  readdir,
  realpath,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises'
import {
  dirname,
  basename,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep,
} from 'node:path'
import type { Compilation, Compiler, RspackPluginInstance } from '@rspack/core'

import type { CompileContext } from '../compile/compile-context'
import { deliveryNameIssues } from './delivery-names'
import {
  createDeliveryReport,
  describeRemote,
  type DeliveryHost,
  type DeliverySource,
} from './delivery-report'
import type { FederationBundleRemote } from './types'

const pluginName = 'IkarosFederationDelivery'
// The desktop adapter and CLI can load distinct installations of the same core.
const deliveryPlugin = Symbol.for('@ikaros-cli/ikaros/federation-delivery/v4')
const indexName = 'remotes-manifest.json'
const reportName = 'federation-delivery.json'
const manifestName = 'mf-manifest.json'
type DeliveryContext = Pick<CompileContext, 'context' | 'contextRequire'>

interface RemoteSource {
  name: string
  manifest: string
  root: string
  source: DeliverySource
}

function within(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

function overlaps(first: string, second: string): boolean {
  return within(first, second) || within(second, first)
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

// Resolve the nearest existing ancestor as output directories may not exist yet.
async function canonicalOutput(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (!isMissing(error)) throw error
    const parent = dirname(path)
    if (parent === path) throw error
    const existing = await lstat(path).catch((cause: unknown) => {
      if (!isMissing(cause)) throw cause
    })
    if (existing?.isSymbolicLink()) throw error
    return join(await canonicalOutput(parent), basename(path))
  }
}

async function assertNoOutputLinks(
  output: string,
  assets: Iterable<string>,
): Promise<void> {
  const checked = new Set<string>()
  for (const asset of assets) {
    let path = join(output, asset)
    while (path !== output && !checked.has(path)) {
      const stat = await lstat(path).catch((error: unknown) => {
        if (
          !isMissing(error) &&
          (error as NodeJS.ErrnoException).code !== 'ENOTDIR'
        ) {
          throw error
        }
      })
      if (stat?.isSymbolicLink()) {
        throw new Error(
          `Federation delivery output "${path}" is a symbolic link`,
        )
      }
      checked.add(path)
      path = dirname(path)
    }
  }
}

function safeAssetPath(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    throw new Error('Expected a non-empty relative asset path')
  }
  for (const part of value.split('/')) {
    if (
      !part ||
      part === '.' ||
      part === '..' ||
      /[\\%:#?\u0000-\u001f\u007f]/.test(part)
    ) {
      throw new Error(`Invalid relative asset path "${value}"`)
    }
  }
  return value
}

function inspectObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected an object in the Module Federation manifest')
  }
  return value as Record<string, unknown>
}

function validateManifest(
  contents: Buffer,
  remote: RemoteSource,
  assets: Map<string, Buffer>,
) {
  const manifest = inspectObject(JSON.parse(contents.toString('utf8')))
  const metadata = inspectObject(manifest.metaData)
  if (
    metadata.name !== remote.name ||
    (manifest.name !== undefined && manifest.name !== remote.name)
  ) {
    throw new Error(
      `Manifest name does not match "${remote.name}" (metaData.name is "${metadata.name}")`,
    )
  }

  // Even when the manifest loader can infer the entry URL, the compiled
  // remote needs automatic public path resolution for chunks and styles.
  if (metadata.publicPath !== 'auto') {
    throw new Error(
      'The manifest must use a relocatable metaData.publicPath ("auto")',
    )
  }

  const buildVersion = metadata.buildInfo
    ? inspectObject(metadata.buildInfo).buildVersion
    : undefined
  if (typeof buildVersion !== 'string') {
    throw new Error('Expected a string metaData.buildInfo.buildVersion')
  }
  if (manifest.remotes !== undefined) {
    if (!Array.isArray(manifest.remotes)) {
      throw new Error(
        'Expected a "remotes" array in the Module Federation manifest',
      )
    }
    for (const dependency of manifest.remotes) inspectObject(dependency)
  }
  if (metadata.types !== undefined) {
    const types = inspectObject(metadata.types)
    for (const field of ['path', 'name', 'zip', 'api']) {
      if (typeof types[field] !== 'string') {
        throw new Error(`Expected a string metaData.types.${field}`)
      }
    }
  }
  if (metadata.ssrRemoteEntry) {
    const ssr = inspectObject(metadata.ssrRemoteEntry)
    if (typeof ssr.path !== 'string' || typeof ssr.name !== 'string') {
      throw new Error(
        'Expected strings for metaData.ssrRemoteEntry.path and name',
      )
    }
  }

  const entry = inspectObject(metadata.remoteEntry)
  if (
    typeof entry.path !== 'string' ||
    typeof entry.type !== 'string' ||
    !entry.type
  ) {
    throw new Error('Invalid metaData.remoteEntry path or type')
  }
  const directory = entry.path.replace(/^\.\//, '').replace(/\/$/, '')
  const entryFile = safeAssetPath(entry.name)
  const entryPath =
    directory && directory !== '.'
      ? `${safeAssetPath(directory)}/${entryFile}`
      : entryFile
  if (
    entry.path.startsWith('/') ||
    !assets.has(entryPath) ||
    entryPath === basename(remote.manifest)
  ) {
    throw new Error(
      `Invalid or missing metaData.remoteEntry asset "${entryPath}"`,
    )
  }

  const shared: Record<string, unknown>[] = []
  for (const group of ['shared', 'exposes'] as const) {
    const items = manifest[group]
    if (!Array.isArray(items)) {
      throw new Error(
        `Expected a "${group}" array in the Module Federation manifest`,
      )
    }
    for (const item of items) {
      const declaration = inspectObject(item)
      if (group === 'shared') shared.push(declaration)
      const assetGroup = inspectObject(declaration.assets)
      for (const kind of ['js', 'css'] as const) {
        const phases = inspectObject(assetGroup[kind])
        for (const phase of ['sync', 'async'] as const) {
          const entries = phases[phase]
          if (!Array.isArray(entries)) {
            throw new Error(
              `Expected a "${group}.assets.${kind}.${phase}" array`,
            )
          }
          for (const value of entries) {
            const asset = safeAssetPath(value)
            if (!assets.has(asset))
              throw new Error(`Missing manifest asset "${asset}"`)
          }
        }
      }
    }
  }
  return { buildVersion, shared }
}

async function collectTree(root: string): Promise<Map<string, Buffer>> {
  const assets = new Map<string, Buffer>()
  async function walk(prefix: string): Promise<void> {
    const items = await readdir(join(root, prefix), { withFileTypes: true })
    items.sort((a, b) => a.name.localeCompare(b.name))
    const names = new Set<string>()
    for (const item of items) {
      const key = assetKey(item.name)
      if (names.has(key))
        throw new Error(
          `Conflicting remote asset "${item.name}" in "${prefix}"`,
        )
      names.add(key)
      const path = safeAssetPath(prefix ? `${prefix}/${item.name}` : item.name)
      if (item.isDirectory()) {
        await walk(path)
      } else if (item.isFile()) {
        assets.set(path, await readFile(join(root, path)))
      } else {
        throw new Error(
          `Remote asset "${path}" must be a regular file or directory (symbolic links are unsupported)`,
        )
      }
    }
  }
  await walk('')
  return assets
}

// Asset keys share a filesystem even when differing only in case or normalization.
function assetKey(path: string): string {
  return path.replaceAll('\\', '/').normalize('NFC').toLowerCase()
}

function checkAssetCollision(
  hostAsset: string,
  owned: ReadonlySet<string>,
): void {
  // Rspack strips query strings from the emitted filenames.
  const path = posix.normalize(assetKey(hostAsset.split('?')[0]))
  const key = path.replace(/\/$/, '')
  if (
    !key ||
    key === '.' ||
    key === '..' ||
    key.startsWith('../') ||
    posix.isAbsolute(path) ||
    /^[a-z]:/.test(key)
  ) {
    throw new Error(
      `Invalid Host asset path "${hostAsset}" for federation delivery`,
    )
  }
  if (
    Array.from(owned).some(
      (asset) =>
        key === asset ||
        key.startsWith(`${asset}/`) ||
        asset.startsWith(`${key}/`),
    )
  ) {
    throw new Error(
      `Federation delivery output conflicts with Host asset "${hostAsset}"`,
    )
  }
}

export function isFederationDeliveryPlugin(
  plugin: unknown,
): plugin is FederationDeliveryPlugin {
  return (
    typeof plugin === 'object' &&
    plugin !== null &&
    deliveryPlugin in plugin &&
    plugin[deliveryPlugin] === true &&
    'assertSafeOutputPaths' in plugin &&
    typeof plugin.assertSafeOutputPaths === 'function'
  )
}

export class FederationDeliveryPlugin implements RspackPluginInstance {
  readonly [deliveryPlugin] = true

  constructor(
    private readonly context: DeliveryContext,
    private readonly remotes: readonly FederationBundleRemote[],
    private readonly host: DeliveryHost = {},
  ) {}

  private async resolveSources(): Promise<RemoteSource[]> {
    const [issue] = deliveryNameIssues(this.remotes)
    if (issue) throw new Error(issue.message)
    const sources: RemoteSource[] = []
    for (const { name, from } of this.remotes) {
      const specifier =
        'dir' in from
          ? resolve(this.context.context, from.dir, manifestName)
          : `${from.package}/${safeAssetPath((from.subpath ?? manifestName).replace(/^\.\//, ''))}`
      try {
        if (
          !('dir' in from) &&
          !/^(?:@[a-z\d][a-z\d_.~-]*\/)?[a-z\d][a-z\d_.~-]*$/i.test(
            from.package,
          )
        ) {
          throw new Error(`Invalid npm package name "${from.package}"`)
        }
        const path =
          'dir' in from
            ? specifier
            : this.context.contextRequire.resolve(specifier)
        const stat = await lstat(path)
        if (!stat.isFile() || !basename(path).endsWith('.json')) {
          throw new Error('Expected a regular JSON manifest file')
        }
        const manifest = await realpath(path)
        const root = dirname(manifest)
        const conflict = sources.find((source) => overlaps(source.root, root))
        if (conflict) {
          throw new Error(
            `Source "${root}" overlaps remote "${conflict.name}" source "${conflict.root}"`,
          )
        }
        sources.push({
          name,
          manifest,
          root,
          source:
            'dir' in from
              ? { type: 'directory' }
              : { type: 'package', package: from.package },
        })
      } catch (cause) {
        throw new Error(
          `Cannot resolve federation remote "${name}" from "${specifier}": ${(cause as Error).message}`,
          { cause },
        )
      }
    }
    return sources
  }

  private async checkOutputPaths(
    sources: readonly RemoteSource[],
    outputPaths: readonly string[],
  ): Promise<void> {
    for (const path of outputPaths) {
      const output = await canonicalOutput(path)
      for (const source of sources) {
        if (overlaps(source.root, output)) {
          throw new Error(
            `Federation remote "${source.name}" source "${source.root}" overlaps build output "${path}"`,
          )
        }
      }
    }
  }

  /** Guard adapters that prepare output directories before starting the compiler. */
  async assertSafeOutputPaths(outputPaths: readonly string[]): Promise<void> {
    await this.checkOutputPaths(await this.resolveSources(), outputPaths)
  }

  apply(compiler: Compiler): void {
    const deliveries = new WeakMap<
      Compilation,
      {
        index: string
        owned: Set<string>
        generated: Map<string, Buffer>
      }
    >()
    const verify = (compilation: Compilation) => {
      const delivery = deliveries.get(compilation)
      if (!delivery) return
      for (const asset of compilation.getAssets()) {
        const original = delivery.generated.get(asset.name)
        if (original?.equals(asset.source.buffer())) continue
        checkAssetCollision(asset.name, delivery.owned)
      }
      for (const path of delivery.generated.keys()) {
        if (!compilation.getAsset(path)) {
          throw new Error(
            `Federation delivery asset "${path}" was removed before emit`,
          )
        }
      }
    }
    compiler.hooks.afterEmit.tapPromise(
      { name: pluginName, stage: Infinity },
      async (compilation) => {
        const delivery = deliveries.get(compilation)
        if (!delivery || compilation.errors.length) return
        verify(compilation)

        // Rspack has written the complete tree. Commit the index separately on the
        // production filesystem so a failed asset write cannot publish an index.
        const path = join(compiler.outputPath, indexName)
        const temporary = join(
          compiler.outputPath,
          `.${indexName}.${randomUUID()}.tmp`,
        )
        try {
          await writeFile(temporary, delivery.index, { flag: 'wx' })
          await rename(temporary, path)
        } catch (cause) {
          await unlink(temporary).catch((cleanup: unknown) => {
            if (!isMissing(cleanup)) {
              throw new AggregateError(
                [cause, cleanup],
                `Cannot publish or clean up federation index "${path}"`,
              )
            }
          })
          throw new Error(`Cannot publish federation index "${path}"`, {
            cause,
          })
        }
      },
    )
    compiler.hooks.thisCompilation.tap(pluginName, (compilation) => {
      const owned = new Set<string>([indexName, reportName])
      const RawSource = compiler.webpack.sources.RawSource
      compilation.hooks.processAssets.tapPromise(
        {
          name: pluginName,
          stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_REPORT,
        },
        async () => {
          try {
            const sources = await this.resolveSources()
            await this.checkOutputPaths(sources, [compiler.outputPath])
            const output = new Map<string, Buffer>()
            const index: { name: string; entry: string }[] = []
            const reports: ReturnType<typeof describeRemote>[] = []
            const issues: string[] = []
            for (const remote of sources) {
              const prefix = `remotes/${remote.name}`
              owned.add(assetKey(prefix))
              try {
                const assets = await collectTree(remote.root)
                const file = basename(remote.manifest)
                const contents = assets.get(file)
                if (!contents) throw new Error(`Missing manifest "${file}"`)
                const manifest = validateManifest(contents, remote, assets)
                for (const [name, content] of assets) {
                  output.set(`${prefix}/${name}`, content)
                }
                const entry = {
                  name: remote.name,
                  entry: `./${prefix}/${encodeURIComponent(file)}`,
                }
                index.push(entry)
                reports.push(
                  describeRemote(
                    this.host,
                    entry,
                    remote.source,
                    manifest,
                    assets,
                    issues,
                  ),
                )
              } catch (cause) {
                throw new Error(
                  `Cannot bundle federation remote "${remote.name}" from "${remote.manifest}": ${(cause as Error).message}`,
                  { cause },
                )
              }
            }

            if (issues.length && this.host.strictVersionCheck === 'error') {
              throw new Error(issues.join('\n'))
            }
            for (const issue of issues)
              compilation.warnings.push(new Error(issue))
            const serializedIndex = `${JSON.stringify(index, null, 2)}\n`
            output.set(
              reportName,
              createDeliveryReport(this.host, serializedIndex, reports),
            )
            for (const { name } of compilation.getAssets())
              checkAssetCollision(name, owned)
            await assertNoOutputLinks(compiler.outputPath, [
              ...output.keys(),
              indexName,
            ])
            for (const [path, contents] of output) {
              compilation.emitAsset(path, new RawSource(contents))
            }
            deliveries.set(compilation, {
              index: serializedIndex,
              owned,
              generated: output,
            })
          } catch (error) {
            compilation.errors.push(error as Error)
          }
        },
      )
    })
    compiler.hooks.shouldEmit.tap(
      { name: pluginName, stage: Infinity },
      (compilation) => {
        if (!deliveries.has(compilation) || compilation.errors.length)
          return false
        try {
          verify(compilation)
        } catch (error) {
          compilation.errors.push(error as Error)
          return false
        }
      },
    )
    compiler.hooks.emit.tap({ name: pluginName, stage: Infinity }, verify)
  }
}

export function createFederationDeliveryPlugin(
  context: DeliveryContext,
  remotes: readonly FederationBundleRemote[],
  host?: DeliveryHost,
): FederationDeliveryPlugin {
  return new FederationDeliveryPlugin(context, remotes, host)
}
