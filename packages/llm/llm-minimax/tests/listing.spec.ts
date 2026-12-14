/**
 * The model list MiniMax publishes, and what this build does with a listing it
 * cannot read.
 *
 * The endpoint is regional and answers the Anthropic model-list shape, so the
 * facts a request depends on — the path, the cursor, the ids, the names — are
 * pinned here against the body MiniMax serves.
 */

import { describe, expect, it } from 'vitest'
import { fetchMiniMaxModelList } from '../src/listing.ts'

/** One listing page as MiniMax serves it. */
function page(models: readonly { id: string; display_name?: string; created_at?: string }[], more = false): string {
  const data = models.map(model => ({
    id: model.id,
    type: 'model',
    display_name: model.display_name ?? model.id,
    ...model.created_at === undefined ? {} : { created_at: model.created_at },
  }))
  return JSON.stringify({
    data,
    first_id: data[0]?.id ?? '',
    last_id: data[data.length - 1]?.id ?? '',
    has_more: more,
  })
}

/** A transport answering with the given bodies in order. */
function transport(...bodies: readonly string[]): { fetch: typeof globalThis.fetch; urls: string[] } {
  const urls: string[] = []
  let index = 0
  return {
    urls,
    fetch: async (input: RequestInfo | URL) => {
      urls.push(String(input))
      const body = bodies[index] ?? bodies[bodies.length - 1] ?? '{}'
      index++
      return new Response(body, { status: 200 })
    },
  }
}

describe('MiniMax model listing', () => {
  it('reads the ids and names of one page', async () => {
    const listed = await fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: transport(page([
        { id: 'MiniMax-M4', display_name: 'MiniMax-M4', created_at: '2026-12-03T05:45:20Z' },
        { id: 'MiniMax-M3' },
      ])).fetch,
    })
    expect(listed).toEqual([
      { id: 'MiniMax-M4', name: 'MiniMax-M4', createdAt: '2026-12-03T05:45:20Z' },
      { id: 'MiniMax-M3', name: 'MiniMax-M3' },
    ])
  })

  it('asks the route its own endpoint, because a key only opens its own region', async () => {
    const served = transport(page([{ id: 'MiniMax-M4' }]))
    await fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.io/anthropic',
      apiKey: 'key',
      fetch: served.fetch,
    })
    expect(served.urls[0]).toBe('https://api.minimax.io/anthropic/v1/models?limit=100')
  })

  it('follows the cursor until the listing stops', async () => {
    const served = transport(
      page([{ id: 'MiniMax-M4' }], true),
      page([{ id: 'MiniMax-M3' }]),
    )
    const listed = await fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: served.fetch,
    })
    expect(listed.map(model => model.id)).toEqual(['MiniMax-M4', 'MiniMax-M3'])
    expect(served.urls[1]).toContain('after_id=MiniMax-M4')
  })

  it('keeps a model id two pages carry once', async () => {
    const served = transport(
      page([{ id: 'MiniMax-M4' }], true),
      page([{ id: 'MiniMax-M4' }, { id: 'MiniMax-M3' }]),
    )
    const listed = await fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: served.fetch,
    })
    expect(listed.map(model => model.id)).toEqual(['MiniMax-M4', 'MiniMax-M3'])
  })

  it('refuses a listing the key does not open, rather than answering with none', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => new Response('{}', { status: 401 }),
    })).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  })

  it('refuses another failure status by naming it', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => new Response('{}', { status: 503 }),
    })).rejects.toMatchObject({ code: 'SERVER', failure: { status: 503 } })
  })

  it('refuses a body that is not JSON', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => new Response('not-json', { status: 200 }),
    })).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })

  it('refuses a body that is not a model list', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => new Response('null', { status: 200 }),
    })).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })

  it('refuses a listing that reports more pages but names no cursor', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => new Response(JSON.stringify({ data: [{ id: 'MiniMax-M4', type: 'model' }], has_more: true }), { status: 200 }),
    })).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })

  it('gives up on a listing that never ends', async () => {
    let pageNumber = 0
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => {
        pageNumber++
        return new Response(page([{ id: `MiniMax-M${pageNumber}` }], true), { status: 200 })
      },
    })).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })

  it('reports a request that never reached the endpoint', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => { throw new Error('listing down') },
    })).rejects.toMatchObject({ code: 'TRANSPORT' })
  })

  it('reports a failure that is not an error', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => { throw 'listing down' },
    })).rejects.toMatchObject({ code: 'TRANSPORT' })
  })

  it('carries the caller signal alongside its own deadline', async () => {
    const controller = new AbortController()
    const listed = await fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      signal: controller.signal,
      fetch: transport(page([{ id: 'MiniMax-M4' }])).fetch,
    })
    expect(listed.map(model => model.id)).toEqual(['MiniMax-M4'])
  })

  it('refuses a body larger than this build reads', async () => {
    await expect(fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: async () => new Response('x'.repeat(1_000_001), { status: 200 }),
    })).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })

  it('reads no models from a page that carries none', async () => {
    const listed = await fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: transport(JSON.stringify({ has_more: false })).fetch,
    })
    expect(listed).toEqual([])
  })

  it('skips entries that do not name a model', async () => {
    const listed = await fetchMiniMaxModelList({
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'key',
      fetch: transport(JSON.stringify({
        data: ['text', {}, { id: '' }, { id: 'MiniMax-M4' }],
        has_more: false,
      })).fetch,
    })
    expect(listed).toEqual([{ id: 'MiniMax-M4', name: 'MiniMax-M4' }])
  })
})
