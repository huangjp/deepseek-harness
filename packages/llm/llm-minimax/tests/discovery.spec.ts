/**
 * The model discovery the MiniMax route offers the Models page.
 *
 * The page asks the endpoint what MiniMax currently serves and offers the
 * answer to the user; the route answers with the ids it read and the facts
 * this build would serve them with, because the listing carries ids alone.
 */

import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SettingsForms from '@deepseek-ai/dsh-settings'
import { expect, it, vi } from 'vitest'
import * as MiniMax from '../src/index.ts'

/** Mount the provider over the real LLM, settings, and profile services. */
async function mount(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(Loader)
  ctx.provide('profileContext', {
    name: 'desktop', dir: '/profile', patchPath: '/profile/cordis.patch.yml', installAnchor: '/profile/package.json',
    cwd: '/workspace', home: '/home', startedBundles: [], overlays: [], telemetryDisabledEnv: undefined,
  } as never)
  await ctx.plugin(ConfigEditor)
  await ctx.plugin(SettingsForms)
  await ctx.plugin(MiniMax, {})
  return ctx
}

/** A listing page as MiniMax serves it. */
function listing(models: readonly string[]): string {
  return JSON.stringify({
    data: models.map(id => ({ id, type: 'model', display_name: id })),
    has_more: false,
  })
}

it('answers the Models page with the models MiniMax currently advertises', async () => {
  const ctx = await mount()
  try {
    vi.stubGlobal('fetch', async () => new Response(listing(['MiniMax-M4', 'MiniMax-M2.7']), { status: 200 }))
    const discovered = await ctx.llm.discoverModels('llm-minimax', {
      provider: 'minimax-official',
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'fixture-api-key',
    })
    expect(discovered).toEqual([
      {
        id: 'MiniMax-M4',
        name: 'MiniMax-M4',
        contextWindow: 1_000_000,
        inputModalities: ['text', 'image'],
      },
      {
        id: 'MiniMax-M2.7',
        name: 'MiniMax-M2.7',
        contextWindow: 204_800,
        inputModalities: ['text'],
      },
    ])
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
  }
})

it('refuses a draft naming another route', async () => {
  const ctx = await mount()
  try {
    await expect(ctx.llm.discoverModels('llm-minimax', {
      provider: 'deepseek-official',
      apiKey: 'fixture-api-key',
    })).rejects.toMatchObject({ code: 'INVALID_DISCOVERY' })
  } finally {
    await ctx.fiber.dispose()
  }
})

it('reports a listing the key does not open', async () => {
  const ctx = await mount()
  try {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }))
    await expect(ctx.llm.discoverModels('llm-minimax', {
      provider: 'minimax-official',
      apiKey: 'fixture-api-key',
    })).rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
  }
})

it('answers from the route endpoint and the stored key when the draft names neither', async () => {
  const ctx = await mount()
  try {
    vi.stubEnv('MINIMAX_API_KEY', 'fixture-api-key')
    const urls: string[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return new Response(listing(['MiniMax-M4']), { status: 200 })
    })
    const discovered = await ctx.llm.discoverModels(
      'llm-minimax',
      { provider: 'minimax-official' },
      new AbortController().signal,
    )
    expect(discovered.map(model => model.id)).toEqual(['MiniMax-M4'])
    expect(urls[0]).toContain('https://api.minimax.cn/anthropic/v1/models')
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})

it('refuses a stored key no HTTP header could carry', async () => {
  const ctx = await mount()
  try {
    vi.stubEnv('MINIMAX_API_KEY', 'sk-with a space')
    await expect(ctx.llm.discoverModels('llm-minimax', { provider: 'minimax-official' }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
  }
})

it('refuses a blank stored key', async () => {
  const ctx = await mount()
  try {
    vi.stubEnv('MINIMAX_API_KEY', '   ')
    await expect(ctx.llm.discoverModels('llm-minimax', { provider: 'minimax-official' }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIAL' })
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
  }
})
