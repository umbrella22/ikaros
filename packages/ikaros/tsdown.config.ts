import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type UserConfig } from 'tsdown'

const appStylus = '\0ikaros:app-stylus:'
const stylusImports = /^stylus(?:\/|$)/

// Bundle the adapters without installing their compiler peers in consumers.
const styleLoaders: UserConfig = {
  entry: {
    'sass-loader': fileURLToPath(import.meta.resolve('sass-loader')),
    'less-loader': fileURLToPath(import.meta.resolve('less-loader')),
    'missing-style-loader':
      'src/node/bundler/rspack/loaders/missing-style-loader.ts',
    'stylus-loader': 'src/node/bundler/rspack/loaders/stylus-loader.ts',
    'stylus-impl': fileURLToPath(import.meta.resolve('stylus-loader')),
  },
  target: 'node24',
  format: ['esm'],
  outDir: 'dist/loaders',
  clean: false,
  minify: true,
  dts: false,
  deps: {
    neverBundle: [/^(?:sass-embedded|sass|less)(?:\/|$)/],
    alwaysBundle: [stylusImports],
  },
  plugins: [
    {
      name: 'ikaros:app-stylus',
      // Resolve the loader's static imports (including its dependency visitor)
      // from the application URL supplied by the Stylus wrapper.
      resolveId(id) {
        if (stylusImports.test(id)) return appStylus + id
      },
      load(id) {
        if (!id.startsWith(appStylus)) return
        return `import { createRequire } from 'node:module'
          const from = new URL(import.meta.url).searchParams.get('from')
          export default createRequire(from)(${JSON.stringify(id.slice(appStylus.length))})`
      },
    },
    {
      name: 'ikaros:loader-licenses',
      generateBundle(_, bundle) {
        const notices = new Map<string, string>()
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          for (const id of Object.keys(chunk.modules)) {
            const root = id
              .replaceAll('\\', '/')
              .match(/^(.+\/node_modules\/((?:@[^/]+\/)?[^/]+))\//)
            if (!root || notices.has(root[2])) continue
            const license = readdirSync(root[1]).find((name) =>
              /^licen[cs]e(\.|$)/i.test(name),
            )
            if (!license) throw new Error('Missing license for ' + root[2])
            notices.set(root[2], readFileSync(join(root[1], license), 'utf8'))
          }
        }
        this.emitFile({
          type: 'asset',
          fileName: 'THIRD-PARTY-NOTICES.txt',
          source: [...notices]
            .map(([name, license]) => name + '\n' + license)
            .join('\n\n'),
        })
      },
    },
  ],
}

export default defineConfig(({ watch }) => {
  const isWatch = !!watch
  return [
    {
      format: ['esm'],
      clean: true,
      target: 'node24',
      deps: { alwaysBundle: [/^verkit(?:\/|$)/] },
      entry: {
        index: 'src/node/index.ts',
        cli: 'src/node/cli.ts',
        'shared/check-env': 'src/node/shared/check-env.ts',
        'entrypoints/config': 'src/node/entrypoints/config.ts',
        'entrypoints/plugin': 'src/node/entrypoints/plugin.ts',
        'entrypoints/adapter': 'src/node/entrypoints/adapter.ts',
        'entrypoints/testing': 'src/node/entrypoints/testing.ts',
        'browser/federation': 'src/browser/federation.ts',
      },
      outDir: 'dist',
      sourcemap: isWatch,
      minify: !isWatch,
      tsconfig: './tsconfig.build.json',
      dts: true,
      minifyWhitespace: !isWatch,
      keepNames: !isWatch,
    },
    styleLoaders,
  ]
})
