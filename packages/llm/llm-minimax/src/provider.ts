/**
 * The MiniMax provider route: one fixed, code-registered route over MiniMax's
 * Anthropic-compatible Messages endpoint.
 *
 * MiniMax speaks the Anthropic Messages wire with two provider-specific rules
 * this profile states explicitly, because they are exactly where a generic
 * client drifts from the documented contract:
 *
 * - Thinking is controlled by `thinking: { type: "adaptive" }` plus
 *   `output_config.effort`. `MiniMax-M4` and `MiniMax-M3.1-Flash` always think
 *   and answer `400` to `{"type":"disabled"}`, so `off` is not offered for
 *   them; `MiniMax-M3` thinks only when asked, so it keeps `off`.
 * - `output_config.effort` takes `low`, `medium`, `high`, `xhigh`, or `max`,
 *   and defaults to `max`. The route therefore advertises exactly those levels
 *   and publishes `max` as its default, so the selector shows the level MiniMax
 *   itself would use instead of an invented one.
 *
 * The route id is fixed (`minimax`) rather than user-declared: a deployment
 * configures the endpoint and the credential reference, never the identity, so
 * a saved model selection keeps naming this route when the base URL or the key
 * changes.
 *
 * The catalog is this package's own, extended by what the deployment declares
 * and by the models a user adopts from MiniMax's live listing; the listing
 * itself is reached through the model-discovery seam, so a surface that offers
 * a model to the user asks the endpoint rather than trusting a catalog entry.
 *
 * @module @deepseek-ai/dsh-llm-minimax/provider
 */
import type { Context } from '@deepseek-ai/cordis'
import { LlmError, resolveImageAttachmentAccess } from '@deepseek-ai/dsh-llm'
import type { QuotaRemaining, QuotaWindowPlan } from '@deepseek-ai/dsh-llm'
import { credentialRef, normalizeApiKey, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-fs'
import { classifyMiniMaxProviderError, resolveMiniMaxQuotaRemaining, resolveMiniMaxQuotaWindow } from './quota.ts'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { PiAiAdapter, type PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import type { ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { authContextFrom, credentialStoreFrom, resolveProfiles } from '@deepseek-ai/dsh-llm-pi-ai/route-support'
import { MINIMAX_DEFAULT_EFFORT, minimaxCatalog, minimaxModelFacts } from './catalog.ts'
import type { MiniMaxEffort, MiniMaxModelConfig } from './catalog.ts'
import { fetchMiniMaxModelList } from './listing.ts'

export {
  MINIMAX_DEFAULT_EFFORT,
  MINIMAX_EFFORTS,
  minimaxModels,
} from './catalog.ts'
export type { MiniMaxEffort } from './catalog.ts'

/**
 * Provider route this plugin owns; a saved selection names exactly this id.
 *
 * The id is not `minimax`: pi-ai's installed catalog already ships a provider
 * called `minimax` (its own Anthropic-compatible profile), and `llm-pi-ai`
 * declares every catalog provider in the Models-page directory from the moment
 * it mounts — dormant or not. A fixed route claiming `minimax` therefore loses
 * to that declaration with `DUPLICATE_DIRECTORY`, and the whole entry fails to
 * activate. `minimax-official` follows the pattern `deepseek-official` uses,
 * for the same reason: the first-party route owns a distinct id from the
 * catalog entry of the same vendor.
 */
export const MINIMAX_PROVIDER = 'minimax-official'

/** MiniMax's China-region Anthropic-compatible root; `/v1/messages` is appended by the client. */
export const MINIMAX_DEFAULT_BASE_URL = 'https://api.minimax.cn/anthropic'

/** Ambient credential name the Models page writes when the user pastes a key. */
export const MINIMAX_DEFAULT_API_KEY_ENV = 'MINIMAX_API_KEY'

/** Context window the route publishes for a model that declares none. */
const CONTEXT_WINDOW = 1_000_000

/**
 * Output capability MiniMax recommends for the Messages-compatible models.
 * MiniMax accepts up to 524,288; the recommended value keeps a request inside
 * the documented limit without asking for the extreme.
 */
const MAX_OUTPUT_TOKENS = 131_072

/** Deployment choices one route resolves. */
export interface MiniMaxRouteOptions {
  /** Anthropic-compatible endpoint root. */
  baseURL: string
  /** Credential reference holding the API key. */
  apiKeyEnv: string
  /** Depth materialized into a request that names none; defaults to MiniMax's own. */
  reasoningEffort?: MiniMaxEffort | undefined
  /**
   * Models the deployment declared or adopted, read at every operation so a
   * settings write reaches the route without a restart.
   */
  additionalModels?: (() => readonly MiniMaxModelConfig[]) | undefined
  /**
   * Settings namespace whose section configures this route; the model
   * discovery under it answers the Models page.
   */
  settingsNs?: string | undefined
}

/**
 * Build the pi-ai profile for the route.
 * @param options - endpoint, credential reference, default depth, and models.
 * @returns the provider profile handed to the adapter.
 */
export function minimaxProfile(options: MiniMaxRouteOptions): PiAiProviderProfile {
  const credential = credentialRef(options.apiKeyEnv)
  return {
    displayName: 'MiniMax',
    api: 'anthropic-messages',
    baseURL: options.baseURL,
    apiKeyEnv: credential,
    models: minimaxCatalog(options.additionalModels?.() ?? []),
    defaultContextWindow: CONTEXT_WINDOW,
    defaultMaxTokens: MAX_OUTPUT_TOKENS,
    reasoning: options.reasoningEffort ?? MINIMAX_DEFAULT_EFFORT,
  }
}

/**
 * Resolve the route's API key without falling back to an unauthenticated
 * request: a named reference that resolves to nothing is a configuration
 * failure, not an anonymous call.
 * @param ctx - plugin context carrying the credentials service.
 * @param ref - credential reference the deployment named.
 * @returns the usable key.
 */
function usableApiKey(raw: string, ref: CredentialRef): string {
  const checked = normalizeApiKey(raw)
  if (checked.ok) return checked.value
  throw new LlmError(
    checked.reason === 'empty'
      ? `llm-minimax: the API key resolved from ${ref} is blank; set ${ref} to the raw key`
        + ' (the web Models page writes it) or export it in the launching environment'
      : `llm-minimax: the API key resolved from ${ref} contains characters no HTTP header can carry;`
        + ` set ${ref} to the raw key alone (the web Models page writes it)`,
    'INVALID_CREDENTIAL',
  )
}

async function resolveApiKey(ctx: Context, ref: CredentialRef): Promise<string> {
  const credentials = ctx.get('credentials')
  if (credentials !== undefined) {
    const hit = await credentials.resolve(ref)
    if (hit !== undefined) return usableApiKey(hit.value, ref)
  } else {
    const ambient = launchEnvironmentOf(ctx).get(ref)
    if (ambient !== undefined && ambient.value.length > 0) return usableApiKey(ambient.value, ref)
  }
  throw new LlmError(
    `llm-minimax: no API key for provider route "${MINIMAX_PROVIDER}"; store ${ref} through the credentials`
    + ' service (the web Models page writes it), or export it in the launching environment',
    'MISSING_CREDENTIAL',
  )
}

/**
 * Answer the Models page with the models MiniMax currently advertises.
 *
 * The listing carries ids alone, so each answer carries the facts this build
 * derives for that id; a surface that offers a model to the user therefore
 * shows the capabilities the route would serve it with.
 * @param ctx - plugin context carrying the credentials service.
 * @param options - the route's endpoint, credential reference, and namespace.
 * @returns the discovery callback registered on the model-discovery seam.
 */
function modelDiscovery(
  ctx: Context,
  options: MiniMaxRouteOptions,
): (request: { provider?: string; baseURL?: string; apiKey?: string }, signal?: AbortSignal) => Promise<{
  id: string
  name?: string
  contextWindow?: number
  inputModalities?: readonly ('text' | 'image')[]
}[]> {
  return async (request, signal) => {
    if (request.provider !== undefined && request.provider !== MINIMAX_PROVIDER) {
      throw new LlmError(
        `llm-minimax: the model discovery answers route "${MINIMAX_PROVIDER}", not "${request.provider}"`,
        'INVALID_DISCOVERY',
      )
    }
    const baseURL = request.baseURL ?? options.baseURL
    const apiKey = request.apiKey ?? await resolveApiKey(ctx, credentialRef(options.apiKeyEnv))
    const listed = await fetchMiniMaxModelList({
      baseURL,
      apiKey,
      ...signal === undefined ? {} : { signal },
    })
    return listed.map((model) => {
      const facts = minimaxModelFacts(model.id)
      return {
        id: model.id,
        name: model.name,
        contextWindow: facts.contextWindow,
        inputModalities: [...facts.input],
      }
    })
  }
}

/**
 * Register the route on the LLM seam.
 * @param ctx - plugin context with the LLM registry injected.
 * @param options - endpoint, credential reference, default depth, and models.
 */
export function registerMiniMaxProvider(ctx: Context, options: MiniMaxRouteOptions): void {
  // The catalog follows the configuration live: a settings write reaches the
  // next request without a restart, and the profile is rebuilt only when the
  // models themselves changed.
  let catalogModels: readonly MiniMaxModelConfig[] | undefined
  let profiles = resolveProfiles({ [MINIMAX_PROVIDER]: minimaxProfile(options) }, 'deferred')
  const currentProfiles = (): ReadonlyMap<string, ResolvedPiAiProviderProfile> => {
    const models = options.additionalModels?.() ?? []
    if (models !== catalogModels) {
      catalogModels = models
      profiles = resolveProfiles({ [MINIMAX_PROVIDER]: minimaxProfile(options) }, 'deferred')
    }
    return profiles
  }
  const degraded = new Set<string>()
  const adapter = new PiAiAdapter({
    profiles: () => currentProfiles(),
    resolveApiKey: async () => resolveApiKey(ctx, credentialRef(options.apiKeyEnv)),
    auth: {
      credentials: credentialStoreFrom(ctx),
      authContext: authContextFrom(ctx),
    },
    resolveAttachments: () => ctx.get('attachments'),
    resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
      attachments,
      hostPath => ctx.get('fs')?.processPathFromHostPath(hostPath),
      ref,
    ),
    classifyProviderError: classifyMiniMaxProviderError,
    onReplayDegrade: ({ provider, model, reason }) => {
      const key = `${provider}/${model}\u0000${reason}`
      if (degraded.has(key)) return
      degraded.add(key)
      ctx.logger.warn(
        `llm-minimax: unusable Messages replay state on assistant history for route "${provider}/${model}";`
        + ` sending provider-neutral content (${reason})`,
      )
    },
  })
  ctx.llm.registerAdapter([MINIMAX_PROVIDER], adapter)
  if (options.settingsNs !== undefined && options.settingsNs.length > 0) {
    ctx.llm.registerModelDiscovery(options.settingsNs, modelDiscovery(ctx, options))
  }
  ctx.on('llm/quota-window', async (request, next): Promise<QuotaWindowPlan | undefined> => {
    if (request.provider !== MINIMAX_PROVIDER) return next()
    if (request.signal.aborted) return { window: 'unknown' }
    try {
      const apiKey = await resolveApiKey(ctx, credentialRef(options.apiKeyEnv))
      return await resolveMiniMaxQuotaWindow({
        baseURL: options.baseURL,
        apiKey,
        signal: request.signal,
      })
    } catch (error: unknown) {
      ctx.logger.warn(
        'llm-minimax: could not read the quota clock: %s',
        error instanceof Error ? error.message : 'unknown error',
      )
      return { window: 'unknown' }
    }
  })
  ctx.on('llm/quota-remaining', async (request, next): Promise<QuotaRemaining | undefined> => {
    if (request.provider !== MINIMAX_PROVIDER) return next()
    if (request.signal.aborted) return undefined
    try {
      const apiKey = await resolveApiKey(ctx, credentialRef(options.apiKeyEnv))
      const remainingRatio = await resolveMiniMaxQuotaRemaining({
        baseURL: options.baseURL,
        apiKey,
        signal: request.signal,
      })
      return remainingRatio === undefined ? undefined : { remainingRatio }
    } catch (error: unknown) {
      ctx.logger.warn(
        'llm-minimax: could not read remaining quota: %s',
        error instanceof Error ? error.message : 'unknown error',
      )
      return undefined
    }
  })
}
