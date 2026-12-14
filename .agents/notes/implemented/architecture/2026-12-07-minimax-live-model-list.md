# Agent Note: MiniMax live model list and derived model facts

Status: implemented

English | [中文](2026-12-07-minimax-live-model-list.zh.md)

## Problem

MiniMax's catalog was a literal list in `llm-minimax`: three models with the capabilities MiniMax's documentation states. Two consequences followed.

| Symptom | Cause |
|---|---|
| A model MiniMax released after this build stays unselectable | The route's catalog is code; nothing asks MiniMax what it serves |
| The Models page offers MiniMax no way to load a model | The MiniMax card is credential-only, and the model-discovery seam the page uses is registered by `llm-pi-ai` alone |

MiniMax's listing is the way out. `GET {baseURL}/v1/models` answers the Anthropic model-list shape, and the official DeepSeek route already follows a listing of the same kind. But MiniMax's listing publishes ids and nothing else: no context window, no modalities, no thinking levels, and no client-version gate. A discovered id therefore carries no capabilities, and a model the build has never heard of has to be described from something.

## Decision

### The listing is read through the model-discovery seam

`llm-minimax` registers a discovery under its own settings namespace, so the Models page's existing **Fetch available models** action reaches MiniMax through the `llm/discoverModels` Remote that the pi-ai routes already answer. That seam's own contract settles the rest: the reply is candidate metadata a surface may offer for adoption, and nothing is stored. The page shows the candidates, the user picks, and the picks are recorded in the route's configuration.

The discovery reads the route's own `baseURL`. A MiniMax key opens only the region it was issued for, so a fixed host would ask the wrong account and answer 401.

A catalog refresh was not added to `ctx.llm`. A `refreshCatalog` Remote would be a new seam method every adapter must answer for the one provider that has a remote catalog, and the surface that needed it already had a way to ask.

### Capabilities are derived from the model id

MiniMax's listing publishes ids alone, so a model's facts come from `minimaxModelFacts`.

| Generation | Context window | Input | Thinking depth |
|---|---|---|---|
| `MiniMax-M3` and later | 1,000,000 | text + image | five levels; `M3` alone keeps `off` |
| `MiniMax-M2` | 204,800 | text | none |

A generation this build has never heard of is described as the current one, which is the shape a newly released flagship has.

### A declaration corrects one fact

`llm-minimax`'s `additionalModels` configuration names a model and may correct any fact about it; every fact it leaves out is the derived one. A deployment that knows a generation's real shape states it field by field, and a user who adopts a model from the listing keeps the derived facts until a deployment says otherwise.

The field is named `additionalModels` rather than `models` because the sibling routes' `models` replaces their catalog, and one field name meaning two things across sibling routes was already rejected for the DeepSeek routes.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A `ctx.llm.refreshCatalog(provider)` Remote that reloads a provider's catalog in place | A new seam method every adapter must answer, for the one provider that has a remote catalog; the surface that needed it already had a way to ask |
| Following the listing at runtime, as the official DeepSeek route does | MiniMax's listing publishes no capabilities, so a runtime catalog would serve every listed model with whatever the build could infer, and a model MiniMax retired would vanish under a running Session |
| Refusing an id the build does not know, as the DeepSeek account route does | The DeepSeek service gates its listing by client version, and those models can need client changes. MiniMax's listing carries neither, and every model on the endpoint speaks the same fixed Messages protocol, so the only available facts are this build's per-generation ones |
| Serving every listed model with the current generation's facts | `MiniMax-M2` would claim a 1,000,000-token window and image input it does not have |
| Letting the listing carry the capabilities | It publishes ids alone |
| Merging a customized catalog with the listing by model id | A model the user deleted would return, and the Models page cannot hide one listed model |

## Consequences

- A model MiniMax has just released is one page action and one click away, and the route keeps serving it after a restart because the choice is configuration.
- A generation this build has never heard of is served with assumed capabilities until a deployment states the real ones.
- The route's capabilities are derived from an id rather than stated per model, so a model id that does not follow the naming carries the current generation's facts.
- The listing is read only when a user asks, so a MiniMax model retired upstream stays advertised until the next refresh.
- The `MiniMax-M2` generation is offered without a thinking-depth control, because the endpoint ignores `output_config.effort` there.

## Testing

- `packages/llm/llm-minimax/tests/listing.spec.ts` — the listing's page, cursor, and refusals.
- `packages/llm/llm-minimax/tests/catalog.spec.ts` — the facts per generation and what a declaration corrects.
- `packages/llm/llm-minimax/tests/discovery.spec.ts` — the discovery's answers and refusals in a real composition.
- `packages/client/ui-settings-models/tests/` — the card's list, the fetch action, and the write-back.
