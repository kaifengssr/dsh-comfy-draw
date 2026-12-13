# dsh-comfy-draw

在 DeepSeek Harness 对话里用本机 ComfyUI 可视化页面出图。插件包含两个工具：`comfy_draw`、`comfy_status`。

该插件不自带模型、不自带工作流，只读 ComfyUI 里已经保存的工作流。

使用时会创立新工作流，对原有工作流不做任何修改，且无需手动清除残留标签

## 安装

**1. DSH 插件**

打开 DSH 侧栏的「插件」页，选择安装本地插件，指向解压后的包目录
（或粘贴仓库的 git 地址）。装完完全退出 DSH 再打开。

如果装了 dsh 命令行，也可以：
dsh plugin add file:<绝对路径>\dsh-comfy-draw-1.0.0.tgz

需重启DSH才可以生效。

**2. ComfyUI 配套节点**

把本包的 `custom_nodes/comfy_bridge` 整个目录复制进 ComfyUI：

```
<ComfyUI>/custom_nodes/comfy_bridge/__init__.py
<ComfyUI>/custom_nodes/comfy_bridge/web/comfy_bridge.js
```

需重启 ComfyUI。

**3. 在 ComfyUI 里保存一份工作流，已有则无需操作**

插件只读已保存的工作流，没有就无可选。

## 验证

在对话里调 `comfy_status`，返回：

```json
{ "comfy": true, "bridge": true, "workflows": 9, "template": "", "hint": "" }
```

`comfy` 为 false → ComfyUI 没起来或端口不对；`bridge` 为 false → 配套节点没装好；`workflows` 为 0 → 还没保存过工作流。

也可以直接请求：

```
http://127.0.0.1:8188/comfy_bridge/state
```

返回含 `"status":"idle"` 的 JSON 即表示配套节点已加载。

## 使用

对 agent 说「用 xxx 工作流画一张：<提示词>」。

第一次会返回选项让你选择工作流，选定后默认使用，保存在 `~/.dsh/comfy-draw-selection.json`。

出图后：
- ComfyUI 画布会自动载入该工作流并运行；
- 结果以图片形式回到对话。

## 取消

在 ComfyUI 页面点 取消/Cancel ，工具会立刻结束并告知已取消；之后 90 秒内不接受新的出图请求。

## 限制

- 只改提示词、第一个采样器、latent 尺寸和 LoRA 加载器的取值，其余节点保持原样。
- 工作流里有多个采样器时只改第一个。
- 不识别 Flux、`SamplerCustomAdvanced` 这类特殊节点。

## 文件位置

| 内容 | 位置 |
|---|---|
| 读取的工作流 | `<ComfyUI>/user/default/workflows/*.json` |
| 每次运行写入 | 同目录 `comfy_ai.json` |
| 记住的选择 | `~/.dsh/comfy-draw-selection.json` |
| 技术细节（参数、配置、路由） | `docs/DETAIL.md` |

---

## English

Generate images from a DeepSeek Harness conversation through your local ComfyUI's visual interface. The plugin provides two tools: `comfy_draw` and `comfy_status`.

It ships no model and no workflow — it only reads the workflows already saved in ComfyUI.

Each run creates a new workflow and leaves your existing ones untouched; leftover tabs need no manual cleanup.

### Install

**1. DSH plugin**

Open the **Plugins** page in the DSH sidebar, choose to install a local plugin, and point it at the unzipped package directory (or paste the repository's git address). Once installed, fully quit and reopen DSH.

If you have the `dsh` CLI, you can also run:

```
dsh plugin add file:<absolute path>\dsh-comfy-draw-1.0.0.tgz
```

DSH must be restarted for the plugin to take effect.

**2. ComfyUI companion node**

Copy the whole `custom_nodes/comfy_bridge` directory from this package into ComfyUI:

```
<ComfyUI>/custom_nodes/comfy_bridge/__init__.py
<ComfyUI>/custom_nodes/comfy_bridge/web/comfy_bridge.js
```

ComfyUI must be restarted afterwards.

**3. Save a workflow in ComfyUI — skip this if you already have one**

The plugin only reads saved workflows; with none saved there is nothing to choose from.

### Verify

Call `comfy_status` in a conversation. It returns:

```json
{ "comfy": true, "bridge": true, "workflows": 9, "template": "", "hint": "" }
```

`comfy: false` means ComfyUI is not running or the port is wrong; `bridge: false` means the companion node is not installed correctly; `workflows: 0` means no workflow has been saved yet.

You can also request this URL directly:

```
http://127.0.0.1:8188/comfy_bridge/state
```

A JSON body containing `"status":"idle"` means the companion node is loaded.

### Use

Tell the agent something like "draw with the xxx workflow: <prompt>".

The first call returns a list of workflows to choose from. Your choice becomes the default and is stored in `~/.dsh/comfy-draw-selection.json`.

After a run:

- the ComfyUI canvas loads that workflow and starts running it;
- the result comes back into the conversation as an image.

### Cancel

Click 取消/Cancel in the ComfyUI page and the tool ends immediately, reporting that it was cancelled. For the next 90 seconds no new generation request is accepted.

### Limits

- Only the prompt, the first sampler, the latent size and the LoRA loader values are changed; every other node stays as saved.
- When a workflow has several samplers, only the first one is changed.
- Special nodes such as Flux and `SamplerCustomAdvanced` are not recognised.

### File locations

| Content | Location |
|---|---|
| Workflows read | `<ComfyUI>/user/default/workflows/*.json` |
| Written on every run | `comfy_ai.json` in the same directory |
| Remembered choice | `~/.dsh/comfy-draw-selection.json` |
| Technical details (parameters, configuration, routes) | `docs/DETAIL.md` |
