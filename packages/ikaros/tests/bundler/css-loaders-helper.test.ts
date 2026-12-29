import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildCssLoaders,
  type CssLoaderOptions,
} from '../../src/node/bundler/rspack/css-loaders-helper'
import { getRspackItemId } from '../../src/node/bundler/rspack/semantic-registry'

describe('Rspack style loaders', () => {
  const loaders = join(import.meta.dirname, '../../dist/loaders')
  let context: string
  beforeEach(() => {
    context = realpathSync(mkdtempSync(join(tmpdir(), 'ikaros-styles-')))
  })
  afterEach(() => rmSync(context, { recursive: true, force: true }))

  function compiler(name: string) {
    const dir = join(context, 'node_modules', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name,
        exports: { import: './index.mjs', require: './index.cjs' },
      }),
    )
    writeFileSync(
      join(dir, 'index.mjs'),
      "throw new Error('must not import an unused compiler')",
    )
    return join(dir, 'index.mjs')
  }

  function loader(ext: string, css?: CssLoaderOptions, dev = false) {
    const rule = buildCssLoaders(context, dev, css).find((item) =>
      item.test.test('style.' + ext),
    )!
    expect(getRspackItemId(rule)).toBe('style:' + ext)
    expect(rule.type).toBe('css/auto')
    return rule.use[1]
  }

  it('普通 CSS 只用 Lightning CSS，缺编译器时到实际使用才报告安装命令', () => {
    const rules = buildCssLoaders(context, false, {
      lightningcss: { targets: 'defaults' },
    })
    expect(rules).toHaveLength(6)
    for (const rule of rules) {
      expect(rule.use[0]).toEqual({
        loader: 'builtin:lightningcss-loader',
        options: { targets: 'defaults' },
      })
    }
    expect(
      rules.find((rule) => getRspackItemId(rule) === 'style:css')?.use,
    ).toHaveLength(1)
    for (const [ext, name] of Object.entries({
      scss: 'sass-embedded',
      sass: 'sass-embedded',
      less: 'less',
      stylus: 'stylus',
      styl: 'stylus',
    })) {
      expect(loader(ext)).toEqual({
        loader: join(loaders, 'missing-style-loader.mjs'),
        options: { message: expect.stringContaining('pnpm add -D ' + name) },
      })
    }
  })

  it('使用应用的 ESM 入口，Sass 优先 embedded，允许显式选择', () => {
    const sass = compiler('sass')
    expect(loader('scss').options.implementation).toBe(sass)
    const embedded = compiler('sass-embedded')
    expect(loader('scss').options.implementation).toBe(embedded)
    expect(
      loader('sass', { sass: { implementation: 'sass' } }).options
        .implementation,
    ).toBe(sass)
    expect(
      loader('sass', { sass: { implementation: 'missing-compiler' } }).options
        .message,
    ).toContain('missing-compiler')
  })

  it.each([
    ['sass/private', 'ERR_PACKAGE_PATH_NOT_EXPORTED'],
    ['node:fs', 'ERR_INVALID_URL_SCHEME'],
  ])(
    '显式配置 %s 解析异常时立即报告配置项并保留原因',
    (implementation, code) => {
      compiler('sass')
      expect(() =>
        buildCssLoaders(context, false, { sass: { implementation } }),
      ).toThrow(
        expect.objectContaining({
          message: expect.stringContaining(
            'bundle.rspack.css.sass.implementation',
          ),
          cause: expect.objectContaining({ code }),
        }),
      )
    },
  )

  it('对未指向真实文件的编译器入口按缺失处理', () => {
    const sass = compiler('sass')
    const embedded = compiler('sass-embedded')
    rmSync(embedded)
    expect(loader('scss').options.implementation).toBe(sass)
    const missing = loader('sass', { sass: { implementation: embedded } })
    expect(missing.options.message).toContain(
      'bundle.rspack.css.sass.implementation',
    )
  })

  it('区分 SFC 的缩进语法与 SCSS，保留选项回调和 additionalData', () => {
    compiler('sass')
    expect(
      loader('sass', {
        sass: { additionalData: '$n: 3', sassOptions: { quietDeps: true } },
      }),
    ).toMatchObject({
      loader: join(loaders, 'sass-loader.mjs'),
      options: {
        additionalData: '$n: 3',
        sassOptions: { syntax: 'indented', quietDeps: true },
      },
    })
    const callback = loader('scss', {
      sass: { sassOptions: (ctx: unknown) => ({ ctx }) },
    }).options.sassOptions
    expect(callback).toBeTypeOf('function')
    if (typeof callback === 'function')
      expect(callback('input')).toEqual({ syntax: 'scss', ctx: 'input' })
  })

  it('开发和生产使用不同 source map 默认值，预处理器的选项优先', () => {
    const less = compiler('less')
    const stylus = compiler('stylus')
    expect(loader('less', {}, true)).toMatchObject({
      loader: join(loaders, 'less-loader.mjs'),
      options: { implementation: less, sourceMap: true },
    })
    expect(loader('stylus')).toMatchObject({
      loader: join(loaders, 'stylus-loader.mjs'),
      options: { implementation: stylus, sourceMap: false },
    })
    expect(loader('styl', { sourceMap: true }).options.sourceMap).toBe(true)
    expect(
      loader('less', { sourceMap: true, less: { sourceMap: false } }).options
        .sourceMap,
    ).toBe(false)
  })
})
