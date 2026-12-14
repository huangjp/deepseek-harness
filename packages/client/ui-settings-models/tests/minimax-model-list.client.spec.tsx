// @vitest-environment jsdom
/**
 * The MiniMax card's additional-model layer: the endpoint interrogation that
 * fills it, the write that stores it at the namespace root, and the refusal
 * that leaves the rows editable.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Schema from '@deepseek-ai/schemastery'
import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { LlmDiscoveredModel, SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { ProviderEditor } from '../src/client/ProviderEditor.tsx'
import { createModelsOperations } from '../src/client/operations.ts'
import type { ModelsOperations } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'
import { settingsSchema } from './settings-schema.client.ts'

afterEach(cleanup)

const t = (key: keyof typeof en): string => en[key]

/** The MiniMax route's profile as the Host serializes it. */
const MiniMaxConfig = Schema.object({
  apiKeyEnv: Schema.string().role('credential-ref').default('MINIMAX_API_KEY'),
  baseURL: Schema.string().default('https://api.minimax.cn/anthropic'),
  reasoningEffort: Schema.union(['low', 'medium', 'high', 'xhigh', 'max']).default('max'),
  additionalModels: Schema.array(Schema.object({
    id: Schema.string().required(),
    name: Schema.string(),
    input: Schema.array(Schema.union(['text', 'image'])),
    contextWindow: Schema.number().step(1).min(1),
    maxTokens: Schema.number().step(1).min(1),
  })),
})

/** The route's effective profile, with the user's own layer as given. */
function minimaxNamespace(user: Record<string, JsonValue> = {}): SettingsNamespaceView {
  const profile = {
    apiKeyEnv: 'MINIMAX_API_KEY',
    baseURL: 'https://api.minimax.cn/anthropic',
    reasoningEffort: 'max',
  }
  return {
    ns: 'llm-minimax',
    schema: JSON.parse(JSON.stringify(MiniMaxConfig.toJSON())) as JsonValue,
    value: profile,
    base: profile,
    user,
    autoGenerate: true, applies: 'live',
    secrets: [],
    revision: 3,
  }
}

/** The wire face the card's operations are bound to. */
interface ScriptedFace {
  llm: { discoverModels: ReturnType<typeof vi.fn> }
  settings: { mutate: ReturnType<typeof vi.fn> }
  credentials: { set: ReturnType<typeof vi.fn>; unset: ReturnType<typeof vi.fn> }
}

const contexts = new WeakMap<object, Context>()
function ctxWith(face: object): Context {
  const existing = contexts.get(face)
  if (existing !== undefined) return existing
  const ctx = Object.assign(new Context(), { remote: { ...face } })
  contexts.set(face, ctx)
  return ctx
}

const operations = new WeakMap<object, ModelsOperations>()
function operationsWith(face: object): ModelsOperations {
  const existing = operations.get(face)
  if (existing !== undefined) return existing
  const bound = createModelsOperations(ctxWith(face))
  operations.set(face, bound)
  return bound
}

/** One discovered model, as the Host's discovery answers it. */
function ok<T>(value: T) {
  return { ok: true as const, value }
}

/** A scripted face whose discovery answers with the given models. */
function scriptedFace(models: readonly LlmDiscoveredModel[] = []): ScriptedFace {
  const namespace = minimaxNamespace()
  return {
    llm: {
      discoverModels: vi.fn(() => Promise.resolve(ok(models))),
    },
    settings: {
      mutate: vi.fn(() => Promise.resolve(ok(namespace))),
    },
    credentials: {
      set: vi.fn(() => Promise.resolve(ok(undefined))),
      unset: vi.fn(() => Promise.resolve(ok(undefined))),
    },
  }
}

/** The card under test, over one scripted face. */
function renderCard(face: ScriptedFace, namespace = minimaxNamespace()): void {
  render(
    <ProviderEditor
      provider="minimax-official"
      displayName="MiniMax"
      namespace={namespace}
      settingsPath={[]}
      schema={settingsSchema}
      operations={operationsWith(face)}
      t={t}
      readOnly={false}
      onClose={vi.fn()}
    />,
  )
}
describe('the MiniMax card', () => {
  it('offers the additional-model list beside its key', () => {
    renderCard(scriptedFace())

    // The list is the route's own field, so the card writes the models the
    // user adds beside the ones the route declares.
    expect(screen.getByRole('region', { name: en.additionalModelsTitle })).toBeTruthy()
    expect(screen.getByText(en.fetchModels)).toBeTruthy()
    expect(screen.getByText(en.additionalModelsEmpty)).toBeTruthy()
    expect(screen.getByText(en.additionalModelsNote)).toBeTruthy()
    // The endpoint and the wire switches belong to the route, not to the card.
    expect(screen.queryByLabelText(en.baseUrl)).toBeNull()
    expect(screen.queryByText(en.customized)).toBeNull()
  })

  it('shows the models the user already added', () => {
    renderCard(scriptedFace(), minimaxNamespace({
      additionalModels: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7' }],
    }))

    expect(screen.getByLabelText<HTMLInputElement>(`${en.modelId} 1`).value).toBe('MiniMax-M2.7')
    expect(screen.getByText(en.additionalModelsCustomized)).toBeTruthy()
  })

  it('leaves the route models alone when the user removes what they added', () => {
    renderCard(scriptedFace(), minimaxNamespace({
      additionalModels: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7' }],
    }))

    fireEvent.click(screen.getByLabelText(`${en.removeModel} 1`))

    // The route's own models stay served, so an empty layer is not a
    // customized catalog.
    expect(screen.getByText(en.additionalModelsInherited)).toBeTruthy()
    expect(screen.getByText(en.additionalModelsEmpty)).toBeTruthy()
  })

  it('asks the route namespace about the models the endpoint serves', async () => {
    const face = scriptedFace()
    renderCard(face)

    fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: 'sk-typed' } })
    fireEvent.click(screen.getByText(en.fetchModels))

    await waitFor(() => { expect(face.llm.discoverModels).toHaveBeenCalled() })
    // The namespace whose adapter answers, the route it serves, and the
    // endpoint and key the form currently shows.
    expect(face.llm.discoverModels).toHaveBeenCalledWith('llm-minimax', {
      provider: 'minimax-official',
      baseURL: 'https://api.minimax.cn/anthropic',
      apiKey: 'sk-typed',
    })
  })

  it('stores the picked models in the additional-model layer of the namespace root', async () => {
    const face = scriptedFace([{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204_800, inputModalities: ['text'] }])
    renderCard(face)

    fireEvent.click(screen.getByText(en.fetchModels))
    await screen.findByText(en.fetchTitle)
    // The layer only adds to the route's catalog, so a candidate starts
    // unchecked and the user picks the one to add.
    fireEvent.click(screen.getByRole('checkbox', { name: 'MiniMax-M2.7' }))
    fireEvent.click(screen.getByText(en.fetchAdopt))
    fireEvent.click(screen.getByText(en.apply))

    await waitFor(() => { expect(face.settings.mutate).toHaveBeenCalled() })
    expect(face.settings.mutate).toHaveBeenCalledWith('llm-minimax', [{
      op: 'set',
      path: ['additionalModels'],
      value: [{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204_800, input: ['text'] }],
    }], 3)
  })

  it('adopts nothing while the additional layer holds no model and none is picked', async () => {
    const face = scriptedFace([{ id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204_800, inputModalities: ['text'] }])
    renderCard(face)

    fireEvent.click(screen.getByText(en.fetchModels))
    await screen.findByText(en.fetchTitle)
    // An empty layer starts empty: the candidate is not picked until the user
    // picks it, so confirming the listing adds nothing on its own.
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'MiniMax-M2.7' }).checked).toBe(false)
    fireEvent.click(screen.getByText(en.fetchAdopt))
    fireEvent.click(screen.getByText(en.apply))

    // Confirming the listing adds nothing: the layer stays empty, so the write
    // carries no model at all.
    await waitFor(() => { expect(face.settings.mutate).toHaveBeenCalled() })
    const written = face.settings.mutate.mock.calls.flatMap(call => JSON.stringify(call[1]))
    expect(written.some(text => text.includes('MiniMax-M2.7'))).toBe(false)
  })

  it('reports a refused interrogation and keeps the rows editable', async () => {
    const face = scriptedFace()
    face.llm.discoverModels.mockResolvedValue({
      ok: false,
      error: new RemoteError('llm/model-discovery-rejected', 'the listing answered 401', { settingsNs: 'llm-minimax' }),
    })
    renderCard(face)

    fireEvent.click(screen.getByText(en.fetchModels))

    await screen.findByText(/the listing answered 401/)
    // The failure is a detour, not a dead end: the rows stay editable.
    expect(screen.getByRole('button', { name: en.addModel })).toBeTruthy()
  })

  it('holds the fetch action while a saved key removal is pending', () => {
    const face = scriptedFace()
    render(
      <ProviderEditor
        provider="minimax-official"
        displayName="MiniMax"
        namespace={minimaxNamespace()}
        settingsPath={[]}
        schema={settingsSchema}
        operations={operationsWith(face)}
        t={t}
        readOnly={false}
        onClose={vi.fn()}
        credential={{ configured: true, source: 'file', writable: true, masked: '••••••••' }}
      />,
    )

    // The key the interrogation would send is gone until the removal is
    // applied, so the action waits instead of asking with nothing.
    fireEvent.keyDown(screen.getByLabelText(en.keyInput), { key: 'Delete' })
    const fetchButton = screen.getByRole<HTMLButtonElement>('button', { name: en.fetchModels })
    expect(fetchButton.disabled).toBe(true)
    expect(fetchButton.title).toBe(en.keyRemovePending)
  })

  it('keeps the key-only card while the route declares no additional-model field', () => {
    const namespace = minimaxNamespace()
    renderCard(scriptedFace(), {
      ...namespace,
      schema: JSON.parse(JSON.stringify(Schema.object({
        apiKeyEnv: Schema.string().role('credential-ref').default('MINIMAX_API_KEY'),
      }).toJSON())) as JsonValue,
    })

    // Without the field the card offers no action the document could not store.
    expect(screen.queryByText(en.fetchModels)).toBeNull()
    expect(screen.getByLabelText(en.keyInput)).toBeTruthy()
  })
})
