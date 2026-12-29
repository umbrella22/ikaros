import { join } from 'node:path'
import type { LoaderContext } from '@rspack/core'

// stylus-loader imports both the compiler and its dependency visitor at module
// scope. Scope the module cache to the app, even when one CLI builds several.
export default function stylusLoader(this: LoaderContext, source: string) {
  const url = new URL('./stylus-impl.mjs', import.meta.url)
  url.searchParams.set('from', join(this.rootContext, 'package.json'))
  // Enter callback mode before the first await so Rspack waits for render().
  const callback = this.async()
  import(url.href)
    .then(({ default: load }) => load.call(this, source))
    .catch(callback)
}
