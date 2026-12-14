// @vitest-environment jsdom
/**
 * The 4SAPI card's model list: the endpoint interrogation that fills it, the
 * write that stores it at the namespace root, and the refusal that leaves the
 * rows editable.
 *
 * The relay's list replaces the relay's own catalog, so an empty one leaves
 * the route asking the relay for the models its key can call — the opposite
 * of the additional-model layer, which only adds to what the route declares.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Schema from '@deepseek-ai/schemastery'
import { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { LlmDiscoveredModel, SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { ProviderEditor, relayOps } from '../src/client/ProviderEditor.tsx'
import { createModelsOperations } from '../src/client/operations.ts'
import type { ModelsOperations } from '../src/client/operations.ts'
import { en } from '../src/client/locales.ts'
import { settingsSchema } from './settings-schema.client.ts'

afterEach(cleanup)

const t = (key: keyof typeof en): string => en[key]

/** The relay's profile as the Host serializes it. */
const FoursapiConfig = Schema.object({
  apiKeyEnv: Schema.string().role('credential-ref').default('FOURSAPI_API_KEY'),
  baseURL: Schema.string().default('https://4sapi.com/v1'),
  claudeProtocol: Schema.union(['openai', 'anthropic']).default('openai'),
  models: Schema.array(Schema.object({
    id: Schema.string().required(),
    name: Schema.string(),
    vision: Schema.boolean(),
    contextWindow: Schema.number().step(1).min(1),
    maxTokens: Schema.number().step(1).min(1),
  })).default([]).volatile(),
})

/** The route's effective profile, with the user's own layer as given. */
function foursapiNamespace(user: Record<string, JsonValue> = {}): SettingsNamespaceView {
  const profile = {
    apiKeyEnv: 'FOURSAPI_API_KEY',
    baseURL: 'https://4sapi.com/v1',
    claudeProtocol: 'openai',
    models: [],
  }
  return {
    ns: 'llm-4sapi',
    schema: JSON.parse(JSON.stringify(FoursapiConfig.toJSON())) as JsonValue,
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
  const namespace = foursapiNamespace()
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
function renderCard(face: ScriptedFace, namespace = foursapiNamespace()): void {
  render(
    <ProviderEditor
      provider="4sapi-relay"
      displayName="4SAPI"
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

describe('the 4SAPI card', () => {
  it('offers the model list beside its key and relay host', () => {
    renderCard(scriptedFace())

    // The list replaces the relay's catalog, so an empty one follows the
    // provider's own listing.
    expect(screen.getByRole('region', { name: en.models })).toBeTruthy()
    expect(screen.getByText(en.fetchModels)).toBeTruthy()
    expect(screen.getByText(en.relayModelsInherited)).toBeTruthy()
    expect(screen.getByText(en.relayModelsEmpty)).toBeTruthy()
    // The relay host and the wire switches belong to the route, not to the
    // card, so the relay card shows a host select and no fold.
    expect(screen.getByLabelText(en.baseUrl)).toBeTruthy()
    expect(screen.queryByText(en.customized)).toBeNull()
  })

  it('shows the models the user already stored', () => {
    renderCard(scriptedFace(), foursapiNamespace({
      models: [{ id: 'gpt-5', name: 'GPT-5' }],
    }))

    expect(screen.getByLabelText<HTMLInputElement>(`${en.modelId} 1`).value).toBe('gpt-5')
    expect(screen.getByText(en.modelsCustomized)).toBeTruthy()
  })

  it('reads a stored image flag back as the input types it implies', () => {
    renderCard(scriptedFace(), foursapiNamespace({
      models: [{ id: 'gpt-5', vision: true }],
    }))

    fireEvent.click(screen.getByLabelText(`${en.modelAdvanced} 1`))
    const types = within(screen.getByRole('group', { name: `${en.modelInputTypes} 1` }))
    expect(types.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage }).checked).toBe(true)
  })

  it('keeps a stored text-only flag while the row is edited', async () => {
    const face = scriptedFace()
    renderCard(face, foursapiNamespace({
      models: [{ id: 'gpt-5', vision: false }],
    }))

    fireEvent.click(screen.getByLabelText(`${en.modelAdvanced} 1`))
    const types = within(screen.getByRole('group', { name: `${en.modelInputTypes} 1` }))
    expect(types.getByRole<HTMLInputElement>('checkbox', { name: en.modelInputImage }).checked).toBe(false)
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(`${en.modelName} 1`), { target: { value: 'GPT-5' } })
    fireEvent.click(screen.getByText(en.apply))

    // The route reads a `vision` flag, so a text-only row keeps the flag it
    // was stored with.
    await waitFor(() => { expect(face.settings.mutate).toHaveBeenCalled() })
    expect(face.settings.mutate).toHaveBeenCalledWith('llm-4sapi', [{
      op: 'set',
      path: ['models'],
      value: [{ id: 'gpt-5', name: 'GPT-5', vision: false }],
    }], 3)
  })

  it('asks the relay about the models the selected host serves', async () => {
    const face = scriptedFace()
    renderCard(face)

    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://4sapi.org/v1' } })
    fireEvent.change(screen.getByLabelText(en.keyInput), { target: { value: 'sk-typed' } })
    fireEvent.click(screen.getByText(en.fetchModels))

    await waitFor(() => { expect(face.llm.discoverModels).toHaveBeenCalled() })
    // The namespace whose adapter answers, the route the relay serves, and
    // the host and key the form currently shows.
    expect(face.llm.discoverModels).toHaveBeenCalledWith('llm-4sapi', {
      provider: '4sapi-relay',
      baseURL: 'https://4sapi.org/v1',
      apiKey: 'sk-typed',
    })
  })

  it('names each host\'s region so a deployment picks by where it runs', () => {
    const face = scriptedFace()
    const namespace = foursapiNamespace()
    renderCard(face, { ...namespace, value: {}, base: {} })

    const select = screen.getByLabelText<HTMLSelectElement>(en.baseUrl)
    const labels = [...select.options].map(option => option.textContent ?? '')
    // The URL the option stores stays the value; the region is what the person
    // choosing reads, so mainland and overseas hosts are told apart.
    expect([...select.options].map(option => option.value)).toEqual([
      'https://4sapi.com/v1',
      'https://4sapi.org/v1',
      'https://4stoken.com/v1',
      'https://4sapi.top/v1',
      'https://us.4sapi.com/v1',
      'https://4sapi.ai/v1',
      'https://4sapi.net/v1',
    ])
    expect(labels[0]).toBe('https://4sapi.com/v1 (default)')
    expect(labels[1]).toBe('https://4sapi.org/v1 (Mainland China)')
    expect(labels[2]).toBe('https://4stoken.com/v1 (Mainland China)')
    expect(labels[3]).toBe('https://4sapi.top/v1 (overseas)')
    expect(labels[4]).toBe('https://us.4sapi.com/v1 (North America)')
    expect(labels[5]).toBe('https://4sapi.ai/v1 (API only)')
  })

  it('keeps an undocumented stored host selectable without a region', () => {
    const face = scriptedFace()
    const namespace = foursapiNamespace()
    renderCard(face, {
      ...namespace,
      value: { baseURL: 'https://relay.internal.example/v1' },
      base: {},
    })

    const select = screen.getByLabelText<HTMLSelectElement>(en.baseUrl)
    const first = select.options.item(0)
    // A root this build does not document has no region to name, and stays
    // first so the card shows what the deployment actually configured.
    expect(first?.value).toBe('https://relay.internal.example/v1')
    expect(first?.textContent).toBe('https://relay.internal.example/v1')
    expect(select.value).toBe('https://relay.internal.example/v1')
  })

  it('asks the first documented host while the profile names none', async () => {
    const face = scriptedFace()
    const namespace = foursapiNamespace()
    renderCard(face, { ...namespace, value: {}, base: {} })

    // Nothing is configured yet, so the card offers the first documented host
    // and the interrogation asks that one.
    expect(screen.getByLabelText<HTMLSelectElement>(en.baseUrl).value).toBe('https://4sapi.com/v1')
    fireEvent.click(screen.getByText(en.fetchModels))

    await waitFor(() => { expect(face.llm.discoverModels).toHaveBeenCalled() })
    expect(face.llm.discoverModels).toHaveBeenCalledWith('llm-4sapi', {
      provider: '4sapi-relay',
      baseURL: 'https://4sapi.com/v1',
    })
  })

  it('holds the fetch action while a saved key removal is pending', () => {
    const face = scriptedFace()
    render(
      <ProviderEditor
        provider="4sapi-relay"
        displayName="4SAPI"
        namespace={foursapiNamespace()}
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

  it('stores the picked models in the models field of the namespace root', async () => {
    const face = scriptedFace([{ id: 'gpt-5', name: 'GPT-5', contextWindow: 400_000 }])
    renderCard(face)

    fireEvent.click(screen.getByText(en.fetchModels))
    await screen.findByText(en.fetchTitle)
    // The list replaces the relay's catalog, so a candidate starts checked and
    // confirming the listing records the whole catalog.
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'gpt-5' }).checked).toBe(true)
    fireEvent.click(screen.getByText(en.fetchAdopt))
    fireEvent.click(screen.getByText(en.apply))

    await waitFor(() => { expect(face.settings.mutate).toHaveBeenCalled() })
    expect(face.settings.mutate).toHaveBeenCalledWith('llm-4sapi', [{
      op: 'set',
      path: ['models'],
      value: [{ id: 'gpt-5', name: 'GPT-5', contextWindow: 400_000 }],
    }], 3)
  })

  it('writes the relay host and the model list together', async () => {
    const face = scriptedFace()
    renderCard(face)

    fireEvent.change(screen.getByLabelText(en.baseUrl), { target: { value: 'https://4stoken.com/v1' } })
    fireEvent.click(screen.getByRole('button', { name: en.addModel }))
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(`${en.modelId} 1`), { target: { value: 'gpt-5' } })
    fireEvent.click(screen.getByText(en.apply))

    await waitFor(() => { expect(face.settings.mutate).toHaveBeenCalled() })
    expect(face.settings.mutate).toHaveBeenCalledWith('llm-4sapi', [
      { op: 'set', path: ['baseURL'], value: 'https://4stoken.com/v1' },
      { op: 'set', path: ['models'], value: [{ id: 'gpt-5' }] },
    ], 3)
  })

  it('follows the provider catalog again once the last model is removed', async () => {
    const face = scriptedFace()
    renderCard(face, foursapiNamespace({
      models: [{ id: 'gpt-5', name: 'GPT-5' }],
    }))

    fireEvent.click(screen.getByLabelText(`${en.removeModel} 1`))

    // An empty list replaces nothing, so the relay serves its own catalog
    // again and the stored list leaves the profile.
    expect(screen.getByText(en.relayModelsInherited)).toBeTruthy()
    expect(screen.getByText(en.relayModelsEmpty)).toBeTruthy()
    fireEvent.click(screen.getByText(en.apply))
    await waitFor(() => { expect(face.settings.mutate).toHaveBeenCalled() })
    expect(face.settings.mutate).toHaveBeenCalledWith('llm-4sapi', [
      { op: 'unset', path: ['models'] },
    ], 3)
  })

  it('stores an image choice as the flag the route reads', async () => {
    const face = scriptedFace()
    renderCard(face)

    fireEvent.click(screen.getByRole('button', { name: en.addModel }))
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(`${en.modelId} 1`), { target: { value: 'gpt-5' } })
    fireEvent.click(screen.getByLabelText(`${en.modelAdvanced} 1`))
    const types = within(screen.getByRole('group', { name: `${en.modelInputTypes} 1` }))
    fireEvent.click(types.getByRole('checkbox', { name: en.modelInputImage }))
    fireEvent.click(screen.getByText(en.apply))

    await waitFor(() => { expect(face.settings.mutate).toHaveBeenCalled() })
    // The route reads a `vision` flag, not the editor's input types.
    expect(face.settings.mutate).toHaveBeenCalledWith('llm-4sapi', [{
      op: 'set',
      path: ['models'],
      value: [{ id: 'gpt-5', vision: true }],
    }], 3)
  })

  it('reports a refused interrogation and keeps the rows editable', async () => {
    const face = scriptedFace()
    face.llm.discoverModels.mockResolvedValue({
      ok: false,
      error: new RemoteError('llm/model-discovery-rejected', 'the listing answered 401', { settingsNs: 'llm-4sapi' }),
    })
    renderCard(face)

    fireEvent.click(screen.getByText(en.fetchModels))

    await screen.findByText(/the listing answered 401/)
    // The failure is a detour, not a dead end: the rows stay editable.
    expect(screen.getByRole('button', { name: en.addModel })).toBeTruthy()
  })

  it('keeps the host-and-key shape while the namespace declares no models field', () => {
    const namespace = foursapiNamespace()
    renderCard(scriptedFace(), {
      ...namespace,
      schema: JSON.parse(JSON.stringify(Schema.object({
        apiKeyEnv: Schema.string().role('credential-ref').default('FOURSAPI_API_KEY'),
        baseURL: Schema.string().default('https://4sapi.com/v1'),
      }).toJSON())) as JsonValue,
    })

    // Without the field the card offers no action the document could not store.
    expect(screen.queryByText(en.fetchModels)).toBeNull()
    expect(screen.getByLabelText(en.keyInput)).toBeTruthy()
    expect(screen.getByLabelText(en.baseUrl)).toBeTruthy()
  })

  it('names each changed field of the relay profile', () => {
    expect(relayOps({}, {})).toEqual([])
    expect(relayOps(null, { models: [{ id: 'gpt-5' }] })).toEqual([
      { op: 'set', path: ['models'], value: [{ id: 'gpt-5' }] },
    ])
    expect(relayOps({}, { baseURL: 'https://4sapi.net/v1' })).toEqual([
      { op: 'set', path: ['baseURL'], value: 'https://4sapi.net/v1' },
    ])
    expect(relayOps({ models: [{ id: 'gpt-5' }] }, { models: [{ id: 'gpt-5' }] })).toEqual([])
    expect(relayOps({}, { models: [{ id: 'gpt-5' }] })).toEqual([
      { op: 'set', path: ['models'], value: [{ id: 'gpt-5' }] },
    ])
    expect(relayOps({ models: [{ id: 'gpt-5' }] }, {})).toEqual([
      { op: 'unset', path: ['models'] },
    ])
  })
})
