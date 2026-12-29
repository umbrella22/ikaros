import { resolve } from 'node:path'
import { Command, Option } from 'commander'
import fse from 'fs-extra'

import { createIkaros } from '../core/create-ikaros'
import { Command as IkarosCommand } from '../compile/compile-context'
import {
  addCommonCompileOptions,
  type CompileCliOptions,
} from '../compile/index'
import { logger } from '../shared/logger'
import { diffInspectReports, redactInspectReport } from './reports'

type InspectCliOptions = CompileCliOptions & {
  command: IkarosCommand
  output?: string
  explain?: string
  diff?: string[]
  redact?: boolean
}

async function startInspect(options: InspectCliOptions): Promise<void> {
  const { command, platform, config, output, explain, diff, redact } = options
  if (diff && diff.length !== 2) throw new Error('--diff requires two modes')
  const full = !diff && explain === undefined && !redact
  const inspectMode = async (mode?: string) => {
    const ikaros = await createIkaros({
      options: { mode, platform },
      configFile: config,
    })
    return ikaros.inspectConfig({
      command,
      explain,
      writeToDisk: full,
      outputFile: output,
    })
  }

  // dotenv temporarily populates process.env. Finish cleanup for the first
  // mode before loading the next. Never persist intermediate full reports.
  const first = await inspectMode(diff ? diff[0] : options.mode)
  let file = first.outputFile
  if (!full) {
    const report = diff
      ? diffInspectReports(first, await inspectMode(diff[1]), redact)
      : redact
        ? redactInspectReport(first)
        : { schemaVersion: first.schemaVersion, ...first.explanation }
    const text = JSON.stringify(report, null, 2) + '\n'
    if (!output) {
      process.stdout.write(text)
      return
    }
    file = resolve(output)
    await fse.outputFile(file, text)
  }
  logger.done({ text: `inspect 配置已写入 ${file}` })
}

export function commander(program: Command): void {
  const inspect = program
    .command('inspect')
    .description('Inspect resolved config')

  inspect.addOption(
    new Option('--command <type>', 'inspect as server or build mode')
      .choices([IkarosCommand.SERVER, IkarosCommand.BUILD])
      .default(IkarosCommand.BUILD),
  )
  inspect.option('-o, --output <file>', 'write inspect result to file')
  inspect.option(
    '--explain <field>',
    'trace a field through plugins and targets',
  )
  inspect.addOption(
    new Option('--diff <modes...>', 'compare two modes by plan id').conflicts([
      'mode',
      'explain',
    ]),
  )
  inspect.option(
    '--redact',
    'emit a shareable summary without configuration values',
  )
  addCommonCompileOptions(inspect)
  inspect.action(async (options: InspectCliOptions) => {
    try {
      await startInspect(options)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      process.stderr.write(`${message}\n`)
      process.exitCode = 1
    }
  })
}
