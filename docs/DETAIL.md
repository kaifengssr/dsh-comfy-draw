# dsh-comfy-draw 技术参考

本文件记录代码里实际存在的行为。每条都对应 `index.js`、`custom_nodes/comfy_bridge/__init__.py` 或 `web/comfy_bridge.js` 中的具体实现。

## 工具

### `comfy_draw`

| 参数 | 类型 | 必需 | 行为 |
|---|---|---|---|
| `prompt` | string | 是 | 写入正面文本节点 |
| `negative` | string | 否 | 未传时使用内置通用负面词 |
| `template` | string | 否 | 工作流名；传入后写入选择文件 |
| `loras` | string[] | 否 | 按顺序填入 `LoraLoader` 节点，每项 `名字::强度` |
| `lora_strength` | number | 否 | 某项未写强度时的回退值，默认 0.8 |
| `width` / `height` | integer | 否 | 覆盖 latent 尺寸 |
| `steps` / `cfg` | integer / number | 否 | 覆盖第一个 `KSampler` |
| `sampler` / `scheduler` | string | 否 | 覆盖第一个 `KSampler` |
| `seed` | integer | 否 | 未传时随机 |
| `confirm` | boolean | 否 | 取消锁有效期内强行执行所必需 |
| `dry_run` | boolean | 否 | 只推送，不等待结果 |

返回值字段：`ok`、`mode`、`template`、`applied`、`prompt_id`、`images`；取消或锁定时另有 `cancelled`、`note`，需要选工作流时另有 `templates`。

`mode` 取值：`bridge`（浏览器侧执行）、`direct`（兜底直连 `/prompt`）、`dry_run`、`need_template`、`cancelled`、`locked`。

### `comfy_status`

无参数，返回 `comfy`（`/system_stats` 可达）、`bridge`（`/comfy_bridge/index` 可达）、`workflows`（可读工作流数量）、`template`（列表第一份，仅供参考）、`hint`（缺失项提示）。

## 配置键

代码读取的键只有这些：

| 键 | 默认 |
|---|---|
| `comfyUrl` | `http://127.0.0.1:8188` |
| `timeoutMs` | `900000` |
| `template` | 空 |
| `aiFilename` | `comfy_ai.json` |
| `unet` / `clip` / `clipType` / `vae` | 空 |

`unet`、`clip`、`clipType`、`vae` 只在兜底直连时使用。

## 工作流选择

优先级：

1. 调用参数 `template`
2. 配置键 `template`
3. `~/.dsh/comfy-draw-selection.json` 中的 `template`

三者都没有 → 返回 `mode: "need_template"`，附带每份工作流的 `name`、`lora`、`ksampler`、`nodes`，不执行任何生成。

显式传入 `template` 时写入选择文件，内容形如 `{"template":"LORA流程.json","at":1797163046471}`。

## 节点改动范围

| 节点 | 处理 |
|---|---|
| `CLIPTextEncode` | 标题含「正」或 `positive` 写正面；含「负」或 `negative` 写负面；否则按出现顺序，第一个正面、第二个负面 |
| `KSampler` | 只改第一个：seed、steps、cfg、sampler_name、scheduler、denoise=1 |
| `EmptySD3LatentImage` / `EmptyLatentImage` | 宽、高、batch=1 |
| `LoraLoader` | 每个依次取 `loras` 对应项 |
| `UNETLoader` / `CLIPLoader` / `VAELoader` | 仅当配置里对应键非空时覆盖 |

其余节点不改动。

## 执行流程

1. `GET /comfy_bridge/index` 取工作流列表并选定模板；
2. `GET /comfy_bridge/workflow?name=` 取工作流 JSON；
3. 按上表打补丁；
4. `POST /comfy_bridge/push`，body 为 `{workflow, filename}`；
5. 轮询 `/history?max_items=50`、`/queue`、`/comfy_bridge/state`，初始间隔 0.6 秒，逐步增长到 2.5 秒；
6. 取 `/history` 新条目的输出，拼成 `<comfyUrl>/view?filename=…&subfolder=…&type=…` 返回。

`dry_run` 在第 4 步后返回。

## 取消与锁定

浏览器扩展监听 `execution_interrupted` 与 `execution_error`，触发时 `POST /comfy_bridge/cancel`。

桥接把状态改为 `cancelled`，`GET /comfy_bridge/state` 返回 `"status":"cancelled"`。工具在下一次轮询读到该状态，立即返回 `mode: "cancelled"`。

取消后 `CANCEL_LOCK_MS = 90000` 毫秒内，`comfy_draw` 直接返回 `mode: "locked"`，不推送；带 `confirm: true` 可越过。

另外两条兜底判定：`/history` 新条目的 `status.messages` 含 `execution_interrupted` 时视为取消；已进入队列的任务随后从队列消失且历史无记录时同样视为取消。

## 兜底直连

桥接不可用（请求失败）时，工具自行拼 API 格式图并 `POST /prompt`：

```
UNETLoader → CLIPLoader → (可选 LoraLoader) → 两个 CLIPTextEncode
→ EmptySD3LatentImage → KSampler → VAEDecode → SaveImage
```

前提：配置 `unet` 非空，且该名称出现在 `/object_info/UNETLoader` 的可选列表中；否则抛错并列出可用项。该路径不使用 `template` 与 `loras`。

## 桥接路由

| 方法 | 路由 | 行为 |
|---|---|---|
| GET | `/comfy_bridge/index` | 遍历工作流目录，返回 `name`、`mtime`、`nodes`、`lora`、`ksampler`、`text` |
| GET | `/comfy_bridge/workflow?name=` | 读取指定工作流，越界或不存在返回 404 |
| POST | `/comfy_bridge/push` | 校验 `workflow.nodes` 非空（否则 400），按 `filename` 写入工作流目录，状态置 `pending`，返回 `id` 与 `filename` |
| GET | `/comfy_bridge/pending` | 仅当状态为 `pending` 时交付一次内容，同时把状态改为 `claimed`，因此同一条请求不会重复交付 |
| POST | `/comfy_bridge/cancel` | 若存在请求 id，状态置 `cancelled` 并记录 `reason` |
| POST | `/comfy_bridge/ack` | id 匹配时清空状态 |
| GET | `/comfy_bridge/state` | 返回 `id`、`status`、`filename`、`reason` |
| GET | `/comfy_bridge/latest` | 返回工作流目录中修改时间最新的一份 |

工作流目录：`os.path.join(folder_paths.get_user_directory(), "default", "workflows")`。

文件名经 `_safe()` 处理：去目录部分、非法字符替换为 `_`、补 `.json`，默认 `comfy_ai.json`。

请求闲置超时 `PENDING_TTL = 300.0` 秒，超时后状态回到 `idle`。

## 浏览器扩展

- 每 `1200` 毫秒请求一次 `/comfy_bridge/pending`；
- 取到请求后先 `POST /comfy_bridge/ack`，再 `loadGraphData(workflow)`，300 毫秒后 `queuePrompt(0, 1)`；
- 运行结束后清理未命名标签，最多保留 2 个；
- 通过 `app.registerExtension({ name: "comfy.bridge" })` 注册。

## 限制

- 只处理上文列出的节点类型；`SamplerCustomAdvanced`、Flux 文本编码器等不被识别。
- 多个 `KSampler` 时只改第一个。
- 兜底直连不受 `template`、`loras` 影响，画布也不显示。
