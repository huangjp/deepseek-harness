# Agent Note: MiniMax 实时模型列表与推导出的模型能力

Status: implemented

[English](2026-12-07-minimax-live-model-list.md) | 中文

## 问题

`llm-minimax` 里的 MiniMax 目录是一份字面清单：三个模型，配上 MiniMax 文档写明的能力。由此带来两个后果。

| 症状 | 原因 |
|---|---|
| MiniMax 在本构建之后发布的模型始终无法被选中 | 该路由的目录是代码；没有任何环节去问 MiniMax 它提供什么 |
| 模型页没有给 MiniMax 任何加载模型的途径 | MiniMax 卡片只填 key，而模型页所用的模型发现通道只有 `llm-pi-ai` 注册 |

出口是 MiniMax 的模型列表。`GET {baseURL}/v1/models` 回答 Anthropic 的模型列表结构，官方 DeepSeek 路由已经在跟随同类列表。但 MiniMax 的列表只公布 id：没有上下文窗口、没有模态、没有思考档位，也没有客户端版本闸门。于是发现到的 id 不带任何能力，本构建没听说过的模型必须从别处被描述出来。

## 决策

### 模型列表经模型发现通道读取

`llm-minimax` 在自己的设置命名空间下注册一条发现，于是模型页既有的**「获取可用模型」**动作通过 pi-ai 各路由已经作答的 `llm/discoverModels` Remote 触达 MiniMax。这条接缝自身的契约决定了其余部分：回复是供界面提供给用户采纳的候选元数据，什么都不落库。页面展示候选，用户挑中，挑中的部分记进该路由的配置。

发现读取的是路由自己的 `baseURL`。一把 MiniMax key 只打开签发它的那片区域，因此固定主机问的是另一个账号，答复 401。

没有给 `ctx.llm` 增加目录刷新。为 `refreshCatalog` 加一条 Remote，意味着每个适配器都要为唯一有远端目录的提供方作答，而需要它的界面本来就有提问的办法。

### 能力由模型 id 推导

MiniMax 的列表只公布 id，因此模型的能力来自 `minimaxModelFacts`。

| 代 | 上下文窗口 | 输入 | 思考深度 |
|---|---|---|---|
| `MiniMax-M3` 及以后 | 1,000,000 | 文本 + 图片 | 五档；只有 `M3` 保留 `off` |
| `MiniMax-M2` | 204,800 | 文本 | 无 |

本构建没听说过的代按当前这一代描述，那正是新旗舰的形态。

### 一条声明修正一项能力

`llm-minimax` 的 `additionalModels` 配置点名一个模型，并可修正关于它的任何一项能力；它没有写下的每一项能力都是推导出来的那个。知道某一代真实形态的部署逐项说明即可；从列表采纳模型的用户，在部署另行说明之前一直沿用推导出的能力。

字段叫 `additionalModels` 而不是 `models`，因为兄弟路由的 `models` 是整体替换目录，而同一个字段名在兄弟路由间含义相反这件事，在 DeepSeek 各路由上已经被否决过。

## 考虑过的替代方案

| 替代方案 | 为什么不采用 |
|---|---|
| 增加 `ctx.llm.refreshCatalog(provider)` Remote，就地重载某提供方的目录 | 每个适配器都要为唯一有远端目录的提供方作答一条新接缝方法；需要它的界面本来就有提问的办法 |
| 像官方 DeepSeek 路由那样在运行时跟随列表 | MiniMax 的列表不公布能力，运行时目录只能用本构建能推断出的东西服务每个列出的模型，而 MiniMax 下线的模型会在运行中的 Session 底下消失 |
| 像 DeepSeek 账号路由那样拒绝本构建不认识的 id | DeepSeek 的服务按客户端版本给列表设闸门，那些模型可能需要客户端改动。MiniMax 的列表两者都没有，而该端点上的每个模型都讲同一种固定的 Messages 协议，因此唯一可得的事实就是本构建按代推导的那些 |
| 所有列出的模型一律套用当前这一代的事实 | `MiniMax-M2` 会宣称它并不具备的 1,000,000 上下文与图片输入 |
| 让列表自己带上能力 | 它只公布 id |
| 按模型 id 把自定义目录与列表合并 | 用户删掉的模型会回来，而模型页无法隐藏一个被列出的模型 |

## 后果

- MiniMax 刚发布的模型，一次页面动作加一次点击即可用上，而且路由在重启后继续提供它，因为这个选择落在配置里。
- 本构建没听说过的代，在部署说明真实能力之前，按假定能力提供服务。
- 路由的能力由 id 推导而不是逐个模型声明，因此不符合该命名规律的模型 id 会带上当前这一代的事实。
- 列表只在用户主动要求时读取，因此 MiniMax 上游下线的模型会一直被列出，直到下一次刷新。
- `MiniMax-M2` 一代没有思考深度可选，因为该端点在那里忽略 `output_config.effort`。

## 测试

- `packages/llm/llm-minimax/tests/listing.spec.ts` —— 列表的分页、游标与各种拒绝。
- `packages/llm/llm-minimax/tests/catalog.spec.ts` —— 各代的事实，以及一条声明修正了什么。
- `packages/llm/llm-minimax/tests/discovery.spec.ts` —— 在真实组合里，发现通道的回答与拒绝。
- `packages/client/ui-settings-models/tests/` —— 卡片的列表、拉取动作与写回。
