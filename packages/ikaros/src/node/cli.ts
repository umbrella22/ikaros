import { program } from 'commander'

import { version } from '../../package.json'
import * as compile from './compile/index'
import * as inspect from './inspect'
import { logger } from './shared/logger'

async function runCli(): Promise<void> {
  program.version(version, '-v, --version')
  compile.commander(program)
  inspect.commander(program)
  await program.parseAsync()
}

void runCli().catch((err) => {
  const message = err instanceof Error ? err.message : String(err)
  logger.error({ text: message })
  process.exitCode = 1
})
