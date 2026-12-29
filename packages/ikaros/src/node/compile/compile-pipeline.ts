import { collectAdapterConfigFiles } from '../federation/build-plan'
import { resolveBuildSession } from './resolve-build-session'
import { logger } from '../shared/logger'
import {
  Command,
  createCompileContext,
  type CompileContext,
  type CompileServeParams,
} from './compile-context'

export interface CompileResult {
  watchFiles: string[]
}

export async function runCompile(
  params: CompileServeParams,
): Promise<CompileResult> {
  let ctx: CompileContext | undefined

  try {
    ctx = await createCompileContext(params)

    const { platform, compileContext, plans, pluginManager, executor } =
      await resolveBuildSession(ctx)
    const federationErrors: string[] = []
    for (const plan of plans) {
      if (!plan.federation) continue
      for (const diagnostic of plan.diagnostics) {
        if (
          diagnostic.source !== 'federation' &&
          diagnostic.source !== 'adapter-capabilities'
        )
          continue
        if (diagnostic.level === 'error')
          federationErrors.push(diagnostic.message)
        if (
          diagnostic.source === 'federation' &&
          diagnostic.level === 'warning'
        ) {
          logger.warning({ text: diagnostic.message })
        }
      }
    }
    if (federationErrors.length) {
      throw new Error(federationErrors.join('\n'))
    }
    await platform.run({
      command: ctx.command,
      plans,
      compileContext,
      pluginManager,
      executor,
      logger,
    })

    return {
      watchFiles: collectAdapterConfigFiles(plans),
    }
  } catch (error) {
    if (ctx?.command === Command.SERVER && !ctx.registerCleanup) {
      ctx.envCleanup()
    }
    throw error
  } finally {
    if (ctx && ctx.command !== Command.SERVER) {
      ctx.envCleanup()
    }
  }
}
