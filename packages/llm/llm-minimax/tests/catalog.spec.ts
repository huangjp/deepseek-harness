/**
 * What this build knows about a MiniMax model, and how a declaration corrects
 * it.
 *
 * MiniMax's listing publishes ids alone, so every fact a model is served with
 * comes from here. The derivation is the part that can be wrong, so it is
 * pinned: a declared model states its own, the `M2` generation keeps its
 * narrower shape, and a declaration fills only the field it names.
 */

import { describe, expect, it } from 'vitest'
import { completeMiniMaxModel, minimaxCatalog, minimaxModelFacts, minimaxModels } from '../src/catalog.ts'

describe('MiniMax model facts', () => {
  it('states each declared model its own facts', () => {
    expect(minimaxModelFacts('MiniMax-M4')).toEqual({
      contextWindow: 1_000_000,
      input: ['text', 'image'],
      reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
      forceAdaptiveThinking: true,
    })
    // M3 thinks only on request, so it keeps an `off` level the others refuse.
    expect(minimaxModelFacts('MiniMax-M3').reasoningEfforts).toMatchObject({ off: null })
    expect(minimaxModelFacts('MiniMax-M4').reasoningEfforts).not.toHaveProperty('off')
  })

  it('keeps the M2 generation at its narrower shape', () => {
    expect(minimaxModelFacts('MiniMax-M2.7')).toEqual({
      contextWindow: 204_800,
      input: ['text'],
      forceAdaptiveThinking: false,
    })
    expect(minimaxModelFacts('MiniMax-M2.7-highspeed').contextWindow).toBe(204_800)
  })

  it('reads a generation this build has never heard of as the current one', () => {
    expect(minimaxModelFacts('MiniMax-M5')).toEqual(minimaxModelFacts('MiniMax-M4'))
  })

  it('completes a declaration with only the facts it leaves out', () => {
    const completed = completeMiniMaxModel({ id: 'MiniMax-M2.7', contextWindow: 131_072 })
    expect(completed.contextWindow).toBe(131_072)
    expect(completed.input).toEqual(['text'])
    expect(completed.name).toBe('MiniMax-M2.7')
    // MiniMax ignores the sampling fields on every model it serves.
    expect(completed.compat).toMatchObject({ forceAdaptiveThinking: false, supportsTemperature: false })
  })

  it('serves the declared models with their own facts', () => {
    const models = minimaxModels()
    expect(models.map(model => model.id)).toEqual(['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3'])
    for (const model of models) {
      expect(model.contextWindow).toBe(1_000_000)
      expect(model.input).toEqual(['text', 'image'])
      expect(model.compat).toMatchObject({ forceAdaptiveThinking: true, supportsTemperature: false })
    }
  })

  it('reads an empty modality list as no answer', () => {
    // Schemastery materializes an absent array as `[]`, so an empty list must
    // not become "this model accepts nothing".
    expect(completeMiniMaxModel({ id: 'MiniMax-M2.7', input: [] }).input).toEqual(['text'])
  })

  it('keeps a declared modality list', () => {
    expect(completeMiniMaxModel({ id: 'MiniMax-M4', input: ['text'] }).input).toEqual(['text'])
  })

  it('keeps a declared output cap', () => {
    expect(completeMiniMaxModel({ id: 'MiniMax-M4', maxTokens: 4096 }).maxTokens).toBe(4096)
  })
})

describe('MiniMax route catalog', () => {
  it('adds a declared model the build has never heard of', () => {
    const catalog = minimaxCatalog([{ id: 'MiniMax-M2.7' }])
    expect(catalog.map(model => model.id)).toEqual(['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M2.7'])
    expect(catalog[3]?.contextWindow).toBe(204_800)
    expect(catalog[3]?.input).toEqual(['text'])
  })

  it('lets a declaration correct a declared model', () => {
    const catalog = minimaxCatalog([{ id: 'MiniMax-M3', name: 'M3 (long context)', contextWindow: 2_000_000 }])
    expect(catalog.map(model => model.id)).toEqual(['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3'])
    expect(catalog[2]?.name).toBe('M3 (long context)')
    expect(catalog[2]?.contextWindow).toBe(2_000_000)
  })

  it('serves only the declared models when nothing is declared', () => {
    expect(minimaxCatalog().map(model => model.id)).toEqual(['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3'])
  })
})
