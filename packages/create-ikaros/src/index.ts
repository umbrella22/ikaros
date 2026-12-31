#!/usr/bin/env node
import { basename, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { cancel, intro, isCancel, outro, select, text } from '@clack/prompts'
import { version } from '../package.json' with { type: 'json' }
import { createProject, frameworks, templates } from './project'

const defaultName = 'ikaros-app'

const usage = `create-ikaros v${version}

  npm create ikaros@latest [目录] -- [选项]
  npm create ikaros@latest my-app -- --template vue-ts

  -t, --template <模板>  ${templates.join(', ')}
      --no-interactive   跳过提问，默认使用 ${defaultName} 和 vanilla-ts
  -h, --help             显示帮助
  -v, --version          显示版本

使用 . 在当前空目录创建项目。不会覆盖已有文件。`

function nextSteps(root: string) {
  const dir = relative(process.cwd(), root)
  const commands = []
  if (dir) {
    const path = dir.startsWith('-') ? './' + dir : dir
    const quoted =
      process.platform === 'win32'
        ? '"' + path + '"'
        : "'" + path.replaceAll("'", "'\\''") + "'"
    commands.push('cd ' + (/^[\w./-]+$/.test(path) ? path : quoted))
  }
  commands.push('npm install', 'npm run dev')
  return commands.map((command) => '  ' + command).join('\n')
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: 'string', short: 't' },
      'no-interactive': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })

  if (values.help) return process.stdout.write(usage + '\n')
  if (values.version) return process.stdout.write(version + '\n')
  if (positionals.length > 1) throw new Error('只能指定一个项目目录。')

  const interactive =
    !values['no-interactive'] && process.stdin.isTTY && process.stdout.isTTY
  if (interactive) intro(`Ikaros v${version} · 创建 Web 项目`)
  let template = values.template
  if (template !== undefined && !templates.includes(template)) {
    throw new Error(
      `未知模板 ${template}。可选模板有 ${templates.join(', ')}。`,
    )
  }

  const target =
    positionals[0] ??
    (interactive
      ? await text({
          message: '项目目录',
          placeholder: defaultName,
          defaultValue: defaultName,
        })
      : defaultName)
  if (isCancel(target)) return cancel('已取消创建。')
  if (!target.trim() || /[\x00-\x1f\x7f]/.test(target))
    throw new Error('项目目录不能为空或含有控制字符。')
  const root = resolve(target)

  if (!template && interactive) {
    const framework = await select({
      message: '选择框架',
      options: frameworks.map(({ value, label }) => ({ value, label })),
    })
    if (isCancel(framework)) return cancel('已取消创建。')
    const variant = await select({
      message: '选择语言',
      options: [
        { label: 'TypeScript', value: framework + '-ts' },
        { label: 'JavaScript', value: framework },
      ],
    })
    if (isCancel(variant)) return cancel('已取消创建。')
    template = variant
  }

  template ??= 'vanilla-ts'
  createProject(root, template)
  const message = `已创建 ${basename(root)}（${template}）`
  if (interactive) outro(message)
  else process.stdout.write(message + '\n')
  process.stdout.write('\n' + nextSteps(root) + '\n\n')
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(message + '\n')
  process.exitCode = 1
})
