import { describe, expect, it } from 'vitest'
import type { PreWarning } from '../../src/node/plugins/pre-warnings-plugin'

import {
  createMpaHtmlPlugins,
  createMpaEntry,
} from '../../src/node/bundler/rspack/loader-plugin-helper'

describe('Rspack MPA entries', () => {
  const entries = {
    index: {
      html: '/test/project/index.html',
      import: '/test/project/src/index.ts',
    },
    admin: {
      html: '/test/project/admin.html',
      import: '/test/project/src/admin.ts',
    },
  }

  it('enablePages 全部不存在时不应回退到全部页面', () => {
    const warnings: PreWarning[] = []
    expect(createMpaEntry(entries, ['missing'])).toEqual({})
    expect(createMpaHtmlPlugins(entries, ['missing'], warnings)).toEqual([])
    expect(warnings).toEqual([
      {
        source: 'enable-pages',
        message: '当前设置页面missing不存在',
      },
    ])
  })

  it('createMpaEntry 应只生成 entry 不构造 html 插件或 warning', () => {
    const entry = createMpaEntry(entries, ['index'])

    expect(entry).toEqual({
      index: {
        import: '/test/project/src/index.ts',
        library: undefined,
      },
    })
  })
})
