import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@ikaros-cli/ikaros/adapter': fileURLToPath(
        new URL(
          '../../ikaros/src/node/entrypoints/adapter.ts',
          import.meta.url,
        ),
      ),
      '@ikaros-cli/ikaros/testing': fileURLToPath(
        new URL(
          '../../ikaros/src/node/entrypoints/testing.ts',
          import.meta.url,
        ),
      ),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
