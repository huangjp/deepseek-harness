/**
 * The provider inside a real booted composition.
 *
 * The Models page lists a provider only when the settings service serves the
 * namespace its directory entry names, so a plugin that registers a route
 * without publishing that namespace is invisible on the page even though the
 * route exists. This boots the real application tree 鈥?the way the desktop app
 * does 鈥?and asserts both halves.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import { boot, initProfile, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Hmr from '@deepseek-ai/dsh-hmr'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import * as LlmPiAi from '@deepseek-ai/dsh-llm-pi-ai'
import Settings from '@deepseek-ai/dsh-settings'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as MiniMax from '../src/index.ts'

/** Boot one profile whose bundle mounts the MiniMax provider. */
async function composed(): Promise<Context> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'minimax-composition-')))
  const dir = join(home, 'profiles', 'test')
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  initProfile(dir, ['test-bundle'])
  const bundle = join(dir, 'node_modules', 'test-bundle')
  mkdirSync(bundle, { recursive: true })
  writeFileSync(join(home, 'package.json'), '{"name":"test-installation"}\n')
  writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name: 'test-bundle', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  writeFileSync(join(bundle, 'cordis.patch.yml'), JSON.stringify([{
    insert: [
      { id: 'config-editor', name: 'cordis:editor' },
      { id: 'settings', name: 'cordis:settings' },
      { id: 'llm', name: 'cordis:llm' },
      // Mounted before the fixed route on purpose: pi-ai declares every
      // provider of its installed catalog in the Models-page directory from
      // the moment it mounts, and that catalog ships a `minimax` entry. A
      // fixed route that reused that id loses the declaration with
      // `DUPLICATE_DIRECTORY` and never activates.
      { id: 'llm-pi-ai', name: 'cordis:pi-ai' },
      { id: 'llm-minimax', name: 'cordis:minimax' },
    ],
  }]))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  const profile = {
    name: 'test', startedBundles: ['test-bundle'], dir, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), cwd: home, home, overlayPaths: [], telemetryDisabledEnv: undefined,
  }
  const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (context) => {
    context.provide('profileContext', profile)
    context.provide('appReady', { onReady: (listener: () => void) => { listener(); return () => {} } })
    Object.assign(context.loader.builtins, {
      editor: ConfigEditor, settings: Settings, llm: LlmRuntime, minimax: MiniMax, 'pi-ai': LlmPiAi,
    })
  })
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(Timer)
  const hmr = ctx.plugin(Hmr, { root: [], ignored: [], debounce: 0 })
  await hmr.await()
  await ctx.hmr.runExclusive(async () => {})
  return ctx
}

it('registers the route and the namespace the Models page lists it under', async () => {
  const ctx = await composed()
  expect(ctx.llm.listProviders().map(provider => provider.id)).toContain('minimax-official')
  expect(ctx.settings.describe({ redactSecrets: true }).map(view => view.ns)).toContain('llm-minimax')
})

it('pairs the directory entry with that namespace, so the row is listable', async () => {
  const ctx = await composed()
  const entry = ctx.llm.listConfigurableProviders().find(candidate => candidate.provider === 'minimax-official')
  expect(entry).toBeDefined()
  expect(ctx.settings.describe().map(view => view.ns)).toContain(entry?.settingsNs)
})

it('carries the key reference the page writes and reads', async () => {
  const ctx = await composed()
  const namespace = ctx.settings.describe({ redactSecrets: true }).find(view => view.ns === 'llm-minimax')
  expect((namespace?.value as { apiKeyEnv?: string } | undefined)?.apiKeyEnv).toBe('MINIMAX_API_KEY')
})

/**
 * The field names one published namespace schema offers.
 *
 * The published schema is a reference graph: the root is the node its `uid`
 * names, and that node's `dict` holds the top-level fields.
 * @param schema - the namespace's published schema.
 * @returns the names of its top-level fields.
 */
function publishedFields(schema: unknown): string[] {
  const root = schema as { uid?: number; refs?: Record<string, { dict?: Record<string, unknown> }> } | undefined
  const node = root?.refs?.[String(root?.uid)]
  return Object.keys(node?.dict ?? {})
}

it('publishes the additional-model layer to the page, so its card can offer it', async () => {
  const ctx = await composed()
  const namespace = ctx.settings.describe({ redactSecrets: true }).find(view => view.ns === 'llm-minimax')
  // The page reads the namespace's published schema, and the settings service
  // publishes only the volatile fields. A field the page cannot see is a
  // field the page cannot offer.
  expect(publishedFields(namespace?.schema)).toContain('additionalModels')
})

it('serves a model the Models page added, without a restart', async () => {
  const ctx = await composed()
  vi.stubEnv('MINIMAX_API_KEY', 'fixture-api-key')
  try {
    expect((await ctx.llm.listModels('minimax-official')).map(model => model.id))
      .not.toContain('MiniMax-M2.7')
    // The page writes the models a user adopted into the route's own layer.
    await ctx.settings.mutate('llm-minimax', [{ op: 'set', path: ['additionalModels'], value: [{ id: 'MiniMax-M2.7' }] }])
    const models = await ctx.llm.listModels('minimax-official')
    expect(models.map(model => model.id)).toContain('MiniMax-M2.7')
    // The route keeps serving the models it declares.
    expect(models.map(model => model.id)).toContain('MiniMax-M4')
  } finally {
    vi.unstubAllEnvs()
  }
})
