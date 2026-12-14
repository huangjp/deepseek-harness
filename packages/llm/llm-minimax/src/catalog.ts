/**
 * What a MiniMax model is, as this build understands it.
 *
 * MiniMax's listing publishes ids alone, so the facts a model needs come from
 * here. A declared model states its own; any other model is described by the
 * generation it belongs to, because MiniMax's naming is the only evidence the
 * listing leaves:
 *
 * - The current generation — `MiniMax-M3` and later — serves a 1,000,000-token
 *   context window, takes text and image input, and always thinks. `M3` alone
 *   starts with thinking off; the generations after it cannot be turned off.
 * - The `MiniMax-M2` generation serves a 204,800-token context window, takes
 *   text alone, and has no tunable thinking depth.
 *
 * A model from a generation this build has never heard of is described as the
 * current generation, which is the shape a newly released flagship has. A
 * deployment that knows better states the difference in the route's `models`
 * configuration, and that configuration wins over every fact derived here.
 *
 * @module @deepseek-ai/dsh-llm-minimax/catalog
 */

import type { PiAiModelProfile, PiAiReasoningEfforts } from '@deepseek-ai/dsh-llm-pi-ai'

/**
 * Thinking depths MiniMax accepts in `output_config.effort`, least to greatest.
 * `none` is not among them: the documented answer to it is `400`.
 */
export const MINIMAX_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/** One MiniMax thinking depth. */
export type MiniMaxEffort = typeof MINIMAX_EFFORTS[number]

/** MiniMax's own default depth when a request names none. */
export const MINIMAX_DEFAULT_EFFORT: MiniMaxEffort = 'max'

/** The effort → wire-value mapping the generations that tune their depth use. */
export const MINIMAX_EFFORT_WIRE: Readonly<Record<MiniMaxEffort, MiniMaxEffort>> = {
  low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max',
}

/** Context window the current generation declares. */
const FLAGSHIP_CONTEXT_WINDOW = 1_000_000

/** Context window the `MiniMax-M2` generation declares. */
const M2_CONTEXT_WINDOW = 204_800

/** Ids of the models this build declares with their own facts. */
const DECLARED_FACTS: Readonly<Record<string, MiniMaxModelFacts>> = {
  'MiniMax-M4': {
    contextWindow: FLAGSHIP_CONTEXT_WINDOW,
    input: ['text', 'image'],
    reasoningEfforts: { ...MINIMAX_EFFORT_WIRE },
    forceAdaptiveThinking: true,
  },
  'MiniMax-M3.1-Flash': {
    contextWindow: FLAGSHIP_CONTEXT_WINDOW,
    input: ['text', 'image'],
    reasoningEfforts: { ...MINIMAX_EFFORT_WIRE },
    forceAdaptiveThinking: true,
  },
  'MiniMax-M3': {
    contextWindow: FLAGSHIP_CONTEXT_WINDOW,
    input: ['text', 'image'],
    // M3 thinks only on request: `off` sends no thinking configuration at
    // all, and an explicit level turns adaptive thinking on.
    reasoningEfforts: { off: null, ...MINIMAX_EFFORT_WIRE },
    forceAdaptiveThinking: true,
  },
}

/** The facts of the generation a model id names. */
const FLAGSHIP_FACTS: MiniMaxModelFacts = {
  contextWindow: FLAGSHIP_CONTEXT_WINDOW,
  input: ['text', 'image'],
  reasoningEfforts: { ...MINIMAX_EFFORT_WIRE },
  forceAdaptiveThinking: true,
}

/** The facts of the `MiniMax-M2` generation, which is text alone and untuned. */
const M2_FACTS: MiniMaxModelFacts = {
  contextWindow: M2_CONTEXT_WINDOW,
  input: ['text'],
  // No depth the endpoint reads, and no way to turn thinking off. The route
  // therefore requests no thinking for this generation: the endpoint thinks on
  // its own, and an empty level map is a refusal pi-ai would reject the model
  // over.
  forceAdaptiveThinking: false,
}

/** The model ids this build declares, newest first. */
const DECLARED_IDS = ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3'] as const

/** What one MiniMax model accepts and how deep it thinks. */
export interface MiniMaxModelFacts {
  /** Maximum combined request and response context, in tokens. */
  contextWindow: number
  /** Request modalities the model accepts. */
  input: readonly ('text' | 'image')[]
  /**
   * Thinking depths the model offers and their wire spellings. Absent means the
   * route requests no thinking for it: the endpoint thinks on its own, and an
   * empty map is a refusal pi-ai would reject the model over.
   */
  reasoningEfforts?: PiAiReasoningEfforts
  /** Whether the endpoint accepts the adaptive thinking shape. */
  forceAdaptiveThinking: boolean
}

/**
 * One model a deployment declares for this route.
 *
 * Every field the model leaves out is the one this build derives from the
 * model's id, so a declaration that corrects one fact corrects only that fact.
 */
export interface MiniMaxModelConfig {
  /** Model id a request names. */
  id: string
  /** Name the selector shows; defaults to the id. */
  name?: string
  /** Request modalities the model accepts. */
  input?: readonly ('text' | 'image')[]
  /** Maximum combined request and response context, in tokens. */
  contextWindow?: number
  /** Maximum output tokens. */
  maxTokens?: number
}

/**
 * The facts of one model id.
 *
 * A declared model states its own; the `MiniMax-M2` generation keeps its
 * narrower shape; every other id is read as the current generation.
 * @param id - model id a request would name.
 * @returns the facts this build uses for that model.
 */
export function minimaxModelFacts(id: string): MiniMaxModelFacts {
  const declared = DECLARED_FACTS[id]
  if (declared !== undefined) return declared
  if (id.startsWith('MiniMax-M2')) return M2_FACTS
  return FLAGSHIP_FACTS
}

/**
 * Complete one configured model with the facts it does not declare.
 *
 * A configuration entry names a model and may correct any fact about it; every
 * fact it leaves out is the one this build derives, so a deployment that
 * disagrees with the derivation can state its own answer field by field.
 * @param model - one configured model entry.
 * @returns the entry with every fact resolved.
 */
export function completeMiniMaxModel(model: MiniMaxModelConfig): PiAiModelProfile {
  const facts = minimaxModelFacts(model.id)
  // Schemastery materializes an absent array as `[]`, so an empty list states
  // no answer rather than "this model accepts nothing".
  const input = model.input === undefined || model.input.length === 0 ? facts.input : model.input
  return {
    id: model.id,
    name: model.name ?? model.id,
    contextWindow: model.contextWindow ?? facts.contextWindow,
    ...model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens },
    input: [...input],
    ...facts.reasoningEfforts === undefined ? {} : { reasoningEfforts: { ...facts.reasoningEfforts } },
    compat: {
      forceAdaptiveThinking: facts.forceAdaptiveThinking,
      // MiniMax ignores the sampling fields on every model it serves.
      supportsTemperature: false,
    },
  }
}

/**
 * Assemble the route's catalog.
 *
 * The declared models come first, in their own order; a configured model that
 * names one of them replaces it, and a configured model this build has never
 * heard of is appended. Every entry is completed with the facts it leaves out.
 * @param extra - models the deployment declared or adopted.
 * @returns the catalog the route serves.
 */
export function minimaxCatalog(extra: readonly MiniMaxModelConfig[] = []): PiAiModelProfile[] {
  const byId = new Map<string, MiniMaxModelConfig>()
  for (const id of DECLARED_IDS) byId.set(id, { id, name: id })
  for (const model of extra) byId.set(model.id, model)
  return [...byId.values()].map(completeMiniMaxModel)
}

/**
 * The models this build declares for the route.
 *
 * Every entry accepts images; MiniMax also accepts video content blocks, which
 * the Harness content model cannot carry yet, so a modality this build cannot
 * send is not advertised here. `MiniMax-M4` and `MiniMax-M3.1-Flash` omit `off`
 * because the endpoint rejects a disabled-thinking request outright.
 * @returns the declared models, newest first.
 */
export function minimaxModels(): PiAiModelProfile[] {
  return DECLARED_IDS.map(id => completeMiniMaxModel({ id, name: id }))
}
