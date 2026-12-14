# Agent Note: The 4SAPI route offers its relay's listing on the Models page

Status: implemented

English | [中文](2026-12-14-foursapi-model-discovery.zh.md)

## Problem

The 4SAPI route follows its relay's listing on its own: `llm-4sapi` reads `GET /v1/models` whenever `models` is empty and serves what the key can call. The Models page could not show that list or adopt from it, because the 4SAPI card was credential-and-host only and the model-discovery seam the page uses was registered by `llm-pi-ai` alone.

## Decision

`llm-4sapi` registers a discovery under its own settings namespace, so the Models page's existing **Fetch available models** action reaches the relay through the `llm/discoverModels` Remote the pi-ai routes already answer. The seam's contract settles the rest: the reply is candidate metadata a surface may offer for adoption, and nothing is stored. The page shows the candidates, the user picks, and the picks are recorded in the route's `models`.

The discovery reads the relay the card currently names. A 4SAPI deployment chooses among several relay hosts, and the same key is valid on more than one of them, so the request must go to the selected host rather than to a fixed one.

The 4SAPI card's model list is the route's own `models` field, which replaces the fetched catalog. That field already carried the route's contract — an empty list means "follow the relay" — so the page writes the same field the runtime reads, and no second layer was introduced.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A second field beside `models`, as MiniMax's `additionalModels` is | 4SAPI's `models` already means "the catalog this route serves", and the runtime reads it directly. A second field would make two fields describe one catalog, and the runtime would have to merge them |
| A `ctx.llm.refreshCatalog(provider)` Remote | A new seam method every adapter must answer, for the routes that have a remote listing. The surface that needed it already had a way to ask |
| Letting the page write nothing and only show the live list | The relay's list changes under a running Session, so a model the user saw could disappear from the picker, and one the user did not see would appear without notice |
| Reusing the MiniMax discovery under a shared namespace | Each route owns its own namespace, and the discovery refuses a draft naming another route |

## Consequences

- A model the relay added after this build is one page action and one click away, and the route keeps serving it after a restart because the choice is configuration.
- Recording a model replaces the route's catalog, so the page's list becomes the whole list the route serves. An empty list returns the route to following the relay.
- The page's candidate list carries the context window the relay discloses. The relay publishes no modalities, so image input stays inferred from the model id.
- A listing the key cannot read fails the action with `INVALID_CREDENTIAL` rather than offering an empty list.

## Testing

- `packages/llm/llm-4sapi/tests/discovery.spec.ts` — the discovery's answers and refusals in a real composition.
- `packages/client/ui-settings-models/tests/` — the card's list, the fetch action, and the write-back.
