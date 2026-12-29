import { spawn } from 'node:child_process'
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const runSmoke = process.env.IKAROS_RUN_EXAMPLE_SMOKE === '1'
const smokeIt = runSmoke ? it : it.skip
const repoRoot = resolve(__dirname, '../../../..')
const running: Array<{ kill: () => void }> = []

type ExampleCase = {
  name: string
  dir: string
}

const examples: ExampleCase[] = [
  { name: 'rspack vue3', dir: 'examples/vue3' },
  { name: 'rspack react', dir: 'examples/react' },
  { name: 'vite vue3', dir: 'examples/vue3-vite' },
]

const libraryExamples: ExampleCase[] = [
  { name: 'rspack react library', dir: 'examples/react-lib' },
  { name: 'rspack vue3 library', dir: 'examples/vue3-lib' },
]

afterEach(() => {
  for (const item of running.splice(0)) {
    item.kill()
  }
})

describe('examples smoke', () => {
  smokeIt(
    '应用只安装编译器即可编译五种样式扩展',
    async () => {
      const cwd = mkdtempSync(join(tmpdir(), 'ikaros-style-compilers-'))
      try {
        const modules = join(cwd, 'node_modules')
        mkdirSync(modules)
        const dependencies: Record<string, string> = {}
        for (const name of ['sass-embedded', 'less', 'stylus']) {
          symlinkSync(
            join(repoRoot, 'packages/ikaros/node_modules', name),
            join(modules, name),
            'junction',
          )
          dependencies[name] = '*'
        }
        writeFileSync(
          join(cwd, 'package.json'),
          JSON.stringify({
            name: 'style-compilers-example',
            version: '1.0.0',
            devDependencies: dependencies,
          }),
        )
        writeFileSync(join(cwd, 'index.html'), '<html><body></body></html>')
        const src = join(cwd, 'src')
        mkdirSync(src)
        const fixtures = {
          scss: '$n: 11px; .from-scss {width: $n * 2;}',
          sass: '$n: 13px\n.from-sass\n  width: $n * 2',
          less: '@n: 19px; .from-less {width: @n * 2;}',
          styl: 'n = 23px\n.from-styl\n  width n * 2',
          stylus: 'n = 29px\n.from-stylus\n  width n * 2',
        }
        const imports = []
        for (const [ext, source] of Object.entries(fixtures)) {
          writeFileSync(join(src, `sample.${ext}`), source)
          imports.push(`import './sample.${ext}'`)
        }
        writeFileSync(join(src, 'index.ts'), imports.join('\n'))
        await runCommand(
          process.execPath,
          [join(repoRoot, 'packages/ikaros/bin.mjs'), 'build'],
          cwd,
        )
        const css = readBuiltCss(cwd).replace(/\s/g, '')
        for (const [ext, width] of Object.entries({
          scss: 22,
          sass: 26,
          less: 38,
          styl: 46,
          stylus: 58,
        })) {
          expect(css).toContain(`.from-${ext}{width:${width}px`)
        }
      } finally {
        rmSync(cwd, { recursive: true, force: true })
      }
    },
    60_000,
  )

  smokeIt(
    'Vue 2.7 的 scoped SCSS 会写入构建产物',
    async () => {
      const cwd = join(repoRoot, 'examples/vue2.7')
      await runCommand('pnpm', ['exec', 'ikaros', 'build', '-m', 'dev'], cwd)

      const css = readBuiltCss(cwd)
      expect(css).toMatch(/\.app\[data-v-[\w-]+\]/)
      expect(css).toMatch(/width:\s*300px/)
    },
    60_000,
  )

  smokeIt.each(examples)(
    '$name build 输出关键产物',
    async (example) => {
      const cwd = join(repoRoot, example.dir)

      await runCommand('pnpm', ['exec', 'ikaros', 'build', '-m', 'dev'], cwd)

      expect(existsSync(join(cwd, 'dist', 'index.html'))).toBe(true)
    },
    60_000,
  )

  smokeIt.each([
    ...examples,
    { name: 'rspack vue2.7', dir: 'examples/vue2.7' },
  ])(
    '$name dev server 可响应',
    async (example) => {
      const cwd = join(repoRoot, example.dir)
      const child = spawn('pnpm', ['run', 'dev'], {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      running.push({
        kill: () => child.kill('SIGTERM'),
      })

      await waitForHttp('http://127.0.0.1:3000/', 30_000)
    },
    60_000,
  )

  smokeIt.each(libraryExamples)(
    '$name build 生成 package.json 声明的所有入口',
    async (example) => {
      const cwd = join(repoRoot, example.dir)

      await runCommand('pnpm', ['exec', 'ikaros', 'build', '-m', 'dev'], cwd)

      const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
      const entries = Object.values<string | Record<string, string>>(
        pkg.exports,
      )
      const targets = entries.flatMap((entry) =>
        typeof entry === 'string' ? [entry] : Object.values(entry),
      )
      for (const target of new Set([pkg.main, pkg.module, ...targets])) {
        expect(existsSync(join(cwd, target)), target).toBe(true)
      }
    },
    60_000,
  )
})

function readBuiltCss(cwd: string): string {
  const dist = join(cwd, 'dist')
  return globSync('**/*.css', { cwd: dist })
    .map((file) => readFileSync(join(dist, file), 'utf8'))
    .join('\n')
}

function runCommand(
  command: string,
  args: string[],
  cwd: string,
): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''

    child.stdout.on('data', (chunk) => {
      output += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      output += String(chunk)
    })
    child.on('close', (code) => {
      if (code === 0) {
        resolveRun()
      } else {
        rejectRun(new Error(output))
      }
    })
  })
}

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) {
        return
      }
      lastError = new Error(`HTTP ${response.status}`)
    } catch (error) {
      lastError = error
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 500))
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}
