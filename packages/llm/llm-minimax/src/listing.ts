/**
 * The model list MiniMax publishes beside its Messages endpoint.
 *
 * `GET {baseURL}/v1/models` answers the Anthropic model-list shape: a `data`
 * array of `{id, type, display_name, created_at}` plus `first_id`, `last_id`,
 * and `has_more`. A longer list is read with `after_id` until it ends.
 *
 * The endpoint is regional, and a key only opens the region it was issued for,
 * so the request goes to the route's own `baseURL` rather than to a fixed
 * host: the China root and the international root serve different accounts.
 *
 * The list carries ids and nothing else — no context window, no modalities, no
 * thinking levels — so a discovered model is described by the facts this
 * package declares, never by the listing.
 *
 * @module @deepseek-ai/dsh-llm-minimax/listing
 */

import { LlmError } from '@deepseek-ai/dsh-llm'

/** One model MiniMax's listing advertises. */
export interface MiniMaxListedModel {
  /** Model id a request names. */
  id: string
  /** Name MiniMax shows beside the id. */
  name: string
  /** Publication instant MiniMax records, when it supplies one. */
  createdAt?: string
}

/** How long one listing request may take. */
const LISTING_TIMEOUT_MS = 10_000

/** Largest listing body this build reads. */
const MAX_LISTING_BYTES = 1_000_000

/** How many pages one listing may span before this build gives up. */
const MAX_LISTING_PAGES = 20

/** How many models one page asks for. */
const PAGE_SIZE = 100

/** What one listing request needs. */
export interface MiniMaxListingRequest {
  /** Anthropic-compatible endpoint root; the listing path is appended to it. */
  baseURL: string
  /** API key the listing authenticates with. */
  apiKey: string
  /** Caller cancellation. */
  signal?: AbortSignal
  /** Transport override; a test supplies its own. */
  fetch?: typeof globalThis.fetch
}

/**
 * Read the models MiniMax currently advertises.
 *
 * The pages are read in order until the listing stops, and a model id seen on
 * two pages is kept once. A listing that cannot be read fails the call rather
 * than answering with an empty list, because an empty list reads as "MiniMax
 * serves no models" and would drop a working catalog.
 * @param request - endpoint, key, cancellation, and optional transport.
 * @returns the advertised models, in listing order.
 * @throws LlmError with code `INVALID_CREDENTIAL` when the key is refused,
 * `SERVER` when the endpoint answers with another failure status, `TRANSPORT`
 * when the request itself fails, and `MALFORMED_RESPONSE` when the body is not
 * a readable model list.
 */
export async function fetchMiniMaxModelList(request: MiniMaxListingRequest): Promise<MiniMaxListedModel[]> {
  const fetchImpl = request.fetch ?? globalThis.fetch
  const models: MiniMaxListedModel[] = []
  const seen = new Set<string>()
  let afterId: string | undefined
  for (let page = 0; page < MAX_LISTING_PAGES; page++) {
    const url = new URL(`${request.baseURL.replace(/\/+$/, '')}/v1/models`)
    url.searchParams.set('limit', String(PAGE_SIZE))
    if (afterId !== undefined) url.searchParams.set('after_id', afterId)
    const body = await readListingPage(fetchImpl, url, request)
    for (const model of readListedModels(body)) {
      if (seen.has(model.id)) continue
      seen.add(model.id)
      models.push(model)
    }
    if (body['has_more'] !== true) return models
    const last = body['last_id']
    if (typeof last !== 'string' || last.length === 0) {
      throw new LlmError('llm-minimax: the model listing reports more pages but names no last id', 'MALFORMED_RESPONSE')
    }
    afterId = last
  }
  throw new LlmError('llm-minimax: the model listing spans more pages than this build reads', 'MALFORMED_RESPONSE')
}

/**
 * Read one listing page.
 * @param fetchImpl - transport used for the request.
 * @param url - page URL to read.
 * @param request - the original request, for its key and cancellation.
 * @returns the parsed body.
 * @throws LlmError when the page cannot be read.
 */
async function readListingPage(
  fetchImpl: typeof globalThis.fetch,
  url: URL,
  request: MiniMaxListingRequest,
): Promise<Record<string, unknown>> {
  const timeout = AbortSignal.timeout(LISTING_TIMEOUT_MS)
  const signal = request.signal === undefined ? timeout : AbortSignal.any([request.signal, timeout])
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'x-api-key': request.apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal,
    })
  } catch (error: unknown) {
    throw new LlmError(
      `llm-minimax: the model listing request failed: ${error instanceof Error ? error.message : String(error)}`,
      'TRANSPORT',
      { cause: error },
    )
  }
  if (response.status === 401 || response.status === 403) {
    throw new LlmError(
      `llm-minimax: the model listing answered HTTP ${response.status}; the API key is not accepted for it`,
      'INVALID_CREDENTIAL',
      { status: response.status },
    )
  }
  if (!response.ok) {
    throw new LlmError(
      `llm-minimax: the model listing answered HTTP ${response.status}`,
      'SERVER',
      { status: response.status },
    )
  }
  const text = await response.text()
  if (text.length > MAX_LISTING_BYTES) {
    throw new LlmError('llm-minimax: the model listing body is larger than this build reads', 'MALFORMED_RESPONSE')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    throw new LlmError('llm-minimax: the model listing body is not JSON', 'MALFORMED_RESPONSE', { cause: error })
  }
  if (!isRecord(parsed)) {
    throw new LlmError('llm-minimax: the model listing body is not a model list', 'MALFORMED_RESPONSE')
  }
  return parsed
}

/**
 * Read the model entries one listing page carries.
 * @param body - one parsed listing page.
 * @returns the entries that name a model.
 */
function readListedModels(body: Record<string, unknown>): MiniMaxListedModel[] {
  const data = body['data']
  if (!Array.isArray(data)) return []
  const models: MiniMaxListedModel[] = []
  for (const entry of data) {
    if (!isRecord(entry)) continue
    const id = entry['id']
    if (typeof id !== 'string' || id.length === 0) continue
    const displayName = entry['display_name']
    const createdAt = entry['created_at']
    models.push({
      id,
      name: typeof displayName === 'string' && displayName.length > 0 ? displayName : id,
      ...typeof createdAt === 'string' && createdAt.length > 0 ? { createdAt } : {},
    })
  }
  return models
}

/** Whether a value is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
