import { describe, expect, it } from 'vitest'
import type { RuleSetRule } from '@rspack/core'
import {
  buildCssLoaders,
  installRspackStylePreprocessor,
} from '../../src/node/bundler/rspack/css-loaders-helper'
import {
  createRspackSemanticRegistry,
  getRspackItemId,
} from '../../src/node/bundler/rspack/semantic-registry'
import type { BuildPlan } from '../../src/node/build-plan'
import type {
  IkarosPluginAPI,
  ModifyRspackRulesHandler,
} from '../../src/node/core/plugin-api'

describe('buildCssLoaders', () => {
  it('keeps all style IDs and gives each missing plugin an installation hint', () => {
    const rules = buildCssLoaders()
    const extensions = {
      less: 'less',
      sass: 'sass',
      scss: 'sass',
      stylus: 'stylus',
      styl: 'stylus',
    }

    for (const [extension, plugin] of Object.entries(extensions)) {
      const rule = rules.find((rule) => rule.test.test(`style.${extension}`))
      expect(getRspackItemId(rule)).toBe(`style:${extension}`)
      expect(rule?.type).toBe('css/auto')
      expect(rule?.use.at(-1)).toEqual({
        loader: expect.stringContaining('missing-style-loader.cjs'),
        options: {
          message: expect.stringContaining(
            `pnpm add -D @ikaros-cli/plugin-${plugin}`,
          ),
        },
      })
    }
  })

  it('applies Lightning CSS options to plain and preprocessed CSS', () => {
    const rules = buildCssLoaders({ lightningcss: { targets: 'defaults' } })
    for (const rule of rules) {
      expect(rule.use[0]).toEqual({
        loader: 'builtin:lightningcss-loader',
        options: { targets: 'defaults' },
      })
    }
    const css = rules.find((rule) => getRspackItemId(rule) === 'style:css')
    expect(css?.use).toHaveLength(1)
  })
})

describe('installRspackStylePreprocessor', () => {
  function createHook(): ModifyRspackRulesHandler {
    const api = {
      modifyRspackRules(handler: ModifyRspackRulesHandler) {
        installed = handler
      },
    } as IkarosPluginAPI
    let installed!: ModifyRspackRulesHandler
    installRspackStylePreprocessor(api, {
      preprocessor: 'sass',
      loader: '/project/sass-loader.js',
      options: (extension, options) => ({ extension, ...options }),
    })
    return installed
  }

  function run(plan: Partial<BuildPlan>, css = buildCssLoaders()) {
    const rules = createRspackSemanticRegistry<RuleSetRule>(
      'rule',
      css.map((rule) => ({ id: getRspackItemId(rule)!, value: rule })),
    )
    createHook()(rules, { plan } as Parameters<ModifyRspackRulesHandler>[1])
    return rules
  }

  it('replaces both Sass placeholders and preserves the Lightning CSS chain', () => {
    const rules = run({
      command: 'server',
      adapterOptions: {
        rspack: {
          plugins: [],
          loaders: [],
          experiments: {},
          moduleFederation: [],
          cdn: { modules: [] },
          css: {
            sourceMap: false,
            sass: { additionalData: '$text: red;' },
          },
        },
      },
    })

    for (const extension of ['scss', 'sass']) {
      expect(rules.get(`style:${extension}`)?.use).toEqual([
        { loader: 'builtin:lightningcss-loader', options: {} },
        {
          loader: '/project/sass-loader.js',
          options: {
            extension,
            sourceMap: false,
            additionalData: '$text: red;',
          },
        },
      ])
    }
    expect(rules.get('style:less')?.use).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          loader: expect.stringContaining('missing-style-loader.cjs'),
        }),
      ]),
    )
  })

  it.each([
    { command: 'server', sourceMap: true },
    { command: 'build', sourceMap: false },
  ] as const)(
    'defaults source maps to $sourceMap for $command',
    ({ command, sourceMap }) => {
      const rules = run({ command, adapterOptions: {} })
      expect(rules.get('style:scss')?.use).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            options: expect.objectContaining({ sourceMap }),
          }),
        ]),
      )
    },
  )

  it('does not add style rules to an Electron main/preload ruleset', () => {
    const rules = run(
      { command: 'build', target: 'electron-main', adapterOptions: {} },
      [],
    )
    expect(rules.entries()).toEqual([])
  })
})
