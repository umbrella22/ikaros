import { createRequire } from 'node:module'
import { join } from 'node:path'

export function createProjectRequire(context: string): NodeJS.Require {
  return createRequire(join(context, 'package.json'))
}

export function isModuleNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'MODULE_NOT_FOUND'
}

export function resolveOptionalDependency(
  projectRequire: NodeJS.Require,
  dependency: string,
): string | undefined {
  try {
    return projectRequire.resolve(dependency)
  } catch (error) {
    if (isModuleNotFound(error)) return undefined
    throw error
  }
}

export function missingOptionalDependency(
  feature: string,
  packages: string,
): Error {
  return new Error(
    `${feature} 需要安装项目依赖。请在项目目录运行 pnpm add -D ${packages} 后重试。`,
  )
}

export function loadOptionalDependency<T>(
  context: string,
  dependency: string,
  feature: string,
  packages = dependency,
): T {
  const projectRequire = createProjectRequire(context)
  const resolved = resolveOptionalDependency(projectRequire, dependency)
  if (!resolved) {
    throw missingOptionalDependency(feature, packages)
  }
  return projectRequire(resolved) as T
}
