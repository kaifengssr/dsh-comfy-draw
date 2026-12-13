# Comfy draw

Registers `comfy_draw` and `comfy_status` so a conversation can generate images through a local ComfyUI instance.

## Requirements

| Item | Detail |
|---|---|
| ComfyUI | Running at `comfyUrl` (default `http://127.0.0.1:8188`) |
| Companion node | `custom_nodes/comfy_bridge` from this package, copied into ComfyUI and loaded on restart |
| Workflows | At least one workflow saved in ComfyUI under `user/default/workflows` |
| Autostart | ComfyUI must already be running; this plugin does not launch it |

## Configuration

| Key | Meaning |
|---|---|
| `comfyUrl` | ComfyUI base URL |
| `timeoutMs` | How long one generation may take |
| `template` | Preferred workflow name; empty means "ask the user" |
| `aiFilename` | File the companion node writes each run into |
| `unet` / `clip` / `clipType` / `vae` | Only for the no-workflow fallback; empty by default |

## Tool parameters

`prompt` is required. Optional: `negative`, `template`, `loras`, `lora_strength`, `width`, `height`, `steps`, `cfg`, `sampler`, `scheduler`, `seed`, `confirm`, `dry_run`.

`loras` is a chain applied to the workflow's `LoraLoader` nodes in order, each entry `name::strength`.

The tool returns image URLs served by ComfyUI (`/view?...`), plus the workflow name and which fields were patched.

## Behaviour

- No workflow is chosen automatically. Without `template` or a saved selection the tool returns the list of workflows and asks the user to pick one.
- A chosen workflow is remembered in `~/.dsh/comfy-draw-selection.json`.
- When the user cancels in ComfyUI, the run ends immediately and further runs are refused for 90 seconds unless `confirm: true` is passed.

## Limitations

- Patches text nodes, the first `KSampler`, the first latent node and `LoraLoader` nodes only.
- Custom sampler families (`SamplerCustomAdvanced`, Flux text encoders) are not patched.
- Multiple `KSampler` nodes: only the first is modified.
