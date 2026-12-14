/**
 * The model discovery the 4SAPI route offers the Models page.
 *
 * The page asks the relay what it currently serves and offers the answer to
 * the user; the route answers with the ids it read and the facts the relay
 * disclosed about them.
 */

import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SettingsForms from '@deepseek-ai/dsh-settings'
import { afterEach, expect, it, vi } from 'vitest'
import { FOURSAPI_PROVIDER } from '../src/catalog.ts'
import * as Foursapi from '../src/index.ts'
import { registerFoursapiProvider } from '../src/provider.ts'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

/** Mount the provider over the real LLM, settings, and profile services. */
async function mount(config: object = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Loader)
  ctx.provide('profileContext', {
    name: 'desktop', dir: '/profile', patchPath: '/profile/cordis.patch.yml', installAnchor: '/profile/package.json',
    cwd: '/workspace', home: '/home', startedBundles: [], overlayPaths: [], telemetryDisabledEnv: undefined,
  } as never)
  await ctx.plugin(ConfigEditor)
  await ctx.plugin(SettingsForms)
  await ctx.plugin(Foursapi, config)
  return ctx
}

it('answers the Models page with the models the relay currently advertises', async () => {
  vi.stubGlobal('fetch', async () => Response.json({
    data: [
      { id: 'gpt-5', name: 'GPT-5', context_window: 400_000 },
      { id: 'claude-fable-5' },
    ],
  }))
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    vi.stubEnv('FOURSAPI_API_KEY', 'fixture-api-key')
    const discovered = await ctx.llm.discoverModels('llm-4sapi', {
      provider: FOURSAPI_PROVIDER,
      baseURL: 'https://4sapi.com/v1',
      apiKey: 'fixture-api-key',
    })
    expect(discovered).toEqual([
      { id: 'gpt-5', name: 'GPT-5', contextWindow: 400_000 },
      { id: 'claude-fable-5' },
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})

it('refuses a draft naming another route', async () => {
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    await expect(ctx.llm.discoverModels('llm-4sapi', {
      provider: 'minimax-official',
      apiKey: 'fixture-api-key',
    })).rejects.toMatchObject({ code: 'INVALID_DISCOVERY' })
  } finally {
    await ctx.fiber.dispose()
  }
})

it('reports a listing the key cannot read', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }))
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    await expect(ctx.llm.discoverModels('llm-4sapi', {
      provider: FOURSAPI_PROVIDER,
      apiKey: 'fixture-api-key',
    })).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  } finally {
    await ctx.fiber.dispose()
  }
})

it('reports a listing that could not be read at all', async () => {
  vi.stubGlobal('fetch', async () => new Response('not json', { status: 200 }))
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    await expect(ctx.llm.discoverModels('llm-4sapi', {
      provider: FOURSAPI_PROVIDER,
      apiKey: 'fixture-api-key',
    })).rejects.toMatchObject({ code: 'SERVER' })
  } finally {
    await ctx.fiber.dispose()
  }
})

it('names the relay failure the user has to act on', async () => {
  // A person reading this message has to know whether the host is wrong, the
  // network is down, or the relay answered with something unusable.
  const cases: readonly { readonly fetch: () => Promise<Response>; readonly expected: RegExp }[] = [
    { fetch: () => Promise.reject(new Error('getaddrinfo ENOTFOUND 4sapi.com')), expected: /could not be reached \(getaddrinfo ENOTFOUND 4sapi\.com\)/ },
    { fetch: () => Promise.resolve(new Response('HTTP method not allowed', { status: 405 })), expected: /answered HTTP 405/ },
    { fetch: () => Promise.resolve(new Response('<html>gateway</html>', { status: 200, headers: { 'content-type': 'text/html' } })), expected: /answered text\/html, which is not JSON/ },
  ]
  for (const { fetch: respond, expected } of cases) {
    vi.stubGlobal('fetch', respond)
    const ctx = await mount({ usePricingEndpoint: false })
    try {
      await expect(ctx.llm.discoverModels('llm-4sapi', {
        provider: FOURSAPI_PROVIDER,
        baseURL: 'https://4sapi.com/v1',
        apiKey: 'fixture-api-key',
      })).rejects.toMatchObject({ code: 'SERVER', message: expect.stringMatching(expected) })
    } finally {
      await ctx.fiber.dispose()
      vi.unstubAllGlobals()
    }
  }
})

it('names the host when the key is refused there', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }))
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    await expect(ctx.llm.discoverModels('llm-4sapi', {
      provider: FOURSAPI_PROVIDER,
      baseURL: 'https://4sapi.org/v1',
      apiKey: 'fixture-api-key',
    })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIAL',
      message: expect.stringMatching(/the relay at https:\/\/4sapi\.org\/v1 refused the API key/),
    })
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
  }
})

it('answers from the route endpoint and the stored key when the draft names neither', async () => {
  const urls: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL) => {
    urls.push(String(input))
    return Response.json({ data: [{ id: 'gpt-5' }] })
  })
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    vi.stubEnv('FOURSAPI_API_KEY', 'fixture-api-key')
    const discovered = await ctx.llm.discoverModels(
      'llm-4sapi',
      { provider: FOURSAPI_PROVIDER },
      new AbortController().signal,
    )
    expect(discovered.map(model => model.id)).toEqual(['gpt-5'])
    expect(urls[0]).toContain('/models')
  } finally {
    await ctx.fiber.dispose()
  }
})

it('answers with the transport the route was registered with', async () => {
  const urls: string[] = []
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  try {
    registerFoursapiProvider(ctx, {
      baseURL: () => 'https://4sapi.com/v1',
      apiKeyEnv: () => 'FOURSAPI_API_KEY',
      claudeProtocol: () => 'openai',
      models: () => [],
      pricing: () => [],
      usePricingEndpoint: () => false,
      settingsNs: 'llm-4sapi',
      fetch: async (input: RequestInfo | URL) => {
        urls.push(String(input))
        return Response.json({ data: [{ id: 'gpt-5' }] })
      },
    })
    const discovered = await ctx.llm.discoverModels('llm-4sapi', {
      provider: FOURSAPI_PROVIDER,
      apiKey: 'fixture-api-key',
    })
    expect(discovered.map(model => model.id)).toEqual(['gpt-5'])
    expect(urls[0]).toBe('https://4sapi.com/v1/models')
  } finally {
    await ctx.fiber.dispose()
  }
})

it('refuses a stored key no HTTP header could carry', async () => {
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    vi.stubEnv('FOURSAPI_API_KEY', 'key with a space')
    await expect(ctx.llm.discoverModels('llm-4sapi', { provider: FOURSAPI_PROVIDER }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  } finally {
    await ctx.fiber.dispose()
  }
})

it('refuses a blank stored key', async () => {
  const ctx = await mount({ usePricingEndpoint: false })
  try {
    vi.stubEnv('FOURSAPI_API_KEY', '   ')
    await expect(ctx.llm.discoverModels('llm-4sapi', { provider: FOURSAPI_PROVIDER }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  } finally {
    await ctx.fiber.dispose()
  }
})
