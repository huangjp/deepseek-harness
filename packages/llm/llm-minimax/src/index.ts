/**
 * MiniMax as a first-party model provider.
 *
 * The route is registered from code, the way `deepseek-official` is: it is not
 * a user-declared `llm-pi-ai` entry, so the deployment chooses only the
 * endpoint, the credential reference, the default thinking depth, and the
 * models it wants served beyond the ones this build declares. One API key
 * stored under that reference is enough — every model and capability on this
 * route authenticates with it.
 *
 * The models MiniMax publishes beyond the declared ones are reached through
 * the model-discovery seam, which asks the endpoint for its current list; a
 * surface that offers one to the user then records it in `models`.
 *
 * @module @deepseek-ai/dsh-llm-minimax
 */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import {
  MINIMAX_DEFAULT_API_KEY_ENV,
  MINIMAX_DEFAULT_BASE_URL,
  MINIMAX_DEFAULT_EFFORT,
  MINIMAX_EFFORTS,
  MINIMAX_PROVIDER,
  registerMiniMaxProvider,
} from './provider.ts'
import type { MiniMaxEffort } from './provider.ts'
import type { MiniMaxModelConfig } from './catalog.ts'

export {
  MINIMAX_DEFAULT_API_KEY_ENV,
  MINIMAX_DEFAULT_BASE_URL,
  MINIMAX_DEFAULT_EFFORT,
  MINIMAX_EFFORTS,
  MINIMAX_PROVIDER,
  minimaxModels,
  minimaxProfile,
  registerMiniMaxProvider,
} from './provider.ts'
export type { MiniMaxEffort, MiniMaxRouteOptions } from './provider.ts'
export { fetchMiniMaxModelList } from './listing.ts'
export type { MiniMaxListedModel } from './listing.ts'
export { minimaxCatalog, minimaxModelFacts } from './catalog.ts'
export type { MiniMaxModelConfig, MiniMaxModelFacts } from './catalog.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'llm-minimax'

/** The LLM seam this provider registers into. */
export const inject = ['llm']

/** The schema of one declared model. */
const modelConfig = z.object({
  id: z.string().required(),
  name: z.string(),
  input: z.array(z.union(['text', 'image'])),
  contextWindow: z.number().step(1).min(1),
  maxTokens: z.number().step(1).min(1),
})

/** Plugin configuration: where the route points and how it authenticates. */
export interface Config {
  /** Credential reference holding the MiniMax API key. */
  apiKeyEnv: Volatile<string>
  /** Anthropic-compatible endpoint root; the Messages path is appended. */
  baseURL: Volatile<string>
  /** Thinking depth a request that names none materializes; MiniMax defaults to `max`. */
  reasoningEffort: Volatile<MiniMaxEffort>
  /**
   * Models served in addition to the ones this build declares. An entry
   * naming a declared model corrects it; an entry naming any other model adds
   * it. The field is volatile, so a write reaches the route without a restart.
   */
  additionalModels: Volatile<readonly MiniMaxModelConfig[]>
}

export const Config = z.object({
  apiKeyEnv: z.string().role('credential-ref').default(MINIMAX_DEFAULT_API_KEY_ENV).volatile(),
  baseURL: z.string().default(MINIMAX_DEFAULT_BASE_URL).volatile(),
  reasoningEffort: z.union([...MINIMAX_EFFORTS]).default(MINIMAX_DEFAULT_EFFORT).volatile(),
  // The Models page writes the models a user adopts, so the field is volatile:
  // a settings write must reach the route without a remount.
  additionalModels: z.array(modelConfig).default([]).volatile(),
})

/**
 * Register the MiniMax route and its Models-page directory entry.
 * @param ctx - plugin context with the LLM registry injected.
 * @param config - endpoint, credential reference, default depth, and models.
 */
export function apply(ctx: Context, config: Config): void {
  // Mirror the other first-party routes: keep the settings service alive for
  // this fiber without generating a Plugins page for the namespace. The Models
  // page reads `apiKeyEnv` from this namespace to join the stored credential.
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  const settingsNs = ctx.fiber.entry?.options.id ?? name
  ctx.llm.registerConfigurableProviders([{
    provider: MINIMAX_PROVIDER,
    displayName: 'MiniMax',
    settingsNs,
    // Empty path plus a root-level `apiKeyEnv`: the row is listed with its key
    // state but carries no delete control, exactly like `deepseek-official`.
    settingsPath: [],
  }])
  registerMiniMaxProvider(ctx, {
    baseURL: config.baseURL.get(),
    apiKeyEnv: config.apiKeyEnv.get(),
    reasoningEffort: config.reasoningEffort.get(),
    additionalModels: () => config.additionalModels.get(),
    settingsNs,
  })
}
