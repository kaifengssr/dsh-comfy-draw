# dsh-comfy-draw

在 DeepSeek Harness 的对话里调用**本地 ComfyUI** 出图。提供两个工具：`comfy_draw`（出图）、`comfy_status`（环境自检）。

插件**不自带模型，也不自带工作流**。它读取你 ComfyUI 里已经保存的工作流，只改你指定的字段，然后交回 ComfyUI 执行：

- 装了配套节点 `comfy_bridge` → 由浏览器载入工作流并运行，画布上能看到进度；
- 没装 → 直接提交到 `/prompt`，图能出，但画布不动。

---

## 一、安装 DSH 插件

从插件市场安装，或命令行：

```
dsh plugin add file:<绝对路径>\dsh-comfy-draw-1.0.0.tgz
```

装完**完全退出 DSH 再打开**。宿主插件只在启动时加载，刷新页面不算。

## 二、安装 ComfyUI 配套节点（画布联动必需）

配套节点就在本包里：

```
<本包目录>/custom_nodes/comfy_bridge/
```

把整个 `comfy_bridge` 目录复制到你的 ComfyUI：

```
<ComfyUI>/custom_nodes/comfy_bridge/__init__.py
<ComfyUI>/custom_nodes/comfy_bridge/web/comfy_bridge.js
```

最终结构必须是：

```
ComfyUI/
└─ custom_nodes/
   └─ comfy_bridge/
      ├─ __init__.py
      └─ web/
         └─ comfy_bridge.js
```

然后重启 ComfyUI。控制台里出现 `comfy_bridge` 就算加载成功。

> 目录名必须是 `comfy_bridge`，别多套一层，也别改名字。

## 三、在 ComfyUI 里存一份工作流

插件不提供工作流，只读你**已经存过**的那些（`<ComfyUI>/user/default/workflows`）。

搭一条 txt2img 流程，`Ctrl+S` 保存一次，插件才有东西可选。没有保存过工作流，工具会返回空列表。

## 四、确认环境

重启两个程序后，在对话里说「检查一下 comfy 环境」，或直接调用 `comfy_status`：

```json
{ "comfy": true, "bridge": true, "workflows": 9, "template": "", "hint": "" }
```

| 字段 | 含义 |
|---|---|
| `comfy` | ComfyUI 在 `comfyUrl` 上响应 |
| `bridge` | `/comfy_bridge/index` 可用（配套节点已装） |
| `workflows` | 找到多少份已保存的工作流 |
| `hint` | 缺什么、怎么修 |

---

## 文件位置

| 部分 | 路径 |
|---|---|
| 插件工具 | 本包 `index.js` |
| 配套节点（ComfyUI 侧） | 本包 `custom_nodes/comfy_bridge/` |
| 读取的工作流 | `<ComfyUI>/user/default/workflows/*.json` |
| 每次运行写入的工作流 | `<ComfyUI>/user/default/workflows/comfy_ai.json`（名字可配置） |
| 记住的选择 | `~/.dsh/comfy-draw-selection.json` |

## 配置项

都有默认值，同机使用无需修改。

| 键 | 默认 | 说明 |
|---|---|---|
| `comfyUrl` | `http://127.0.0.1:8188` | ComfyUI 地址 |
| `timeoutMs` | `900000` | 单次出图最长等待 |
| `template` | 空 | 首选工作流名；空表示「问用户」 |
| `aiFilename` | `comfy_ai.json` | 配套节点每次写入的文件名 |
| `unet` / `clip` / `clipType` / `vae` | 空 | 仅无工作流时的兜底图使用 |

## 用法

```
comfy_draw(prompt, negative?, template?, loras?, width?, height?, steps?, cfg?, seed?, confirm?, dry_run?)
```

1. 读取 `/comfy_bridge/index` 得到工作流列表；
2. **不会自动挑最新的一份**：没指定 `template` 也没记录过选择时，直接返回列表让用户选；
3. 只改：正负提示词、第一个 `KSampler`、第一个 latent 节点、按顺序的 `LoraLoader`（每项形如 `名字::强度`）；
4. 推到 `/comfy_bridge/push`，浏览器载入并运行；
5. 等在 `/history` 里出现新任务，返回 `/view` 图片地址。

`dry_run: true` 只推不跑。

## 在 ComfyUI 里取消

用户在页面点 Cancel / Interrupt：

- 浏览器上报 `/comfy_bridge/cancel`，工具**立即结束**并返回「已被取消」；
- 之后 90 秒内拒绝新的出图请求，除非调用方带 `confirm: true`。

## 没有配套节点时

工具仍可用：自己拼最小图（loaders → 两个提示词 → latent → 采样 → 解码 → 保存）提交到 `/prompt`，返回 `/view` 地址，但画布不更新；模型名必须与对方机器上的一致，否则会直接报错并列出可用的 `UNETLoader` 项。

## 限制

- 只做文生图字段替换；图生图仅在存在文本/latent 节点时可用，其余不改。
- 多个 `KSampler`（高清修复链）只改第一个。
- 不识别 `SamplerCustomAdvanced`、Flux 文本编码器等特殊节点。

---

## English

Draw images through a local ComfyUI installation from DeepSeek Harness: two agent tools (`comfy_draw`, `comfy_status`).

The plugin ships **no model and no workflow of its own**. It lists the workflows already saved in ComfyUI, patches only the fields you ask for, and hands the result to ComfyUI — through a small companion node so the canvas loads and runs visibly, or, when that node is missing, by submitting straight to `/prompt`.

---

### 1. Install the DSH plugin

From the plugin market, or:

```
dsh plugin add file:<absolute path>/dsh-comfy-draw-1.0.0.tgz
```

Then **fully quit and reopen DSH**. Host plugins load once at startup; a reload of the page is not enough.

### 2. Install the ComfyUI companion node (required for the canvas bridge)

The companion node lives inside this package:

```
<this package>/custom_nodes/comfy_bridge/
```

Copy that folder into your ComfyUI:

```
<ComfyUI>/custom_nodes/comfy_bridge/__init__.py
<ComfyUI>/custom_nodes/comfy_bridge/web/comfy_bridge.js
```

So the result looks like:

```
ComfyUI/
└─ custom_nodes/
   └─ comfy_bridge/
      ├─ __init__.py
      └─ web/
         └─ comfy_bridge.js
```

Restart ComfyUI. Loading succeeds when the console shows `comfy_bridge` among the imported custom nodes.

> Use the folder name `comfy_bridge` exactly. Some ComfyUI builds fail to import packages whose folder name contains spaces or parentheses.

### 3. Save at least one workflow in ComfyUI

The plugin reads whatever ComfyUI already saved under `user/default/workflows`. If that list is empty, there is nothing to choose. Build a txt2img graph and save it (Ctrl+S) once.

### 4. Check that everything is wired

Restart both programs, then ask the agent:

```
comfy 环境检查
```

or call `comfy_status` directly. It reports:

| Field | Meaning |
|---|---|
| `comfy` | ComfyUI answers on `comfyUrl` |
| `bridge` | `/comfy_bridge/index` responds (companion node installed) |
| `workflows` | How many saved workflows were found |
| `hint` | What to fix when something is missing |

---

### Where things live

| Piece | Path |
|---|---|
| Plugin tools | this package, `index.js` |
| Companion node (ComfyUI side) | this package, `custom_nodes/comfy_bridge/` |
| User workflows read by the plugin | `<ComfyUI>/user/default/workflows/*.json` |
| Patched workflow written per run | `<ComfyUI>/user/default/workflows/comfy_ai.json` (name configurable) |

### Configuration

Every key has a default, so a same-machine setup needs no editing.

| Key | Default | Meaning |
|---|---|---|
| `comfyUrl` | `http://127.0.0.1:8188` | ComfyUI base URL |
| `timeoutMs` | `900000` | How long a run is allowed to take |
| `template` | `""` | Preferred workflow name; empty means the newest one |
| `aiFilename` | `comfy_ai.json` | File name the companion node writes for each run |
| `unet` / `clip` / `clipType` / `vae` | Comfy defaults | Only used by the no-workflow fallback |

### Using it

```
comfy_draw(prompt, negative?, template?, loras?, width?, height?, steps?, cfg?, seed?, dry_run?)
```

1. `/comfy_bridge/index` → pick a workflow (argument, config, or newest).
2. Patch: positive/negative text nodes, first `KSampler`, first latent node, `LoraLoader` nodes in order (`loras` items are `name::strength`).
3. `POST /comfy_bridge/push` → the browser extension loads it, queues it, acknowledges.
4. Wait for a new `/history` entry → return `/view` image URLs.

`dry_run: true` stops after step 3.

### If the companion node is missing

The tools still work: `comfy_draw` builds a minimal graph (loaders → prompts → latent → sampler → decode → save) and posts it to `/prompt`. Images come back as `/view` URLs, but ComfyUI's canvas is not updated, and the model names must match what is installed — otherwise the tool stops with an explanatory error listing the available `UNETLoader` entries.

### Limitations

- Text-to-image patching only. Image-to-image works when its text/latent nodes exist, but nothing else is rewritten.
- With several `KSampler` nodes (hires-fix chains) only the first is patched.
