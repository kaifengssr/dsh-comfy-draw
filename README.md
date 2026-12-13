# dsh-comfy-draw

在 DeepSeek Harness 对话里用本机 ComfyUI 出图。两个工具：`comfy_draw`、`comfy_status`。

插件不带模型、不带工作流，只读你 ComfyUI 里已经保存的工作流。

## 安装

**1. DSH 插件**

```
dsh plugin add file:<绝对路径>\dsh-comfy-draw-1.0.0.tgz
```

装完完全退出 DSH 再打开。

**2. ComfyUI 配套节点**

把本包的 `custom_nodes/comfy_bridge` 整个目录复制进 ComfyUI：

```
<ComfyUI>/custom_nodes/comfy_bridge/__init__.py
<ComfyUI>/custom_nodes/comfy_bridge/web/comfy_bridge.js
```

然后重启 ComfyUI。

**3. 在 ComfyUI 里保存一份 txt2img 工作流**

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

第一次会返回工作流清单让你选（不会自动挑一份），选定后记住，保存在 `~/.dsh/comfy-draw-selection.json`。

出图后：
- ComfyUI 画布会自动载入该工作流并运行；
- 结果以图片形式回到对话。

## 取消

在 ComfyUI 页面点 Cancel / Interrupt，工具会立刻结束并告知已取消；之后 90 秒内不接受新的出图请求。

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

Generate images from a DeepSeek Harness conversation with your local ComfyUI. Tools: `comfy_draw`, `comfy_status`. The plugin ships no models and no workflows — it reads the workflows you already saved in ComfyUI.

**Install**

1. `dsh plugin add file:<absolute path>\dsh-comfy-draw-1.0.0.tgz`, then fully quit and reopen DSH.
2. Copy `custom_nodes/comfy_bridge` from this package into `<ComfyUI>/custom_nodes/`, then restart ComfyUI.
3. Save at least one txt2img workflow in ComfyUI.

**Verify** — run `comfy_status`: `comfy` false means ComfyUI is unreachable, `bridge` false means the companion node is not loaded, `workflows` 0 means nothing is saved yet. You can also request `http://127.0.0.1:8188/comfy_bridge/state` and look for `"status":"idle"`.

**Use** — ask the agent to draw with a named workflow. The first call returns the workflow list so you can choose; the choice is remembered in `~/.dsh/comfy-draw-selection.json`. The ComfyUI canvas loads and runs the workflow, and the image comes back into the conversation.

**Cancel** — pressing Cancel or Interrupt in the ComfyUI page ends the tool call immediately; further runs are refused for 90 seconds.

**Limits** — only prompts, the first sampler, the latent size and LoRA loader values are patched; workflows with several samplers keep the rest untouched; Flux and `SamplerCustomAdvanced` graphs are not recognised.

Full parameter, configuration and route reference: `docs/DETAIL.md`.
