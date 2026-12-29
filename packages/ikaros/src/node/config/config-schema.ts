// config/config-schema.ts — Zod 校验逻辑（从 common-tools.ts 拆出）

import type {
  DefinePluginOptions,
  Loader,
  Plugin,
  SwcLoaderOptions,
} from '@rspack/core'
import { z } from 'zod'

import type { Pages } from '../bundler/rspack/loader-plugin-helper'
import type { CdnPluginOptions } from '../plugins/cdn-plugin'
import { DEFAULT_OUT_DIR } from '../shared/constants'
import { federationConfigSchema } from '../federation/config'
import type { LibraryFormat } from './user-config'

const libraryFormatSchema = z.enum(['es', 'cjs', 'umd', 'iife'])

const librarySchema = z
  .object({
    entry: z.union([
      z.string(),
      z.array(z.string()),
      z.record(z.string(), z.string()),
    ]),
    name: z.string().optional(),
    formats: z.array(libraryFormatSchema).optional(),
    fileName: z
      .union([
        z.string(),
        z.custom<(format: LibraryFormat, entryName: string) => string>(
          (value) => typeof value === 'function',
        ),
      ])
      .optional(),
    cssFileName: z.string().optional(),
    externals: z.array(z.union([z.string(), z.instanceof(RegExp)])).optional(),
    globals: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((value, ctx) => {
    const formats = value.formats ?? []
    const needsName = formats.some(
      (format) => format === 'umd' || format === 'iife',
    )

    if (needsName && !value.name) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['name'],
        message: "library.name 在使用 'umd' 或 'iife' 格式时必须指定",
      })
    }
  })
  .optional()

const rspackNamespaceSchema = z
  .object({
    plugins: z
      .union([z.custom<Plugin>(), z.array(z.custom<Plugin>())])
      .optional(),
    swc: z.custom<SwcLoaderOptions>().optional(),
    loaders: z.array(z.custom<Loader>()).optional(),
    experiments: z
      .strictObject({
        transformImport: z.array(z.record(z.string(), z.unknown())).optional(),
      })
      .optional(),
    cdn: z.custom<CdnPluginOptions>().optional(),
    css: z
      .object({
        lightningcss: z.record(z.string(), z.unknown()).optional(),
        sourceMap: z.boolean().optional(),
        less: z.record(z.string(), z.unknown()).optional(),
        sass: z.record(z.string(), z.unknown()).optional(),
        stylus: z.record(z.string(), z.unknown()).optional(),
      })
      .optional(),
  })
  .strict()

const viteNamespaceSchema = z
  .object({
    plugins: z.unknown().optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    configFile: z.union([z.string().min(1), z.literal(false)]).optional(),
  })
  .strict()

const outputSchema = z
  .object({
    base: z.string().optional(),
    assetsDir: z.string().optional(),
    gzip: z.boolean().optional().default(false),
    sourceMap: z.boolean().optional().default(false),
    dir: z.string().optional().default(DEFAULT_OUT_DIR),
    report: z.boolean().optional().default(false),
    cache: z.boolean().optional().default(false),
    checkCycles: z.boolean().optional().default(false),
  })
  .optional()

const sourceSchema = z
  .object({
    tsconfig: z.string().trim().min(1).optional(),
    define: z.custom<DefinePluginOptions>().optional(),
    alias: z.record(z.string(), z.string()).optional(),
    extensions: z.array(z.string()).optional(),
  })
  .optional()

const electronOutputSchema = z.looseObject({
  filename: z.string().trim().min(1).optional(),
  externals: z
    .array(z.union([z.string().min(1), z.instanceof(RegExp)]))
    .optional(),
})

const devSchema = z
  .object({
    port: z.number().int().min(1024).max(65535).optional(),
    host: z.string().trim().min(1).optional(),
    static: z
      .strictObject({
        directory: z.string().trim().min(1).optional(),
        publicPath: z.string().trim().min(1).optional(),
      })
      .optional(),
    proxy: z.unknown().optional(),
    https: z.union([z.boolean(), z.record(z.string(), z.unknown())]).optional(),
    pages: z.union([z.array(z.string()), z.literal(false)]).optional(),
  })
  .optional()

const ikarosPluginSchema = z
  .object({
    name: z.string().min(1),
    enforce: z.enum(['pre', 'post']).optional(),
    order: z.number().optional(),
    setup: z.custom((value) => typeof value === 'function'),
  })
  .strict()

export const configSchema = z
  .object({
    app: z
      .object({
        target: z.enum(['pc', 'mobile']).optional().default('pc'),
      })
      .optional(),
    log: z
      .object({
        level: z.enum(['normal', 'quiet']).optional().default('normal'),
      })
      .optional(),
    plugins: z.array(ikarosPluginSchema).optional(),
    bundle: z
      .object({
        adapter: z.enum(['rspack', 'vite']).optional().default('rspack'),
        rspack: rspackNamespaceSchema.optional(),
        vite: viteNamespaceSchema.optional(),
      })
      .optional(),
    source: sourceSchema,
    pages: z.custom<Pages>().optional(),
    dev: devSchema,
    output: outputSchema,
    library: librarySchema,
    federation: federationConfigSchema.optional(),
    electron: z
      .looseObject({
        main: electronOutputSchema.optional(),
        preload: electronOutputSchema.optional(),
      })
      .optional(),
  })
  .strict()
