import { describe, expect, it } from 'vitest'
import { fetchFoursapiModels, fetchFoursapiPricing, fetchFoursapiRemainingRatio } from '../src/remote.ts'

interface Call {
  url: string
  authorization: string | undefined
}

function jsonFetch(handler: (url: string, authorization: string | undefined) => Response): {
  fetch: typeof fetch
  calls: Call[]
} {
  const calls: Call[] = []
  const fetchImpl: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const headers = new Headers(init?.headers)
    calls.push({ url, authorization: headers.get('authorization') ?? undefined })
    return Promise.resolve(handler(url, headers.get('authorization') ?? undefined))
  }
  return { fetch: fetchImpl, calls }
}

describe('4SAPI remote reads', () => {
  it('lists models with the bearer key and treats 401 as unauthorized', async () => {
    const ok = jsonFetch(() => Response.json({ data: [{ id: 'demo' }] }))
    await expect(fetchFoursapiModels({
      baseURL: 'https://4sapi.com',
      apiKey: 'sk-test',
      fetch: ok.fetch,
    })).resolves.toEqual({ kind: 'list', models: [{ id: 'demo' }] })
    expect(ok.calls[0]).toEqual({
      url: 'https://4sapi.com/v1/models',
      authorization: 'Bearer sk-test',
    })

    const denied = jsonFetch(() => new Response('no', { status: 401 }))
    await expect(fetchFoursapiModels({
      baseURL: 'https://4sapi.com/v1',
      apiKey: 'sk-test',
      fetch: denied.fetch,
    })).resolves.toEqual({ kind: 'unauthorized' })
    const forbidden = jsonFetch(() => new Response('no', { status: 403 }))
    await expect(fetchFoursapiModels({
      baseURL: 'https://4sapi.com/v1',
      apiKey: 'sk-test',
      fetch: forbidden.fetch,
    })).resolves.toEqual({ kind: 'unauthorized' })
  })

  it('reports a transport failure, a non-JSON body, and an oversized reply as failed', async () => {
    // Each failure names the fact behind it, because that string reaches the
    // person deciding what to fix.
    const reasonOf = async (fetch: typeof globalThis.fetch, baseURL = 'https://4sapi.com/v1'): Promise<string> => {
      const outcome = await fetchFoursapiModels({ baseURL, apiKey: 'sk-test', fetch })
      if (outcome.kind !== 'failed') throw new Error(`expected a failure, got ${outcome.kind}`)
      return outcome.reason
    }

    expect(await reasonOf(jsonFetch(() => { throw new Error('reset') }).fetch))
      .toMatch(/could not be reached \(reset\)/)
    expect(await reasonOf(jsonFetch(() => new Response('not-json', { status: 200 })).fetch))
      .toMatch(/not JSON: not-json/)
    expect(await reasonOf(jsonFetch(() => new Response('no', { status: 500 })).fetch))
      .toMatch(/answered HTTP 500/)
    expect(await reasonOf(jsonFetch(() => new Response('{}', {
      status: 200,
      headers: { 'content-length': String(5 * 1024 * 1024) },
    })).fetch)).toMatch(/over this build's \d+-byte ceiling/)
    expect(await reasonOf(jsonFetch(() => new Response(`{"data":[]}${' '.repeat(4 * 1024 * 1024)}`, { status: 200 })).fetch))
      .toMatch(/over this build's \d+-byte ceiling/)

    const broken = new Response(new ReadableStream({
      start(controller) { controller.error(new Error('read failed')) },
    }), { status: 200 })
    expect(await reasonOf(() => Promise.resolve(broken))).toMatch(/reading .* failed \(read failed\)/)

    // A stream that errors with something that is not an Error still yields a
    // readable reason.
    const brokenPlain = new Response(new ReadableStream({
      start(controller) { controller.error('stream aborted') },
    }), { status: 200 })
    expect(await reasonOf(() => Promise.resolve(brokenPlain))).toMatch(/reading .* failed \(stream aborted\)/)

    // A cancelled request never reached the relay, and says so rather than
    // claiming the relay refused it.
    const aborted = await fetchFoursapiModels({
      baseURL: 'https://4sapi.com/v1',
      apiKey: 'sk-test',
      signal: AbortSignal.abort(),
      fetch: jsonFetch(() => Response.json({})).fetch,
    })
    expect(aborted).toEqual({ kind: 'failed', reason: 'the request was cancelled' })

    expect(await reasonOf(jsonFetch(() => Response.json({})).fetch, 'not a url'))
      .toBe('"not a url" is not an absolute http(s) URL')

    // A transport that throws something that is not an Error still has to
    // produce a readable reason.
    expect(await reasonOf(jsonFetch(() => { throw 'connection reset' }).fetch))
      .toMatch(/could not be reached \(connection reset\)/)

    // A body that fails while it is being read names the read failure, and a
    // JSON-looking reply with no declared type still reports what arrived.
    const noType = new Response('plain text', { status: 200, headers: { 'content-type': '' } })
    expect(await reasonOf(() => Promise.resolve(noType))).toMatch(/answered no content type, which is not JSON/)
  })

  it('reads public prices without a key and ignores a failed pricing endpoint', async () => {
    const ok = jsonFetch(() => Response.json({
      success: true,
      data: [{ model_name: 'demo', quota_type: 0, model_ratio: 1, completion_ratio: 1 }],
    }))
    const prices = await fetchFoursapiPricing({ baseURL: 'https://4sapi.org/v1', fetch: ok.fetch })
    expect(prices).toEqual([{ model: 'demo', inputPerMillion: 2, outputPerMillion: 2, currency: 'USD' }])
    expect(ok.calls[0]?.authorization).toBeUndefined()
    expect(ok.calls[0]?.url).toBe('https://4sapi.org/api/pricing')

    const denied = jsonFetch(() => new Response('no', { status: 500 }))
    await expect(fetchFoursapiPricing({
      baseURL: 'https://4sapi.com/v1',
      apiKey: 'sk-test',
      fetch: denied.fetch,
    })).resolves.toEqual([])
    expect(denied.calls[0]?.authorization).toBe('Bearer sk-test')
    await expect(fetchFoursapiPricing({ baseURL: 'not a url' })).resolves.toEqual([])
  })

  it('combines the billing pair into a remaining fraction', async () => {
    const ok = jsonFetch((url) => {
      if (url.endsWith('/subscription')) return Response.json({ hard_limit_usd: 4 })
      return Response.json({ total_usage: 100 })
    })
    await expect(fetchFoursapiRemainingRatio({
      baseURL: 'https://4sapi.com/v1',
      apiKey: 'sk-test',
      fetch: ok.fetch,
    })).resolves.toBe(0.75)

    const down = jsonFetch(url => (
      url.endsWith('/usage') ? new Response('no', { status: 500 }) : Response.json({ hard_limit_usd: 4 })
    ))
    await expect(fetchFoursapiRemainingRatio({
      baseURL: 'https://4sapi.com/v1',
      apiKey: 'sk-test',
      fetch: down.fetch,
    })).resolves.toBeUndefined()
    await expect(fetchFoursapiRemainingRatio({
      baseURL: 'not a url',
      apiKey: 'sk-test',
    })).resolves.toBeUndefined()
  })
})
