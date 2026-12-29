import type { LoaderContext } from '@rspack/core'

export default function missingStyleLoader(
  this: LoaderContext<{ message: string }>,
): never {
  throw new Error(this.getOptions().message)
}
