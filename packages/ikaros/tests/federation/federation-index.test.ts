import { afterEach, describe, expect, it, vi } from 'vitest'

import { loadFederationIndex } from '../../src/browser/federation'

const responseUrl = 'https://example.test/releases/42/remotes-manifest.json'
const index = [
  { name: 'catalog', entry: './remotes/catalog/mf-manifest.json' },
  { name: 'search', entry: './remotes/search/mf-manifest.json' },
]

function response(data: unknown) {
  const result = Response.json(data)
  Object.defineProperty(result, 'url', { value: responseUrl })
  return result
}

afterEach(() => vi.unstubAllGlobals())

describe('loadFederationIndex', () => {
  it('uses the final response URL and applies only known overrides', async () => {
    const fetch = vi.fn().mockResolvedValue(response(index))
    vi.stubGlobal('fetch', fetch)
    const requested = '/app/remotes-manifest.json'
    await expect(
      loadFederationIndex(requested, {
        overrides: { search: 'http://localhost:3030/mf-manifest.json' },
      }),
    ).resolves.toEqual([
      {
        name: 'catalog',
        entry:
          'https://example.test/releases/42/remotes/catalog/mf-manifest.json',
      },
      { name: 'search', entry: 'http://localhost:3030/mf-manifest.json' },
    ])
    expect(fetch).toHaveBeenCalledWith(requested, { cache: 'no-cache' })
  })

  it.each([
    [{ remotes: index }, /must be an array/],
    [[null], /Invalid remote name/],
    [[index[0], index[0]], /Duplicate remote "catalog"/],
    [[{ name: 'catalog', entry: '' }], /Invalid federation entry URL/],
    [
      [{ name: 'catalog', entry: 'javascript:alert(1)' }],
      /Invalid federation entry URL/,
    ],
  ])('rejects malformed index %j', async (document, diagnostic) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(document)))
    await expect(loadFederationIndex(responseUrl)).rejects.toThrow(diagnostic)
  })

  it('rejects an override for an unknown remote and invalid override URLs', async () => {
    const fetch = vi.fn().mockImplementation(async () => response(index))
    vi.stubGlobal('fetch', fetch)
    await expect(
      loadFederationIndex(responseUrl, {
        overrides: { unknown: '/unexpected.json' },
      }),
    ).rejects.toThrow(/Unknown federation override "unknown"/)
    await expect(
      loadFederationIndex(responseUrl, {
        overrides: { catalog: 'file:///tmp/mf-manifest.json' },
      }),
    ).rejects.toThrow(/Invalid federation entry URL for override "catalog"/)
  })

  it('can retry after an HTTP failure and invalid JSON', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 502 }))
      .mockResolvedValueOnce(new Response('not json'))
      .mockResolvedValueOnce(response(index))
    vi.stubGlobal('fetch', fetch)
    await expect(loadFederationIndex(responseUrl)).rejects.toThrow(/HTTP 502/)
    await expect(loadFederationIndex(responseUrl)).rejects.toThrow(
      /Invalid JSON/,
    )
    await expect(loadFederationIndex(responseUrl)).resolves.toHaveLength(2)
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
