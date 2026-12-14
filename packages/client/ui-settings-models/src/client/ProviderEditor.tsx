/**
 * One provider's editor card, hand-written per adapter family: the primary
 * field is a single write-only **API key** input (the page never asks for an
 * environment-variable name — a typed key stores through `credentials/set`
 * under the profile's reference, deriving `<ROUTE>_API_KEY` when the profile
 * has none. The pi-ai profile records that derivation as `apiKeyEnv` only when
 * a key is entered; a blank key materializes a reference-free profile for
 * provider-native authentication);
 * the collapsed 自定义设置 area carries the per-family extras (`baseURL` and
 * `retryPolicy` for both families, DeepSeek's id/name/context-window model
 * catalog, and the display name and wire protocol of a pi-ai route the
 * adapter does not ship — the two fields the create card asked that route
 * for, editable here for the same reason).
 * Reasoning effort is deliberately absent: it is a per-MODEL capability, and
 * the models under one provider disagree about it, so a provider-scoped
 * control can only be set to a value some of them reject. The composer's
 * model picker offers each model its own levels; `cordis.patch.yml` keeps the
 * profile field for a deployment that knows its route. Everything else stays
 * owned by `cordis.patch.yml`. Profile edits land as minimal `settings.mutate`
 * path ops against the stored section — the card names only the fields it can
 * see instead of rebuilding the whole subtree from a partial descriptor.
 *
 * A first-party route whose profile carries an additional model layer (MiniMax)
 * is the one family whose model list sits beside its key rather than in the
 * collapsed area: the models the endpoint currently serves are read from it and
 * stored under that profile's `additionalModels` field, which the route serves
 * beside the models it declares. The route's own models are the adapter's to
 * declare, so the card writes only the user's layer.
 *
 * The 4SAPI relay carries a model list too, and a different one: its `models`
 * field replaces the whole catalog, so an empty list leaves the route asking
 * the relay for the models its key can call. Its card writes the relay host
 * and that list together, and an interrogation asks the host the card's own
 * select shows.
 */

import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { CredentialInfo, LlmNativeAuth, SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import {
  DeepSeekModelsEditor, modelDrafts, validateDeepSeekModels,
} from './DeepSeekModelsEditor.tsx'
import type { DeepSeekModelsValidationFailure } from './DeepSeekModelsEditor.tsx'
import { apiKeyFailure } from './apiKey.ts'
import { EditorFooter } from './EditorFooter.tsx'
import { ModelCompat } from './ModelCompat.tsx'
import { ModelListEditor } from './ModelListEditor.tsx'
import { validateReasoningEfforts } from './ModelReasoningEfforts.tsx'
import type { ReasoningEffortsFailure } from './ModelReasoningEfforts.tsx'
import { deriveKeyRef, protocolChoices, reasoningLevelChoices } from './store.ts'
import { protocolLabel } from './protocol-label.ts'
import { protocolNeedsKey, protocolReasoningLevels } from './protocol-rules.ts'
import { relayDrafts, relayRows } from './relay-models.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import type { en } from './locales.ts'
import { ApiKeyInput } from './ApiKeyInput.tsx'
import { RetryPolicyEditor, retryPolicyDefaults, retryPolicyFailure } from './RetryPolicyEditor.tsx'
import styles from './ModelsSection.module.css'

/**
 * OpenAI-compatible roots the 4SAPI card offers, each with the region 4SAPI
 * documents for it. Keep the URLs aligned with `FOURSAPI_BASE_URLS` in
 * `@deepseek-ai/dsh-llm-4sapi`; the region is what the picker shows beside
 * each host so a deployment can pick by where it runs.
 */
const FOURSAPI_HOSTS = [
  { url: 'https://4sapi.com/v1', region: 'relayHostDefault' },
  { url: 'https://4sapi.org/v1', region: 'relayHostMainland' },
  { url: 'https://4stoken.com/v1', region: 'relayHostMainland' },
  { url: 'https://4sapi.top/v1', region: 'relayHostOverseas' },
  { url: 'https://us.4sapi.com/v1', region: 'relayHostNorthAmerica' },
  { url: 'https://4sapi.ai/v1', region: 'relayHostApiOnly' },
  { url: 'https://4sapi.net/v1', region: 'relayHostNorthAmerica' },
] as const satisfies readonly { readonly url: string; readonly region: keyof typeof en }[]

/** The relay root a deployment gets when it names none. */
const FOURSAPI_DEFAULT_HOST: string = FOURSAPI_HOSTS[0].url

/**
 * One picker choice: a documented root with its region, or a root this build
 * does not document, which has no region to name.
 */
interface RelayChoice {
  /** Endpoint root the option stores. */
  readonly url: string
  /** Region label this root is documented for, or null when undocumented. */
  readonly region: keyof typeof en | null
}

/**
 * Route the 4SAPI relay answers under. The relay's model discovery serves
 * this route alone and refuses any other name, so the card asks for it by
 * name instead of by whatever the directory row carries. Keep this aligned
 * with `FOURSAPI_PROVIDER` in `@deepseek-ai/dsh-llm-4sapi`.
 */
const FOURSAPI_ROUTE = '4sapi-relay'

/** Per-adapter-family curated field sets (unknown namespaces get the hint alone). */
type EditorLayout = 'deepseek' | 'pi-ai' | 'minimax' | 'xai' | 'relay' | 'unknown'

/** The families whose card renders curated fields beside the credential. */
type EditorFamily = 'deepseek' | 'pi-ai' | 'minimax' | 'relay'



/** Props of {@link ProviderEditor}. */
export interface ProviderEditorProps {
  /** Provider route id. */
  provider: string
  /** Display name for the card title. */
  displayName: string
  /** Hide the title row (the add card renders its own provider select). */
  hideTitle?: boolean
  /**
   * Whether the adapter reports this route as hand-declared — absent from its
   * installed catalog. Such a route carries its own wire protocol, chosen when
   * it was created and editable here for the same reason; a catalog route's
   * models each carry theirs, so a route-level protocol there could only
   * override every one of them and the card does not offer it.
   */
  declared?: boolean
  /** The owning namespace view (schema, layers, secrets). */
  namespace: SettingsNamespaceView
  /** Settings-owned synchronous schema and immutable path operations. */
  schema: SettingsSchemaOperations
  /** Path from the section root to this provider's profile. */
  settingsPath: readonly string[]
  /** The Host operations this card writes and interrogates through. */
  operations: ModelsOperations
  /** Endpoint the route uses when its profile sets no `baseURL`; absent when the adapter reports none. */
  defaultBaseURL?: string
  /** Environment variables used by the provider to construct its endpoint. */
  baseURLEnv?: readonly string[]
  /** Authentication the route performs when its profile names no credential reference; absent when the adapter reports none. */
  nativeAuth?: LlmNativeAuth
  /** Redacted state of the profile's named credential reference, from the page snapshot. */
  credential?: CredentialInfo
  /** Redacted checks for the profile's named reference or the provider's native variables. */
  credentialChecks?: Readonly<Record<string, CredentialInfo>>
  /** Section copy. */
  t: (key: keyof typeof en) => string
  /** Disable writes (read-only settings provider). */
  readOnly: boolean
  /** Render only the credential field and actions, without provider settings. */
  credentialOnly?: boolean
  /** Require a newly entered credential before this editor can submit. */
  credentialRequired?: boolean
  /** Give the credential field initial focus when this editor mounts. */
  autoFocusCredential?: boolean
  /** Override the dismiss action copy. */
  cancelLabelKey?: keyof typeof en
  /** Override the idle commit action copy. */
  submitLabelKey?: keyof typeof en
  /** Override the in-flight commit action copy. */
  submitBusyLabelKey?: keyof typeof en
  /** Close the editor; `changed` reports whether an Apply committed. */
  onClose: (changed: boolean) => void
  /** Called on a credential form submission before the save starts. */
  onSubmitCredential?: () => void
  /**
   * Called once per change with whether the apply or the model list's
   * endpoint interrogation is in flight, so the owner can hold its surface
   * still.
   */
  onBusyChange?: (busy: boolean) => void
}

/** A user-section subtree as a plain draft object (absent → empty). */
function draftAt(
  schema: SettingsSchemaOperations,
  namespace: SettingsNamespaceView,
  path: readonly string[],
): Record<string, unknown> {
  const subtree = schema.getPath(namespace.user, path)
  if (typeof subtree !== 'object' || subtree === null || Array.isArray(subtree)) return {}
  return structuredClone(subtree) as Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The minimal path ops carrying `after` over `before`, both as the card sees
 * them. Only keys the card observed are named; fields absent from both sides
 * produce no op, which is why edits are path-addressed rather than a rebuilt
 * section. Objects are diffed field by field, so an omitted field keeps the
 * value an unset restores from the inherited layer instead of a whole-object
 * set discarding it.
 * @param base - path of the edited subtree inside the user section.
 * @param before - the subtree as loaded, or undefined when it is new.
 * @param after - the subtree as edited.
 * @returns ordered set/unset ops; empty when nothing changed.
 */
export function pathOps(
  base: readonly string[],
  before: unknown,
  after: Record<string, unknown>,
): SettingsPathOpView[] {
  const previous = isRecord(before) ? before : {}
  const ops: SettingsPathOpView[] = []
  for (const [key, value] of Object.entries(after)) {
    const prior = previous[key]
    if (JSON.stringify(prior) === JSON.stringify(value)) continue
    if (isRecord(value) && (prior === undefined || isRecord(prior))) ops.push(...pathOps([...base, key], prior, value))
    else ops.push({ op: 'set', path: [...base, key], value: value as JsonValue })
  }
  for (const key of Object.keys(previous)) {
    if (!(key in after)) ops.push({ op: 'unset', path: [...base, key] })
  }
  return ops
}

/**
 * The base-URL write for the 4SAPI card.
 *
 * The card shows a host list and stores only a changed selection. An unchanged
 * select produces no operation, so opening the card and saving a key leaves
 * the composed root in place.
 * @param before - the user-layer subtree as loaded.
 * @param after - the subtree as edited.
 * @returns one set operation, or none.
 */
export function relayBaseOps(before: unknown, after: Record<string, unknown>): SettingsPathOpView[] {
  const previous = typeof before === 'object' && before !== null && !Array.isArray(before)
    ? before as Record<string, unknown>
    : {}
  const prior = typeof previous['baseURL'] === 'string' ? previous['baseURL'] : undefined
  const next = typeof after['baseURL'] === 'string' && after['baseURL'].length > 0 ? after['baseURL'] : undefined
  if (next === undefined || next === prior) return []
  return [{ op: 'set', path: ['baseURL'], value: next }]
}

/**
 * The writes for the 4SAPI card: its relay host and its model catalog.
 *
 * The card owns two fields of the namespace root, and each travels only when
 * it changed. The catalog replaces what the relay publishes, so clearing it
 * unsets the field and the route goes back to asking the relay for the
 * models its key can call.
 * @param before - the user-layer subtree as loaded.
 * @param after - the subtree as edited.
 * @returns ordered set/unset ops; empty when nothing changed.
 */
export function relayOps(before: unknown, after: Record<string, unknown>): SettingsPathOpView[] {
  const ops = relayBaseOps(before, after)
  const previous = isRecord(before) ? before : {}
  const prior = previous['models']
  const next = after['models']
  if (JSON.stringify(prior) === JSON.stringify(next)) return ops
  if (next === undefined) return [...ops, { op: 'unset', path: ['models'] }]
  return [...ops, { op: 'set', path: ['models'], value: next as JsonValue }]
}

/** The editor layout the owning namespace selects. */
function layoutOf(ns: string): EditorLayout {
  if (ns === 'llm-deepseek') return 'deepseek'
  if (ns === 'llm-pi-ai') return 'pi-ai'
  // MiniMax is a code-registered route whose profile carries an additional
  // model layer: the card writes the models the user picks beside the ones
  // the route declares.
  if (ns === 'llm-minimax') return 'minimax'
  // xAI is a code-registered route too, but its profile carries no model
  // layer: the user only supplies the key.
  if (ns === 'llm-xai') return 'xai'
  // 4SAPI is code-registered like those routes, and the card also writes the
  // relay host because the same key is valid on more than one domain.
  if (ns === 'llm-4sapi') return 'relay'
  return 'unknown'
}

/** The credential reference this profile resolves keys through. */
function refFor(
  schema: SettingsSchemaOperations,
  namespace: SettingsNamespaceView,
  path: readonly string[],
  provider: string,
): string {
  const profile = schema.getPath(namespace.value, path)
  const named = typeof profile === 'object' && profile !== null
    ? (profile as { apiKeyEnv?: unknown }).apiKeyEnv
    : undefined
  return typeof named === 'string' && named.length > 0 ? named : deriveKeyRef(provider)
}

/**
 * Render one provider's editing card.
 * @param props - the addressed profile plus wire faces and copy.
 * @returns the editor card.
 */
export function ProviderEditor(props: ProviderEditorProps): ReactNode {
  const { namespace, schema, settingsPath, operations, t } = props
  const [draft, setDraft] = useState<Record<string, unknown>>(() => {
    const loaded = draftAt(schema, namespace, settingsPath)
    const policy = loaded['retryPolicy']
    // A stored retry policy without a mode edits under the mode it inherits;
    // the draft names it so a saved policy always carries one.
    if (!isRecord(policy) || policy['mode'] !== undefined) return loaded
    const path = [...settingsPath, 'retryPolicy']
    const node = schema.nodeAtPath(schema.rehydrate(namespace.schema), path)
    /* v8 ignore next -- a stored retryPolicy implies the schema declares one */
    if (node === undefined) return loaded
    const { mode } = retryPolicyDefaults(schema, node, schema.getPath(namespace.base, path))
    return { ...loaded, retryPolicy: { ...policy, mode } }
  })
  // Undefined is untouched; strings hold new input and a reference stages removal.
  const [keyDraft, setKeyDraft] = useState<string | { readonly ref: string; readonly removed?: true }>()
  const keyText = typeof keyDraft === 'string' ? keyDraft : ''
  const keyRemoval = typeof keyDraft === 'object' ? keyDraft : undefined
  const [busy, setBusy] = useState(false)
  const [listBusy, setListBusy] = useState(false)
  const { onBusyChange } = props
  useEffect(() => { onBusyChange?.(busy || listBusy) }, [busy, listBusy, onBusyChange])
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const [customizedOpen, setCustomizedOpen] = useState(false)
  // A settings success advances both retry baselines immediately. Keeping the
  // derived fields in the draft prevents a pushed namespace refresh from
  // turning them into deletions when the following credential write is retried.
  const [committedOriginal, setCommittedOriginal] = useState<unknown>(
    () => schema.getPath(namespace.user, settingsPath),
  )
  const [expectedRevision, setExpectedRevision] = useState(() => namespace.revision)
  const root = useMemo(() => schema.rehydrate(namespace.schema), [namespace.schema, schema])
  const node = useMemo(() => schema.nodeAtPath(root, settingsPath), [root, schema, settingsPath])
  const fallback = schema.getPath(namespace.value, settingsPath)
  const disabled = props.readOnly || busy
  const layout = layoutOf(namespace.ns)
  // A code-registered family owns every profile field, so its card is the key
  // input alone: no editable identity, endpoint, or model list to write back.
  // MiniMax is the exception that also writes the models the user adds.
  // 4SAPI is the exception that writes its relay host and its model catalog.
  const credentialOnly = props.credentialOnly === true || layout === 'xai'
  // Where one family's model list lives in its profile: the two catalog
  // families replace the whole array, while MiniMax adds to the models its
  // route declares.
  const modelsField: 'additionalModels' | 'models' = layout === 'minimax' ? 'additionalModels' : 'models'
  // The additional-model layer is a settings field the Host declares. Without
  // that node the card keeps its key-only shape rather than offering an action
  // the settings document could not store.
  const additionalNode = useMemo(
    () => layout === 'minimax' ? schema.nodeAtPath(root, [...settingsPath, 'additionalModels']) : undefined,
    [layout, root, schema, settingsPath],
  )
  // The relay's catalog is a settings field too, and the same rule applies: a
  // namespace that declares no `models` field keeps the card's host-and-key
  // shape rather than offering a list the document could not store.
  const relayModelsNode = useMemo(
    () => layout === 'relay' ? schema.nodeAtPath(root, [...settingsPath, 'models']) : undefined,
    [layout, root, schema, settingsPath],
  )
  const keyRef = refFor(schema, namespace, settingsPath, props.provider)
  // The same schema read the create card makes, so the choices offered here
  // and there cannot drift apart: both come from the adapter's own `Config`.
  // Only the pi-ai layout has a per-route protocol for the read to find, and
  // it rehydrates the whole section schema, so the other layouts skip it.
  const protocols = useMemo(
    () => layout === 'pi-ai' ? protocolChoices(namespace, schema) : [],
    [layout, namespace, schema],
  )

  const stringAt = (source: unknown, key: string): string | undefined => {
    const value = schema.getPath(source, [key])
    return typeof value === 'string' && value.trim().length > 0 ? value : undefined
  }
  const setField = (key: string, next: string | undefined): void => {
    // A value of nothing but whitespace is cleared, not stored: `stringAt`
    // already reports it as absent, so the field would otherwise render empty
    // while the draft still carried the spaces into `cordis.patch.yml`, where
    // both adapters would accept that non-empty string as a real value.
    const value = next === undefined || next.trim().length === 0 ? undefined : next
    setDraft(current => value === undefined
      ? schema.deletePath(current, [key])
      : schema.setPath(current, [key], value))
  }
  const clearsDerivedRef = keyRemoval !== undefined && layout === 'pi-ai'
    && props.nativeAuth !== undefined && stringAt(draft, 'apiKeyEnv') === deriveKeyRef(props.provider)

  // The model list is validated by the same per-row checker for both families,
  // so a bad row is named by its position rather than by a blanket message.
  // Only a hand-declared pi-ai route's rows edit reasoning levels — the one
  // model list with no installed catalog behind it — so only there are the
  // levels read and the declarations checked.
  const schemaReasoningLevels = useMemo(
    () => layout === 'pi-ai' && props.declared === true ? reasoningLevelChoices(namespace, schema) : [],
    [layout, props.declared, namespace, schema],
  )
  // What the form currently shows, which is what an interrogation must ask and
  // what decides the protocol's own constraints: an edited-but-unsaved protocol.
  const probeApi = stringAt(draft, 'api') ?? stringAt(fallback, 'api')
  const reasoning = protocolReasoningLevels(probeApi, schemaReasoningLevels)
  const editsReasoning = reasoning.levels.length > 0
  const validateModels = (value: unknown): DeepSeekModelsValidationFailure | ReasoningEffortsFailure | undefined =>
    validateDeepSeekModels(value)
    ?? (editsReasoning ? validateReasoningEfforts(value, reasoning.levelsOnly ? reasoning.levels : undefined) : undefined)
  // Inherited models are checked too where the protocol narrows their levels:
  // switching an inherited route's protocol must not write a route its own models break.
  const modelFailure = validateModels(schema.getPath(draft, [modelsField])
    ?? (reasoning.levelsOnly ? schema.getPath(fallback, [modelsField]) : undefined))
  const retryNode = useMemo(
    () => layout === 'unknown' ? undefined : schema.nodeAtPath(root, [...settingsPath, 'retryPolicy']),
    [layout, root, schema, settingsPath],
  )
  const retryDefaults = retryNode === undefined
    ? undefined
    : retryPolicyDefaults(schema, retryNode, schema.getPath(namespace.base, [...settingsPath, 'retryPolicy']))
  const retryFailure = retryNode === undefined || retryDefaults === undefined || props.credentialOnly === true
    ? undefined
    : retryPolicyFailure(schema, retryNode, schema.getPath(draft, ['retryPolicy']), retryDefaults, t)
  const keyFailure = apiKeyFailure(keyText)
  // What a probe or a write must carry: the typed key with paste whitespace
  // removed. A blank field yields an empty string, which both call sites read
  // as "no key supplied" rather than as a key — that is how a card whose
  // provider already has a stored key is edited without re-entering it.
  const keyValue = keyText.trim()
  // A route whose protocol cannot authenticate without a key needs a key reference or a typed key.
  const protocolNeedsKeyHere = layout === 'pi-ai' && protocolNeedsKey(probeApi)
    && stringAt(draft, 'apiKeyEnv') === undefined && stringAt(fallback, 'apiKeyEnv') === undefined
  const protocolKeyMissing = protocolNeedsKeyHere && keyValue.length === 0
  const credentialRequiredFailure = (props.credentialRequired === true
    && keyText.length > 0 && keyValue.length === 0) || protocolKeyMissing
    ? 'keyRequired' as const
    : undefined
  const shownKeyFailure = credentialRequiredFailure ?? keyFailure
  // An edited-but-unsaved endpoint, and a key typed but not yet stored.
  const probeBaseURL = stringAt(draft, 'baseURL') ?? stringAt(fallback, 'baseURL')
  // The relay card interrogates the host its own select shows, so the question
  // reaches the relay the user picked rather than the one the deployment
  // happened to configure.
  const relayHost = probeBaseURL ?? FOURSAPI_DEFAULT_HOST
  const probeHost = layout === 'relay' ? relayHost : probeBaseURL
  const probe = {
    settingsNs: namespace.ns,
    // Naming the route lets an adapter that already describes it answer from
    // its own registry — better metadata, no network call, no endpoint needed.
    // The relay's discovery serves its own route alone, so that route is named
    // here rather than the id the directory row happens to carry.
    provider: layout === 'relay' ? FOURSAPI_ROUTE : props.provider,
    ...probeHost === undefined ? {} : { baseURL: probeHost },
    ...probeApi === undefined ? {} : { api: probeApi },
    ...keyValue.length === 0 ? {} : { apiKey: keyValue },
  }
  /**
   * The write for this card, or a failure message. Every edit travels as
   * path ops against the STORED section: the draft comes from the redacted
   * descriptor, so a wholesale replace rebuilt from it could delete fields
   * outside the card. Ops name only the fields this card can see.
   */
  const applyOnce = async (): Promise<string | undefined> => {
    const ns = namespace.ns
    // Removing a catalog route's conventional reference restores native auth.
    // Other aliases and custom routes keep their named environment fallback.
    const profileDraft = clearsDerivedRef ? schema.deletePath(draft, ['apiKeyEnv']) : draft
    // A pi-ai profile names the conventional reference only when this page is
    // about to store a key. Otherwise the provider keeps its native auth path.
    const next = layout === 'pi-ai' && stringAt(profileDraft, 'apiKeyEnv') === undefined
      && stringAt(schema.getPath(namespace.base, settingsPath), 'apiKeyEnv') === undefined && keyValue.length > 0
      ? schema.setPath(profileDraft, ['apiKeyEnv'], keyRef)
      : profileDraft
    if (!credentialOnly) {
      // The same checker gates the submit button, so a card cannot reach this
      // with a bad row; it stays because the schema check below would refuse
      // the write with a message naming a path instead of the row, and because
      // nothing but this function decides what is written.
      const failure = validateModels(schema.getPath(next, [modelsField]))
      /* v8 ignore next 3 -- unreachable from the card: the same failure disables submit */
      if (failure !== undefined) {
        return `${t('model')} ${String(failure.index + 1)}: ${t(failure.key)}`
      }
    }
    /* v8 ignore next -- apply is only reachable from the rendered card, which required a resolved node */
    if (!credentialOnly && node !== undefined && settingsPath.length === 0) {
      const sectionError = schema.validate(node, next)
      if (sectionError !== undefined) return sectionError
    }
    const materializesNativeProfile = layout === 'pi-ai'
      && fallback === undefined
      && committedOriginal === undefined
      && Object.keys(next).length === 0
    const ops: SettingsPathOpView[] = layout === 'relay'
      ? relayOps(committedOriginal, next)
      : credentialOnly
        ? []
        : materializesNativeProfile
          ? [{ op: 'set', path: [...settingsPath], value: {} }]
          : pathOps(settingsPath, committedOriginal, next)
    if (keyRemoval !== undefined && keyRemoval.removed !== true) {
      const removed = await operations.removeCredential(keyRemoval.ref)
      if (removed !== undefined) return removed
      // A later settings failure cannot restore a secret that was deleted.
      setKeyDraft({ ...keyRemoval, removed: true })
    }
    if (ops.length > 0) {
      const written = await operations.writeSettings(ns, ops, expectedRevision)
      if (written.kind !== 'written') return written.kind === 'conflict' ? t('conflict') : written.message
      setCommittedOriginal(schema.getPath(written.view.user, settingsPath))
      setExpectedRevision(written.view.revision)
      setDraft(next)
    }
    if (keyValue.length > 0) {
      const stored = await operations.storeCredential(keyRef, keyValue)
      if (stored !== undefined) return stored
    }
    setKeyDraft('')
    return undefined
  }

  const apply = async (): Promise<void> => {
    setBusy(true)
    setFailure(undefined)
    try {
      const failure = await applyOnce()
      if (failure !== undefined) {
        setFailure(failure)
        return
      }
      props.onClose(true)
    } finally {
      setBusy(false)
    }
  }

  if (node === undefined) {
    // A directory entry addressing a position its schema cannot resolve is a
    // host-side inconsistency; showing it beats a blank card.
    return <p className={styles['error']}>{props.provider}: {props.t('settingsPathUnresolvable')}</p>
  }

  /**
   * The catalog beneath the user layer: what the composition entry pinned, or
   * else the schema default that `resolve` would supply. The effective value
   * cannot answer this — it still carries the stored override until the unset
   * is applied, so reading it would echo that override straight back the
   * moment reset drops it, leaving the rows unchanged until a reload.
   */
  const inheritedModels = (): unknown => {
    const pinned = schema.getPath(namespace.base, [...settingsPath, 'models'])
    return pinned ?? schema.nodeAtPath(root, [...settingsPath, 'models'])?.meta.default
  }

  /**
   * The host list for the 4SAPI card. A root the composition already stored
   * that is not one of the documented hosts stays selectable.
   *
   * Each option names the region 4SAPI documents for that host, so a
   * deployment picks by where it runs instead of guessing from the domain.
   */
  const relayBaseSelect = (): ReactNode => {
    const selected = relayHost
    const documented = FOURSAPI_HOSTS.some(host => host.url === selected)
    const choices: readonly RelayChoice[] = documented
      ? FOURSAPI_HOSTS
      : [{ url: selected, region: null }, ...FOURSAPI_HOSTS]
    const labelOf = (choice: RelayChoice): string => {
      // A root this build does not document has no region to name.
      if (choice.region === null) return choice.url
      return t('relayHostLabel')
        .replace('{url}', () => choice.url)
        .replace('{region}', () => t(choice.region as keyof typeof en))
    }
    return (
      <div className={styles['field']}>
        <span className={styles['fieldLabel']}>{t('baseUrl')}</span>
        <select
          className={`${styles['input']} ${styles['selectInput']}`}
          value={selected}
          aria-label={t('baseUrl')}
          disabled={disabled}
          onChange={(event) => { setField('baseURL', event.target.value) }}
        >
          {choices.map(choice => (
            <option key={choice.url} value={choice.url}>{labelOf(choice)}</option>
          ))}
        </select>
      </div>
    )
  }

  /**
   * The curated fields of one known adapter family. The family arrives
   * narrowed so the per-family branches below are total: an unknown namespace
   * renders the hint instead and never reaches this body.
   */
  const curatedFields = (family: EditorFamily): ReactNode => {
    // What a hand-declared route names for itself and nothing else can supply.
    // A whole-section `llm-deepseek` profile is a composition fact with no
    // per-route identity for its schema to carry, hence the family test.
    const ownsIdentity = family === 'pi-ai' && props.declared === true
    const customModels = schema.getPath(draft, [modelsField])
    // The additional-model layer owns nothing until the user adds a model, so
    // an empty one is not a customized catalog. The relay's list replaces the
    // relay's own catalog, so an empty one is not a customization either: the
    // route goes back to asking the relay for the models its key can call.
    const modelsOverridden = family === 'minimax' || family === 'relay'
      ? Array.isArray(customModels) && customModels.length > 0
      : schema.hasPath(draft, [modelsField])
    // The additional-model layer holds only what the user added, so it has no
    // inherited rows to fall back to.
    const stored = modelDrafts(family === 'minimax'
      ? customModels
      : modelsOverridden ? customModels : inheritedModels())
    // The relay's rows carry a `vision` flag where the shared editor holds
    // input types, so its stored rows are read through the relay's own
    // translation before the editor shows them.
    const models = family === 'relay' ? relayDrafts(stored) : stored
    const defaultContextWindow = schema.getPath(fallback, ['defaultContextWindow'])
    const defaultMaxTokens = schema.getPath(fallback, ['maxTokens'])
    const defaultInput = schema.getPath(fallback, ['defaultInput'])
    const baseURL = stringAt(fallback, 'baseURL') ?? props.defaultBaseURL
    const endpointEnv = props.baseURLEnv ?? []
    const endpointHint = family === 'deepseek' ? t('deepSeekEndpointHint')
      : baseURL === undefined && endpointEnv.length > 0 ? t('baseUrlEnvironment').replace('{env}', () => endpointEnv.join(', ')) : undefined
    // A named reference is the only credential the adapter reads for this
    // route. Without one, a catalog route authenticates the way the directory
    // reports, and a declared route sends no key at all.
    const namedRef = clearsDerivedRef
      ? stringAt(schema.getPath(namespace.base, settingsPath), 'apiKeyEnv')
      : stringAt(fallback, 'apiKeyEnv')
    const nativeAuth = namedRef === undefined ? props.nativeAuth : undefined
    // Display method-neutral references without changing the adapter's lookup.
    const authRefs = namedRef === undefined
      ? (nativeAuth?.env ?? []).filter(ref => !endpointEnv.includes(ref)) : [namedRef]
    const visibleRefs = authRefs.filter(ref => !ref.toLowerCase().includes('oauth'))
    const keyHint = visibleRefs[0]
    const checkedRefs = authRefs.map(ref => [
      ref, props.credentialChecks?.[ref] ?? (ref === namedRef ? props.credential : undefined),
    ] as const)
    const detected = checkedRefs.find(([, info]) => info?.configured === true)
    const detectedRef = detected?.[0]
    const detectedVisibleRef = detectedRef === undefined || !visibleRefs.includes(detectedRef) ? undefined : detectedRef
    const missingRefs = checkedRefs.length > 0 && checkedRefs.every(([, info]) => info?.configured === false)
    const savedCredential = detected?.[1]?.source === 'file' && detectedVisibleRef !== undefined
    const credentialHint = props.credentialRequired === true
      ? undefined
      : keyText.length > 0 ? savedCredential ? t('keyReplacePending') : undefined
        : keyRemoval !== undefined ? keyRemoval.removed === true ? t('keyRemoveApplied')
          : keyHint === undefined ? t('keyRemovePending')
            : t('keyRemovePendingEnvironment').replace('{hint}', () => keyHint)
          : keyHint === undefined ? undefined
            : savedCredential
              ? t('keySaved')
              : t(detectedRef === undefined ? missingRefs ? 'keyFallbackMissing' : 'keyFallbackUnchecked'
                : detectedVisibleRef === undefined ? 'keyFallbackDetectedHidden' : 'keyFallbackDetected')
                .replace('{hint}', () => detectedVisibleRef ?? keyHint)
    const keyHelp = visibleRefs.length === 0
      ? undefined
      : t('keyHelp').replace('{env}', () => visibleRefs.join(' / '))
    const authHelp = keyHelp === undefined ? null : (
      <Tooltip label={keyHelp} side="right" delayMs={0} focusDelayMs={0} portal openOnClick>
        <button type="button" className={styles['helpButton']} aria-label={t('authHelp')}>?</button>
      </Tooltip>
    )
    // A provider with no native key authentication has no key for this field to store.
    const keylessNativeAuth = nativeAuth?.env.length === 0 && nativeAuth.oauth
    const keyPlaceholder = keyHint === undefined || props.credentialRequired === true
      ? t('keyPlaceholder')
      : t('keyPlaceholderFallback').replace('{hint}', () => keyHint)
    /** What both family editors take: the rows, whose layer owns them, and the two writes. */
    const catalogProps = {
      models,
      overridden: modelsOverridden,
      t,
      disabled,
      onChange: (next: Record<string, unknown>[]) => {
        // The relay's rows are stored in the route's own vocabulary, so its
        // drafts are translated on the way into the draft. An empty list is
        // the relay's own catalog again, so it leaves the profile.
        if (family === 'relay') {
          const rows = relayRows(next)
          setDraft(current => rows.length === 0
            ? schema.deletePath(current, [modelsField])
            : schema.setPath(current, [modelsField], rows))
          return
        }
        setDraft(current => schema.setPath(current, [modelsField], next))
      },
      onReset: () => { setDraft(current => schema.deletePath(current, [modelsField])) },
    }
    return (
      <>
        {keylessNativeAuth
          ? null
          : <div className={styles['field']}>
            <span className={styles['fieldLabel']}>
              {t('keyInput')}
              {authHelp}
            </span>
            <ApiKeyInput
              t={t}
              value={keyText}
              {...keyDraft === undefined && savedCredential ? {
                saved: {
                  masked: detected[1].masked ?? '',
                  ...detected[1].writable
                    ? { clear: () => { setKeyDraft({ ref: detected[0] }); setFailure(undefined) } } : {},
                },
              } : {}}
              placeholder={keyPlaceholder}
              aria-label={t('keyInput')}
              aria-invalid={shownKeyFailure !== undefined && !protocolKeyMissing}
              aria-describedby={credentialHint === undefined ? undefined : `${props.provider}-credential-hint`}
              required={props.credentialRequired === true || protocolNeedsKeyHere}
              autoFocus={props.autoFocusCredential === true}
              disabled={disabled || keyRemoval?.removed === true}
              onChange={(event) => {
                setKeyDraft(event.target.value === '' && savedCredential
                  ? detected[1].writable ? { ref: detected[0] } : undefined
                  : event.target.value)
                setFailure(undefined)
              }}
            />
            {credentialHint === undefined ? null : <p id={`${props.provider}-credential-hint`} className={styles[keyRemoval !== undefined || missingRefs ? 'notice' : keyText.length > 0 || detectedRef === undefined ? 'advancedHint' : 'savedNotice']}>{credentialHint}</p>}
            {/* A key the protocol requires is a requirement still to meet, not a fault. */}
            {shownKeyFailure === undefined
              ? null
              : <p className={styles[protocolKeyMissing ? 'advancedHint' : 'error']}>{t(shownKeyFailure)}</p>}
          </div>}
        {layout === 'relay' ? relayBaseSelect() : null}
        {/* The additional-model layer sits beside the key: it is the one field
            this route lets a user add to, and the endpoint interrogation that
            fills it belongs to the same card. */}
        {family === 'minimax' && additionalNode !== undefined
          ? (
            <>
              <ModelListEditor
                {...catalogProps}
                labels={{
                  title: t('additionalModelsTitle'),
                  inherited: t('additionalModelsInherited'),
                  customized: t('additionalModelsCustomized'),
                  empty: t('additionalModelsEmpty'),
                  reset: t('additionalModelsReset'),
                }}
                // This layer only adds to the route's catalog, so an empty one
                // adopts nothing: every candidate starts unchecked and the
                // user picks the models to add.
                emptyListSelectsAll={false}
                // The route declares no per-model wire switches, and the
                // additional-model layer's entries carry none, so a row offers
                // none.
                compatEditing={false}
                probe={probe}
                probeBlocked={keyRemoval !== undefined ? 'keyRemovePending' : shownKeyFailure}
                operations={operations}
                onBusyChange={setListBusy}
              />
              <p className={styles['advancedHint']}>{t('additionalModelsNote')}</p>
            </>
          )
          : null}
        {/* The relay's catalog sits beside its host: the list replaces what the
            relay publishes, so an empty one follows the provider's catalog and
            the endpoint interrogation that fills it belongs to the same card. */}
        {family === 'relay' && relayModelsNode !== undefined
          ? (
            <ModelListEditor
              {...catalogProps}
              // The route declares no wire switches, so a row offers none.
              compatEditing={false}
              labels={{
                title: t('models'),
                inherited: t('relayModelsInherited'),
                customized: t('modelsCustomized'),
                empty: t('relayModelsEmpty'),
                reset: t('resetModels'),
              }}
              probe={probe}
              probeBlocked={keyRemoval !== undefined ? 'keyRemovePending' : shownKeyFailure}
              operations={operations}
              onBusyChange={setListBusy}
            />
          )
          : null}
        {credentialOnly || family === 'minimax' || family === 'relay' ? null : <details
          className={styles['customized']}
          onToggle={(event) => { setCustomizedOpen(event.currentTarget.open) }}
        >
          <summary className={styles['customizedSummary']}>{t('customized')}</summary>
          <div className={styles['customizedBody']}>
            {/* The name and the protocol are the create card's two remaining
                profile fields; a route the adapter ships defaults both from
                its catalog entry and neither belongs on its card. */}
            {ownsIdentity
              ? (
                <div className={styles['field']}>
                  <span className={styles['fieldLabel']}>{t('customDisplayName')}</span>
                  <input
                    className={styles['input']}
                    type="text"
                    value={stringAt(draft, 'displayName') ?? ''}
                    // What this route is called the moment the field is
                    // cleared, which is the layer beneath the one this field
                    // edits: a `cordis.yml` may pin a name for a route the
                    // catalog does not ship, and only when nothing does is
                    // the answer the route id. Reading the effective value
                    // instead would echo the stored override back as the
                    // thing clearing restores.
                    placeholder={stringAt(schema.getPath(namespace.base, settingsPath), 'displayName')
                      ?? props.provider}
                    aria-label={t('customDisplayName')}
                    disabled={disabled}
                    onChange={(event) => { setField('displayName', event.target.value) }}
                  />
                </div>
              )
              : null}
            <div className={styles['field']}>
              <span className={styles['fieldLabel']}>{t('baseUrl')}</span>
              <input
                className={styles['input']}
                type="text"
                value={stringAt(draft, 'baseURL') ?? ''}
                placeholder={family === 'deepseek'
                  ? t('deepSeekBaseUrl')
                  : baseURL === undefined ? t(endpointEnv.length > 0 ? 'baseUrlConfigured' : 'baseUrlDefault')
                    : t('baseUrlPlaceholder').replace('{url}', () => baseURL)}
                aria-describedby={endpointHint === undefined ? undefined : `${props.provider}-endpoint-hint`}
                aria-label={t('baseUrl')}
                disabled={disabled}
                onChange={(event) => {
                  setField('baseURL', event.target.value === '' ? undefined : event.target.value)
                }}
              />
              {endpointHint === undefined ? null : <span id={`${props.provider}-endpoint-hint`} className={styles['advancedHint']}>{endpointHint}</span>}
            </div>
            {/* The protocol sits beside the endpoint it describes, as it does
                on the create card. */}
            {ownsIdentity
              ? (
                <div className={styles['field']}>
                  <span className={styles['fieldLabel']}>{t('customApi')}</span>
                  <select
                    className={`${styles['input']} ${styles['selectInput']}`}
                    value={probeApi ?? ''}
                    aria-label={t('customApi')}
                    disabled={disabled}
                    onChange={(event) => { setField('api', event.target.value) }}
                  >
                    {/* A profile naming no protocol — hand-written into
                        cordis.patch.yml with no model to need one — selects
                        nothing rather than reading as if it had picked the
                        first choice. The option is named because a screen
                        reader announces it either way, and an empty one is
                        announced as a choice with no identity. */}
                    {probeApi === undefined ? <option value="">{t('customApiUnset')}</option> : null}
                    {protocols.map(choice => <option key={choice} value={choice}>{protocolLabel(t, choice)}</option>)}
                  </select>
                </div>
              )
              : null}
            {/* The route's own compatibility switches apply to every model
                under it that declares none of its own. */}
            {family === 'pi-ai'
              ? (
                <ModelCompat
                  value={schema.getPath(draft, ['compat'])}
                  disabled={disabled}
                  t={t}
                  onChange={(compat) => {
                    setDraft(current => compat === undefined
                      ? schema.deletePath(current, ['compat'])
                      : schema.setPath(current, ['compat'], compat))
                  }}
                />
              )
              : null}
            {retryDefaults === undefined
              ? null
              : (
                <RetryPolicyEditor
                  policy={schema.getPath(draft, ['retryPolicy'])}
                  defaults={retryDefaults}
                  failure={retryFailure}
                  failureId={`${props.provider}-retry-failure`}
                  showFailure={customizedOpen}
                  t={t}
                  disabled={disabled}
                  onChange={(next) => {
                    setDraft(current => next === undefined
                      ? schema.deletePath(current, ['retryPolicy'])
                      : schema.setPath(current, ['retryPolicy'], next))
                  }}
                />
              )}
            {/* Both families edit the same rows through the same contract; only
                the extras differ — DeepSeek's inherited capacities, pi-ai's
                endpoint interrogation. */}
            {family === 'deepseek'
              ? (
                <DeepSeekModelsEditor
                  {...catalogProps}
                  defaultContextWindow={typeof defaultContextWindow === 'number'
                    ? defaultContextWindow
                    : undefined}
                  defaultMaxTokens={typeof defaultMaxTokens === 'number' ? defaultMaxTokens : undefined}
                />
              )
              : (
                <ModelListEditor
                  {...catalogProps}
                  catalogProvider={props.declared === true ? undefined : props.provider}
                  reasoningLevels={reasoning.levels}
                  reasoningLevelsOnly={reasoning.levelsOnly}
                  defaultInput={Array.isArray(defaultInput) ? defaultInput : undefined}
                  probe={probe}
                  probeBlocked={keyRemoval !== undefined ? 'keyRemovePending' : shownKeyFailure}
                  operations={operations}
                  onBusyChange={setListBusy}
                />
              )}
          </div>
        </details>}
      </>
    )
  }

  return (
    <div className={credentialOnly ? styles['addBlock'] : styles['editor']}>
      {props.hideTitle === true
        ? null
        : (
          <div className={styles['editorHeader']}>
            <span className={styles['editorTitle']}>{props.displayName}</span>
            {props.provider !== props.displayName
              ? <span className={styles['editorRoute']}>{props.provider}</span>
              : null}
          </div>
        )}
      {layout === 'unknown'
        ? <p className={styles['advancedHint']}>{`${t('advancedHint')} (${namespace.ns})`}</p>
        : curatedFields(layout === 'pi-ai' ? 'pi-ai'
          : layout === 'minimax' ? 'minimax'
            : layout === 'relay' ? 'relay'
              : 'deepseek')}
      {failure !== undefined ? <p className={styles['error']}>{failure}</p> : null}
      {credentialOnly || modelFailure === undefined
        ? null
        : (
          <p className={styles['advancedHint']}>
            {`${t('model')} ${String(modelFailure.index + 1)}: ${t(modelFailure.key)}`}
          </p>
        )}
      {/* A closed fold hides the fields, so a refused stored policy still explains a disabled Apply. */}
      {retryFailure === undefined || customizedOpen
        ? null
        : <p id={`${props.provider}-retry-failure`} className={styles['error']}>{retryFailure.message}</p>}
      <EditorFooter
        t={t}
        busy={busy}
        submitDisabled={disabled || layout === 'unknown'
          || (!credentialOnly && modelFailure !== undefined)
          || retryFailure !== undefined
          || shownKeyFailure !== undefined
          || (props.credentialRequired === true && keyValue.length === 0)}
        submitLabelKey={props.submitLabelKey ?? 'apply'}
        submitBusyLabelKey={props.submitBusyLabelKey ?? 'applying'}
        cancelLabelKey={keyRemoval?.removed === true ? 'close' : props.cancelLabelKey ?? 'cancel'}
        onCancel={() => { props.onClose(false) }}
        onSubmit={() => { props.onSubmitCredential?.(); void apply() }}
      />
    </div>
  )
}
