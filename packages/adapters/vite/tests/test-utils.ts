import type { BuildPlan } from '../src/types'

type Overrides = Partial<
  Omit<BuildPlan, 'output' | 'dev' | 'source' | 'adapterOptions'>
> & {
  source?: Partial<BuildPlan['source']>
  dev?: Partial<BuildPlan['dev']>
  output?: Partial<BuildPlan['output']>
  vite?: Partial<NonNullable<BuildPlan['adapterOptions']['vite']>>
}

export function createMinimalPlan({
  source,
  dev,
  output,
  vite,
  ...rest
}: Overrides = {}): BuildPlan {
  return {
    id: 'web',
    command: 'server',
    platform: 'web',
    target: 'web',
    bundler: 'vite',
    log: { level: 'normal' },
    app: { target: 'pc' },
    context: '/test/project',
    env: {},
    entries: {
      index: {
        html: '/test/project/index.html',
        import: '/test/project/src/index.ts',
      },
    },
    source: {
      define: {},
      extensions: ['.ts', '.tsx', '.js', '.jsx'],
      framework: 'none',
      browserslist: 'defaults',
      ...source,
      alias: { '@': '/test/project/src', ...source?.alias },
    },
    dev: { port: 3000, https: false, pages: false, ...dev },
    output: {
      base: '/',
      dir: 'dist',
      assetsDir: '',
      gzip: false,
      sourceMap: false,
      report: false,
      cache: false,
      checkCycles: false,
      ...output,
    },
    adapterOptions: {
      vite: { plugins: [], configFile: false, config: {}, ...vite },
    },
    capabilities: [],
    provenance: [],
    diagnostics: [],
    ...rest,
  }
}
